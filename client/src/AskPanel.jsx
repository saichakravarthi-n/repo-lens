import { useEffect, useRef, useState } from "react";

const DEFAULT_SUGGESTIONS = [
  "What is this project for?",
  "What APIs does it expose?",
  "How do I install or run it?",
  "Which functions matter most?",
  "How is the repo structured?",
];

export default function AskPanel({
  sessionId,
  askBundle,
  repoName,
  url,
  localPath,
  suggestions,
}) {
  const starterSuggestions =
    suggestions?.length > 0 ? suggestions : DEFAULT_SUGGESTIONS;
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState([]);
  const endRef = useRef(null);
  const canAsk = Boolean(sessionId || askBundle);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, busy]);

  async function ask(q) {
    const text = (q ?? question).trim();
    if (!text || busy) return;
    setQuestion("");
    setError("");
    setBusy(true);
    setMessages((prev) => [...prev, { role: "user", text }]);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: text,
          sessionId,
          askBundle,
          url,
          localPath,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not answer.");
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: body.answer,
          sources: body.sources || [],
          mode: body.mode,
        },
      ]);
    } catch (err) {
      setError(err.message || "Ask failed.");
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: err.message || "Ask failed.",
          isError: true,
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e) {
    e.preventDefault();
    ask();
  }

  return (
    <div className="ask-panel">
      <div className="ask-intro">
        <p>
          Ask anything about <strong>{repoName || "this repo"}</strong>. Answers
          are grounded in the indexed README, docs, APIs, functions, and source
          excerpts from this map session.
        </p>
      </div>

      {!messages.length && (
        <div className="ask-suggestions">
          {starterSuggestions.map((s) => (
            <button key={s} type="button" className="chip" disabled={busy} onClick={() => ask(s)}>
              {s}
            </button>
          ))}
        </div>
      )}

      <div className="ask-thread" aria-live="polite">
        {messages.map((m, i) => (
          <div key={i} className={`ask-bubble ask-${m.role}${m.isError ? " ask-error" : ""}`}>
            <div className="ask-role">{m.role === "user" ? "You" : "Repo Lens"}</div>
            <div className="ask-text">{m.text}</div>
            {m.sources?.length > 0 && (
              <div className="ask-sources">
                Sources: {m.sources.join(" · ")}
              </div>
            )}
          </div>
        ))}
        {busy && (
          <div className="ask-bubble ask-assistant">
            <div className="ask-role">Repo Lens</div>
            <div className="ask-text ask-thinking">Searching the indexed repo…</div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form className="ask-form" onSubmit={onSubmit}>
        <input
          className="lens-input"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about APIs, functions, install, architecture…"
          disabled={busy || !canAsk}
          aria-label="Question about this repository"
        />
        <button className="btn btn-primary" type="submit" disabled={busy || !canAsk || !question.trim()}>
          Ask
        </button>
      </form>
      {error && !messages.length && <div className="error-banner">{error}</div>}
      {!canAsk && (
        <div className="ask-warn">Map the repo first so there is an indexed session to ask against.</div>
      )}
    </div>
  );
}
