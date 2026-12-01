// Recipe Helper: an AI workflow that turns rough notes into a draft for the "Share a recipe" form.
//
// Unlike the Kitchen Assistant (an agent), the model decides nothing about the steps here.
// Our code runs the same fixed steps every time:
//   1. AI: turn the notes into an ingredient list (or say the notes are not about food)
//   2. Code: stop if the notes are not about food (a "gate")
//   3. AI, in parallel: a) write the cooking steps  b) suggest title, description, category, time, servings
//   4. Code: check every AI value and drop what is not valid

import { categories } from "./tools.js";

// A free Workers AI model. The steps are fixed and need no tool calling, so a fast model that
// answers straight away fits better than the assistant's model, which thinks first (about 3 s instead of 40 s).
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export const MAX_NOTES_LENGTH = 1500;
const MAX_LINES = 25;

const INGREDIENTS_PROMPT = `You turn a home cook's rough notes into a clean ingredient list for a recipe.
Write one ingredient per line and always start it with an amount. If the notes give no amount, guess a usual one
for the number of servings (for example "200 g pasta", "2 cloves garlic", "1 lemon").
Write only the list: no title, no numbers, no bullets, no other text.
If the notes are not about cooking or food, write exactly: NOT_FOOD`;

const INSTRUCTIONS_PROMPT = `You write clear cooking steps for a home recipe.
Write 3 to 10 short steps, one step per line.
Write only the steps: no title, no numbers, no bullets, no other text.
Use only the given ingredients, plus water, salt, pepper and oil.`;

const DETAILS_PROMPT = `You fill in the details of a home recipe.
Answer with only one JSON object and nothing else, like this:
{"title": "Lemon Ricotta Pasta", "description": "A creamy, fresh pasta that is ready in 20 minutes.", "category": "Dinner", "prepTime": 20, "servings": 2}
Rules:
- title: up to 60 characters. Keep the cook's own title if they gave one.
- description: one or two friendly sentences, up to 200 characters.
- category: one of ${categories.join(", ")}.
- prepTime: total prep and cooking time in minutes, a whole number.
- servings: a whole number.`;

export async function runRecipeHelper(env, { title, notes }) {
  const steps = [];
  const recipeText = `Title: ${title || "(none)"}\nNotes: ${notes}`;

  // Step 1: ingredients
  const ingredientsText = await askModel(env, INGREDIENTS_PROMPT, recipeText);

  // Step 2: gate. The workflow stops here for notes that are not a recipe.
  const ingredients = toLines(ingredientsText);

  if (/NOT_FOOD/i.test(ingredientsText) || ingredients.length === 0) {
    return { error: "That doesn't look like a recipe. Please describe a dish and its ingredients." };
  }

  steps.push(`Listed ${ingredients.length} ingredients`);

  // Step 3: both tasks only need the ingredient list, so they run at the same time
  const recipeWithIngredients = `${recipeText}\nIngredients:\n${ingredients.join("\n")}`;

  const [instructionsText, detailsText] = await Promise.all([
    askModel(env, INSTRUCTIONS_PROMPT, recipeWithIngredients),
    askModel(env, DETAILS_PROMPT, recipeWithIngredients),
  ]);

  const instructions = toLines(instructionsText);
  if (instructions.length > 0) {
    steps.push(`Wrote ${instructions.length} cooking steps`);
  }

  // Step 4: check the AI values, so the form never gets something invalid
  const details = checkDetails(readJson(detailsText), title);
  if (details.category || details.prepTime || details.description) {
    steps.push("Suggested the details" + (details.category ? ` (${details.category}` : "") +
      (details.prepTime ? `, ${details.prepTime} min` : "") + (details.category ? ")" : ""));
  }

  return {
    draft: {
      ...details,
      ingredients: ingredients.join("\n"),
      instructions: instructions.join("\n"),
    },
    steps,
  };
}

// One AI call. The free model sometimes thinks but writes nothing, so it gets a second try.
async function askModel(env, system, user) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await env.AI.run(MODEL, {
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      max_tokens: 800,
    });

    const content = response?.choices?.[0]?.message?.content ?? response?.response;
    const text = typeof content === "string"
      ? content.replace(/<think>[\s\S]*?<\/think>/g, "").trim()
      : "";

    if (text) {
      return text;
    }
  }

  return "";
}

// "- 200 g pasta\n2. 1 lemon" -> ["200 g pasta", "1 lemon"]
function toLines(text) {
  return text
    .split("\n")
    .map(line => line
      .replace(/^\s*([-*•]|\d+[.)]|step\s*\d+[:.)]?)\s*/i, "")
      .replace(/\*\*/g, "")
      .trim())
    .filter(line => line && !/^(ingredients|instructions|steps)\s*:?$/i.test(line))
    .slice(0, MAX_LINES)
    .map(line => line.slice(0, 200));
}

// Finds the JSON object in the answer, also when the model wraps it in ```json ... ```
function readJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");

  if (start === -1 || end <= start) {
    return {};
  }

  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return {};
  }
}

// Keeps only values that pass the same rules as the form (src/utils/recipe-form.js)
function checkDetails(details, userTitle) {
  const aiTitle = typeof details.title === "string" ? details.title.trim() : "";
  const description = typeof details.description === "string" ? details.description.trim() : "";
  const category = categories.find(c => c.toLowerCase() === String(details.category ?? "").toLowerCase());
  const prepTime = Math.round(Number(details.prepTime));
  const servings = Math.round(Number(details.servings));

  return {
    title: userTitle || (aiTitle.length >= 3 && aiTitle.length <= 60 ? aiTitle : ""),
    description: description.length >= 10 ? description.slice(0, 300) : "",
    category: category ?? "",
    prepTime: prepTime >= 1 && prepTime <= 1440 ? prepTime : "",
    servings: servings >= 1 && servings <= 50 ? servings : "",
  };
}
