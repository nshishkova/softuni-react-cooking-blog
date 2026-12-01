import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { assistantApi } from "../../api";
import { useAuth } from "../../hooks/useAuth";

const suggestions = [
  "I have chicken, rice and spinach. What can I cook?",
  "Suggest a dessert that takes under 30 minutes.",
  "What could I make from my saved recipes tonight?",
];

export default function Assistant() {
  const { accessToken, user } = useAuth();
  // Each message: { role: "user" | "assistant", content, steps?, recipes?, isError? }
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const chatEndRef = useRef(null);

  const firstName = (user?.user_metadata?.name || "").split(" ")[0];

  // Keep the newest message in view
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, isLoading]);

  const send = async (text) => {
    const message = text.trim();
    if (!message || isLoading) {
      return;
    }

    // The earlier conversation (without errors), so the assistant remembers what was said
    const history = messages
      .filter(m => !m.isError)
      .map(({ role, content }) => ({ role, content }));

    setMessages(state => [...state, { role: "user", content: message }]);
    setInput("");
    setIsLoading(true);

    try {
      const result = await assistantApi.ask(message, history, accessToken);

      setMessages(state => [
        ...state,
        { role: "assistant", content: result.reply, steps: result.steps, recipes: result.recipes },
      ]);
    } catch (error) {
      setMessages(state => [...state, { role: "assistant", content: error.message, isError: true }]);
    } finally {
      setIsLoading(false);
    }
  };

  const onSubmit = (event) => {
    event.preventDefault();
    send(input);
  };

  // Enter sends the message, Shift + Enter adds a new line
  const onKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send(input);
    }
  };

  return (
    <main className="container assistant-page" id="main">
      <section className="assistant-heading">
        <span className="eyebrow">Kitchen assistant · AI agent</span>
        <h1>What's in your <em>fridge?</em></h1>
        <p className="section-subtitle">
          Tell me what you have and how much time you've got. I'll search the FoodMates recipes,
          read the best ones and suggest what to cook.
        </p>
      </section>

      <section className="assistant-chat" aria-label="Chat with the Kitchen Assistant">
        <div className="assistant-messages" aria-live="polite">
          {messages.length === 0 && (
            <div className="assistant-welcome">
              <p>Hi{firstName ? ` ${firstName}` : ""}! Try one of these:</p>
              <div className="assistant-suggestions">
                {suggestions.map(suggestion => (
                  <button
                    key={suggestion}
                    type="button"
                    className="assistant-suggestion"
                    onClick={() => send(suggestion)}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((message, index) => (
            <ChatMessage key={index} {...message} />
          ))}

          {isLoading && (
            <div className="assistant-message is-assistant">
              <p className="assistant-thinking">Looking through the recipes…</p>
            </div>
          )}

          <div ref={chatEndRef} />
        </div>

        <form className="assistant-form" onSubmit={onSubmit}>
          <label htmlFor="assistant-input" className="sr-only">Your message</label>
          <textarea
            id="assistant-input"
            rows={2}
            maxLength={1000}
            placeholder="e.g. I have eggs, tomatoes and 20 minutes…"
            value={input}
            onChange={event => setInput(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <button type="submit" className="button button-primary" disabled={isLoading || !input.trim()}>
            Ask
          </button>
        </form>
        <p className="assistant-note">
          The assistant is AI and can make mistakes. Free daily limit, up to 5 messages per minute.
        </p>
      </section>
    </main>
  );
}

function ChatMessage({ role, content, steps = [], recipes = [], isError }) {
  const className = [
    "assistant-message",
    role === "user" ? "is-user" : "is-assistant",
    isError ? "is-error" : "",
  ].join(" ");

  return (
    <div className={className}>
      {/* What the agent did before answering: the tools it chose to use */}
      {steps.length > 0 && (
        <ul className="assistant-steps" aria-label="What the assistant did">
          {steps.map((step, index) => <li key={index}>{step}</li>)}
        </ul>
      )}

      <p className="assistant-text">{content}</p>

      {recipes.length > 0 && (
        <div className="assistant-recipes">
          {recipes.map(recipe => (
            <Link key={recipe.id} to={`/recipes/${recipe.id}`} className="assistant-recipe">
              <strong>{recipe.title}</strong>
              <span>{recipe.category} · {recipe.prepTime} min ↗</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
