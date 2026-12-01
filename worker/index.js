// Cloudflare Worker: the backend for the AI features:
// - POST /api/assistant: the Kitchen Assistant, an AI agent (this file)
// - POST /api/recipe-helper: the Recipe Helper, an AI workflow (recipe-helper.js)
// Every other request is served from the static React build.
//
// The Kitchen Assistant is an AI agent: the model gets a set of tools, decides which ones to call,
// sees their results, and repeats until it can answer the user.

import { tools, runTool } from "./tools.js";
import { getUser } from "./supabase.js";
import { runRecipeHelper, MAX_NOTES_LENGTH } from "./recipe-helper.js";

// Free Workers AI model that supports tool calling
const MODEL = "@cf/zai-org/glm-4.7-flash";

// The most model calls for one user message, so a confused model can't loop forever
const MAX_STEPS = 5;

// Limits for what the browser may send
const MAX_MESSAGE_LENGTH = 1000;
const MAX_HISTORY = 8;

const SYSTEM_PROMPT = `You are the FoodMates Kitchen Assistant, a friendly cooking helper on a recipe-sharing website.

Help the user decide what to cook. Use your tools to look up real FoodMates recipes:
- search_recipes: find recipes by ingredients, words in the title, category or time.
- get_recipe_details: read the full ingredients and steps of one recipe.
- get_saved_recipes: see the recipes the user has saved.

Rules:
- Before you recommend a recipe or say that none fits, always call a tool first. Never answer from memory.
- Only recommend recipes that your tools returned. Never invent a FoodMates recipe.
- Always use the exact recipe title, so the website can link to it.
- The website shows a link under your answer for every recipe you name. Clicking it opens the full recipe.
  Don't tell the user to save, search for or look up a recipe to see it. Never write links or URLs yourself.
- If no recipe fits exactly, say so in one sentence, then offer the closest recipe you found by its exact title
  and say how it differs (for example "Homemade Chocolate Cake takes 45 minutes, not 30"). You may add a short general cooking tip.
- Never tell the user to try again later or to search the site themselves.
- When the user has an ingredient a recipe doesn't use, or misses one, suggest a simple swap.
- Answer in short, plain text without Markdown (no **, #, or tables). Keep it under 150 words.
- Only talk about food and cooking.
- Talk like a friendly cook, not a computer. Never mention a "database", "system" or "tools"; say "on FoodMates" instead.`;

// Each AI endpoint and the function that handles it
const routes = {
  "/api/assistant": handleAssistant,
  "/api/recipe-helper": handleRecipeHelper,
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const handler = routes[url.pathname];

    if (handler) {
      if (request.method !== "POST") {
        return json({ error: "Method not allowed." }, 405);
      }

      return handleAiRequest(request, env, handler);
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ error: "Not found." }, 404);
    }

    return env.ASSETS.fetch(request);
  },
};

// The checks every AI endpoint needs, before and after its own work
async function handleAiRequest(request, env, handler) {
  // 1. Only logged-in users: check the Supabase access token sent by the browser
  const accessToken = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  const user = accessToken ? await getUser(env, accessToken) : null;

  if (!user) {
    return json({ error: "Please log in to use the AI features." }, 401);
  }

  // 2. Rate limit per user, so one person can't use up the free daily AI allowance.
  //    The assistant and the recipe helper share the same limit.
  if (env.ASSISTANT_LIMITER) {
    const { success } = await env.ASSISTANT_LIMITER.limit({ key: user.id });

    if (!success) {
      return json({ error: "You're sending requests very fast. Please wait a minute and try again." }, 429);
    }
  }

  // 3. Read the JSON sent by the browser
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request." }, 400);
  }

  // 4. Let the endpoint do its work
  try {
    return await handler(body ?? {}, { env, accessToken, user });
  } catch (error) {
    console.error(`${new URL(request.url).pathname} failed:`, error);

    // Workers AI error 4006: the free daily allowance (10,000 Neurons) is used up
    if (/4006|neurons/i.test(String(error?.message))) {
      return json({ error: "The AI has reached its free daily limit. Please try again tomorrow." }, 503);
    }

    return json({ error: "The AI is not available right now. Please try again later." }, 502);
  }
}

// Kitchen Assistant (AI agent)
async function handleAssistant(body, context) {
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE_LENGTH) {
    return json({ error: `Please write a message of up to ${MAX_MESSAGE_LENGTH} characters.` }, 400);
  }

  const history = (Array.isArray(body.history) ? body.history : [])
    .filter(item => (item?.role === "user" || item?.role === "assistant") && typeof item.content === "string")
    .slice(-MAX_HISTORY)
    .map(item => ({ role: item.role, content: item.content.slice(0, 2000) }));

  const result = await runAgent(context, [...history, { role: "user", content: message }]);

  return json(result);
}

// Recipe Helper (AI workflow)
async function handleRecipeHelper(body, context) {
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 60) : "";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";

  if (notes.length < 10 || notes.length > MAX_NOTES_LENGTH) {
    return json({ error: `Please write between 10 and ${MAX_NOTES_LENGTH} characters about your recipe.` }, 400);
  }

  const result = await runRecipeHelper(context.env, { title, notes });

  return json(result, result.error ? 422 : 200);
}

// The agent loop: ask the model, run the tools it asks for, send the results back, repeat.
export async function runAgent(context, chat) {
  const messages = [{ role: "system", content: SYSTEM_PROMPT }, ...chat];

  // What the agent did, shown in the chat so the user can follow its steps
  const steps = [];
  // Every recipe a tool returned, so the page can link to the ones mentioned in the answer
  const seenRecipes = new Map();
  let hasAskedAgain = false;

  for (let step = 0; step < MAX_STEPS; step++) {
    const isLastStep = step === MAX_STEPS - 1;

    const response = await context.env.AI.run(MODEL, {
      messages,
      // On the last step the model must answer with what it has
      ...(isLastStep ? {} : { tools }),
      // The model thinks before it answers, and that thinking counts towards this limit too
      max_tokens: 2500,
    });

    const { content, toolCalls } = readModelResponse(response);

    // Sometimes the free model thinks but writes nothing. Ask it once more to answer.
    if (toolCalls.length === 0 && !content && !hasAskedAgain && !isLastStep) {
      hasAskedAgain = true;
      messages.push({
        role: "user",
        content: "Please write your answer to my question now, based on the recipes you found.",
      });
      continue;
    }

    // No tool calls: the model has its final answer
    if (toolCalls.length === 0) {
      const reply = content || "Sorry, I couldn't come up with an answer. Could you ask in a different way?";

      return { reply, steps, recipes: findMentionedRecipes(reply, seenRecipes) };
    }

    // The model wants tools: remember its request, run each tool and give it the results
    messages.push({ role: "assistant", content: content || "", tool_calls: toolCalls });

    for (const call of toolCalls) {
      const args = parseArguments(call.function.arguments);
      const { result, label } = await runTool(call.function.name, args, context);

      steps.push(label);

      const returnedRecipes = [
        ...(result?.recipes ?? []),
        ...(result?.closest_recipes ?? []),
        ...(result?.recipe ? [result.recipe] : []),
      ];

      for (const recipe of returnedRecipes) {
        seenRecipes.set(recipe.id, recipe);
      }

      messages.push({
        role: "tool",
        tool_call_id: call.id,
        name: call.function.name,
        content: JSON.stringify(result),
      });
    }
  }

  // Not reached: the last step has no tools, so the model has to answer
  return { reply: "Sorry, that took too many steps. Please try a simpler question.", steps, recipes: [] };
}

// The model answers in the OpenAI format: { choices: [{ message: { content, tool_calls } }] }.
// Older Workers AI models use { response, tool_calls: [{ name, arguments }] }, so both are handled.
function readModelResponse(response) {
  const message = response?.choices?.[0]?.message;
  const content = message ? message.content : response?.response;
  const rawCalls = (message ? message.tool_calls : response?.tool_calls) ?? [];

  const toolCalls = rawCalls.map((call, index) => ({
    id: call.id || `call_${Date.now()}_${index}`,
    type: "function",
    function: {
      name: call.function?.name ?? call.name,
      arguments: call.function?.arguments ?? call.arguments ?? {},
    },
  }));

  return { content: cleanText(content), toolCalls };
}

function parseArguments(args) {
  if (typeof args !== "string") {
    return args ?? {};
  }

  try {
    return JSON.parse(args);
  } catch {
    return {};
  }
}

// Removes reasoning tags some models add and trims the text
function cleanText(text) {
  if (typeof text !== "string") {
    return "";
  }

  return text
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    // The page adds real recipe links itself, so remove any (possibly invented) links from the model:
    // a line that is only a Markdown link, then "[text](url)" -> "text", then bare URLs
    .replace(/^[ \t]*\[[^\]\n]*\]\([^)\n]*\)[ \t]*$/gm, "")
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\(?\bhttps?:\/\/\S+/gi, "")
    // The chat shows plain text, so remove Markdown bold and headings
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function findMentionedRecipes(reply, seenRecipes) {
  const lowerReply = reply.toLowerCase();

  // The model sometimes shortens long titles ("Lemon ricotta pasta with spinach" -> "Lemon ricotta pasta"),
  // so the first three words of the title are enough
  const isMentioned = (title) => {
    const shortTitle = title.toLowerCase().split(/\s+/).slice(0, 3).join(" ");

    return lowerReply.includes(shortTitle);
  };

  return [...seenRecipes.values()]
    .filter(recipe => recipe.title && isMentioned(recipe.title))
    .map(({ id, title, category, prepTime }) => ({ id, title, category, prepTime }));
}

function json(data, status = 200) {
  return Response.json(data, { status });
}
