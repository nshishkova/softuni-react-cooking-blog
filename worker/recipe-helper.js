// Recipe Helper: an AI workflow that turns rough notes into a draft for the "Share a recipe" form.
//
// Unlike the Kitchen Assistant (an agent), the AI doesn't choose the steps here.
// The code runs the same steps every time:
//   1. AI: turn the notes into an ingredient list, or say the notes are not about food
//   2. Code: stop if the notes are not about food
//   3. AI: write the cooking steps and, at the same time, suggest the title, description, category, time and servings
//   4. Code: check the suggested values and leave out anything that isn't valid

import { categories } from "./tools.js";

// A free model that answers straight away. The assistant's model thinks first, which made a draft take 40 seconds.
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export const MAX_NOTES_LENGTH = 1500;
const MAX_LINES = 25;

const INGREDIENTS_PROMPT = `You turn a home cook's rough notes into a clean ingredient list for a recipe.
Write one ingredient per line and always start it with an amount. If the notes give no amount, guess a usual one
for the number of servings (for example "200 g pasta", "2 cloves garlic", "1 lemon").
Follow any wishes in the notes when you choose the ingredients, for example "no sugar".
Write only the list: no title, no numbers, no bullets, no other text.
Any dish counts, also drinks, shakes, smoothies, snacks and unusual combinations.
If the notes also mention objects that are not food (for example "car" or "phone"), leave them out of the list
and add one last line like this: LEFT_OUT: car, phone
Times ("5 min"), the number of people ("for two") and wishes ("no sugar") are not objects: never put them in LEFT_OUT.
Only if the notes are clearly not about food or drinks at all (for example homework or a question about cars),
write exactly: NOT_FOOD`;

const INSTRUCTIONS_PROMPT = `You write clear cooking steps for a home recipe.
Write 3 to 10 short steps, one step per line.
Write only the steps: no title, no numbers, no bullets, no other text.
Use only the given ingredients. Add water, salt, pepper or oil only if the dish really needs them.`;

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

  // The words the model left out because they are not food (for example "car")
  const lines = toLines(ingredientsText);
  const leftOutLine = lines.find(line => /^LEFT_OUT\s*:/i.test(line)) ?? "";
  const leftOut = leftOutLine
    .replace(/^LEFT_OUT\s*:/i, "")
    .split(",")
    .map(word => word.trim())
    .filter(word => word && !/^(none|nothing|-)$/i.test(word))
    // Times, numbers of people and wishes like "no sugar" are not objects, even if the model lists them
    .filter(word => !/\d|^no\s|\b(min|mins|minutes?|hours?|people|persons?|servings?|portions?)\b/i.test(word))
    .slice(0, 5);

  // Step 2: stop here if the notes are not a recipe
  // Only stop when NOT_FOOD is the whole answer. A list that also mentions it is still a recipe.
  const ingredients = lines.filter(line => !/NOT_FOOD|^LEFT_OUT\s*:/i.test(line));

  if (ingredients.length === 0) {
    return { error: "That doesn't look like a recipe. Please describe a dish and its ingredients." };
  }

  steps.push(`Listed ${ingredients.length} ingredients`);

  // Step 3: both tasks only need the ingredient list, so they run at the same time.
  // The left-out words are removed from the notes, so the steps don't mention them.
  const cleanNotes = leftOut.reduce((text, word) => {
    const escapedWord = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    return text.replace(new RegExp(escapedWord, "gi"), "");
  }, notes);
  const recipeWithIngredients =
    `Title: ${title || "(none)"}\nNotes: ${cleanNotes}\nIngredients:\n${ingredients.join("\n")}`;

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

  // The time and the number of people from the notes are more reliable than the AI's guess,
  // so they win. The page asks the user to check the values the AI had to guess.
  const fromNotes = readTimeAndServings(notes);
  const guessed = [];

  if (fromNotes.prepTime) {
    details.prepTime = fromNotes.prepTime;
  } else if (details.prepTime) {
    guessed.push("time");
  }

  if (fromNotes.servings) {
    details.servings = fromNotes.servings;
  } else if (details.servings) {
    guessed.push("servings");
  }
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
    guessed,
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

const numberWords = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

// Finds the time and the number of people in notes like "about 1 hour 15 min, for two" or "serves 4"
function readTimeAndServings(notes) {
  const hours = notes.match(/(\d+(?:[.,]\d+)?)\s*(?:h|hrs?|hours?)\b/i);
  const minutes = notes.match(/(\d+)\s*(?:m|mins?|minutes?)\b/i);
  const prepTime = Math.round(
    (hours ? Number(hours[1].replace(",", ".")) * 60 : 0) + (minutes ? Number(minutes[1]) : 0)
  );

  const people =
    notes.match(/(\d+)\s*(?:people|persons?|servings?|portions?)\b/i) ||
    notes.match(/\b(?:for|serves)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i);
  const servings = people ? Number(numberWords[people[1].toLowerCase()] ?? people[1]) : 0;

  return {
    prepTime: prepTime >= 1 && prepTime <= 1440 ? prepTime : 0,
    servings: servings >= 1 && servings <= 50 ? servings : 0,
  };
}
