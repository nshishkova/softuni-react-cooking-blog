import { useState } from "react";
import { recipeHelperApi } from "../../api";

const MAX_NOTES_LENGTH = 1500;

// The steps the workflow always runs, shown while the user waits
const workflowSteps = [
  "List the ingredients",
  "Write the cooking steps",
  "Suggest title, description, category, time and servings",
];

// Recipe Helper (AI workflow): turns rough notes into a draft for the Share form.
// onDraft gets the suggested field values; the user checks them before publishing.
export default function RecipeHelper({ title, onDraft }) {
  const [notes, setNotes] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [doneSteps, setDoneSteps] = useState([]);
  // Values the notes didn't give, so the AI had to guess them: "time" and/or "servings"
  const [guessed, setGuessed] = useState([]);

  const canSend = notes.trim().length >= 10 && !isLoading;

  const draftHandler = async () => {
    if (!canSend) {
      return;
    }

    setIsLoading(true);
    setError("");
    setDoneSteps([]);
    setGuessed([]);

    try {
      const result = await recipeHelperApi.draft(title.trim(), notes.trim());

      setDoneSteps(result.steps);
      setGuessed(result.guessed ?? []);
      onDraft(result.draft);
    } catch (err) {
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="recipe-helper">
      <div className="recipe-helper-heading">
        <span className="tip-icon">✳</span>
        <div>
          <h2>Draft it with AI</h2>
          <p>
            Write a few rough notes about your dish. The helper fills in the form below,
            then you check and change anything before you publish.
          </p>
        </div>
      </div>

      <label htmlFor="helper-notes" className="sr-only">Notes about your recipe</label>
      <textarea
        id="helper-notes"
        rows="3"
        maxLength={MAX_NOTES_LENGTH}
        placeholder="e.g. my grandma's pasta, garlic, some cream, parmesan, a bit of spinach, about 20 min, for two"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        disabled={isLoading}
      ></textarea>

      <div className="recipe-helper-actions">
        <button type="button" className="button button-outline" onClick={draftHandler} disabled={!canSend}>
          {isLoading ? "Drafting…" : "Fill the form ↓"}
        </button>
        <span className="recipe-helper-note">AI can make mistakes. Free daily limit, up to 5 requests per minute.</span>
      </div>

      {isLoading && (
        <ul className="recipe-helper-steps is-loading" aria-label="What the helper is doing">
          {workflowSteps.map(step => <li key={step}>{step}</li>)}
        </ul>
      )}

      {doneSteps.length > 0 && (
        <ul className="recipe-helper-steps" aria-label="What the helper did">
          {doneSteps.map(step => <li key={step}>{step}</li>)}
        </ul>
      )}

      {guessed.length > 0 && (
        <p className="recipe-helper-warning" role="status">
          ⚠ Your notes didn't say{" "}
          {guessed.map(field => field === "time" ? "how long it takes" : "how many people it's for").join(" or ")},
          so I guessed. Please check it in the form.
        </p>
      )}

      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  );
}
