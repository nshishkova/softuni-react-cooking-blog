// The tools the Kitchen Assistant agent can use. The model decides when to call them.
// All tools only read data: the assistant can't change or delete anything.

import { supabaseGet } from "./supabase.js";

export const categories = ["Breakfast", "Lunch", "Dinner", "Dessert"];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RESULTS = 6;

// Tool descriptions for the model (OpenAI format, used by Workers AI)
export const tools = [
  {
    type: "function",
    function: {
      name: "search_recipes",
      description:
        "Search FoodMates recipes. Matches recipes that use any of the given ingredients or words. " +
        "Results are sorted so recipes that match the most ingredients come first.",
      parameters: {
        type: "object",
        properties: {
          ingredients: {
            type: "array",
            items: { type: "string" },
            description: "Ingredients or words to look for, e.g. [\"chicken\", \"rice\"]. One word per item works best.",
          },
          category: {
            type: "string",
            enum: categories,
            description: "Only return recipes of this category.",
          },
          max_prep_minutes: {
            type: "integer",
            description: "Only return recipes that take at most this many minutes.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_recipe_details",
      description: "Get the full ingredients and instructions of one FoodMates recipe.",
      parameters: {
        type: "object",
        properties: {
          recipe_id: {
            type: "string",
            description: "The id of the recipe, from search_recipes or get_saved_recipes.",
          },
        },
        required: ["recipe_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_saved_recipes",
      description: "List the recipes the current user has saved to their profile.",
      parameters: { type: "object", properties: {} },
    },
  },
];

// Runs one tool. Returns the result for the model and a short label for the chat.
export async function runTool(name, args, context) {
  try {
    switch (name) {
      case "search_recipes":
        return await searchRecipes(args, context);
      case "get_recipe_details":
        return await getRecipeDetails(args, context);
      case "get_saved_recipes":
        return await getSavedRecipes(context);
      default:
        return { result: { error: `There is no tool called "${name}".` }, label: "Tried an unknown tool" };
    }
  } catch (error) {
    console.error(`Tool ${name} failed:`, error);

    return { result: { error: "The tool failed. Try something else." }, label: `A tool failed (${name})` };
  }
}

async function searchRecipes(args, context) {
  // Keep only letters, numbers, spaces and dashes, so the words are safe inside a Supabase filter
  const words = (Array.isArray(args.ingredients) ? args.ingredients : [args.ingredients])
    .filter(word => typeof word === "string")
    .map(word => word.replace(/[^\p{L}\p{N} -]/gu, "").trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 8);

  const category = categories.find(c => c.toLowerCase() === String(args.category ?? "").toLowerCase());
  const maxMinutes = Number.parseInt(args.max_prep_minutes, 10);

  // Supabase filters by category. The ingredients column is JSON, which Supabase can't text-search,
  // so the words and the time limit are checked below in JavaScript.
  const filters = [
    "select=id,title,description,category,prepTime,servings,ingredients",
    "order=created_at.desc",
    "limit=300",
  ];

  if (category) {
    filters.push(`category=eq.${category}`);
  }

  const rows = await supabaseGet(context, `/recipes?${filters.join("&")}`);

  // Keep recipes that match at least one word, the ones that match the most come first
  const matches = rows
    .map(recipe => {
      const ingredients = toText(recipe.ingredients);
      const text = `${recipe.title} ${ingredients}`.toLowerCase();
      const matched = words.filter(word => text.includes(word));

      return {
        id: recipe.id,
        title: recipe.title,
        category: recipe.category,
        prepTime: recipe.prepTime,
        servings: recipe.servings,
        description: shorten(recipe.description, 160),
        ingredients: shorten(ingredients, 300),
        matched,
      };
    })
    .filter(recipe => words.length === 0 || recipe.matched.length > 0)
    .sort((a, b) => b.matched.length - a.matched.length);

  const hasTimeLimit = maxMinutes > 0;
  const recipes = matches
    .filter(recipe => !hasTimeLimit || recipe.prepTime <= maxMinutes)
    .slice(0, MAX_RESULTS);

  const details = [
    words.length > 0 ? words.join(", ") : "all recipes",
    category,
    hasTimeLimit ? `max ${maxMinutes} min` : null,
  ].filter(Boolean);
  const label = `Searched recipes: ${details.join(" · ")} (${recipes.length} found)`;

  if (recipes.length > 0) {
    return { result: { recipes }, label };
  }

  // Nothing fits the time limit: give the fastest recipes that match the rest, so the model can offer the closest one
  if (hasTimeLimit && matches.length > 0) {
    const closest = [...matches].sort((a, b) => a.prepTime - b.prepTime).slice(0, 3);

    return {
      result: {
        recipes: [],
        closest_recipes: closest,
        note: `No recipe takes ${maxMinutes} minutes or less. closest_recipes are the fastest matches, but they take longer. Offer the user the closest one and say how long it takes.`,
      },
      label: `${label}, closest: ${closest.map(r => `${r.title} (${r.prepTime} min)`).join(", ")}`,
    };
  }

  return { result: { recipes: [], note: "No recipes found. Try fewer or different words, or no category." }, label };
}

async function getRecipeDetails(args, context) {
  const value = String(args.recipe_id ?? "").trim();
  const select = "select=id,title,description,category,prepTime,servings,ingredients,instructions,author";

  let rows = [];

  if (uuidPattern.test(value)) {
    rows = await supabaseGet(context, `/recipes?id=eq.${value}&${select}`);
  } else if (value) {
    // Small models sometimes pass the title instead of the id
    const title = value.replace(/[^\p{L}\p{N} -]/gu, "").trim();
    rows = title ? await supabaseGet(context, `/recipes?title=ilike.${encodeURIComponent(`*${title}*`)}&${select}&limit=1`) : [];
  }

  const recipe = rows[0];

  if (!recipe) {
    return { result: { error: "Recipe not found. Use an id from search_recipes." }, label: "Looked for a recipe that doesn't exist" };
  }

  return {
    result: {
      recipe: {
        ...recipe,
        ingredients: shorten(recipe.ingredients, 1500),
        instructions: shorten(recipe.instructions, 2500),
      },
    },
    label: `Read the recipe "${recipe.title}"`,
  };
}

async function getSavedRecipes(context) {
  const rows = await supabaseGet(
    context,
    `/saved_recipes?user_id=eq.${context.user.id}&select=recipes(id,title,category,prepTime,ingredients)&order=created_at.desc&limit=20`,
  );

  const recipes = rows
    .map(row => row.recipes)
    .filter(Boolean)
    .map(recipe => ({ ...recipe, ingredients: shorten(recipe.ingredients, 200) }));

  return {
    result: { recipes },
    label: `Checked your saved recipes (${recipes.length})`,
  };
}

// Ingredients and instructions are JSON columns. Usually they hold text, but handle lists too.
function toText(value) {
  if (Array.isArray(value)) {
    return value.join("\n");
  }

  return typeof value === "string" ? value : "";
}

function shorten(value, maxLength) {
  const text = toText(value);

  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}
