const KIND_LABEL = {
  deterministic: "Deterministic",
  heuristic: "Heuristic",
  "open-source": "Open source",
  "open-source-style": "Open techniques",
  hybrid: "Hybrid",
};

const STATUS_LABEL = {
  used: "Used on this map",
  planned: "Planned upgrade",
  skipped: "Skipped",
};

export default function UnderstandingStack({ understanding }) {
  if (!understanding?.tools?.length) return null;

  return (
    <div className="understand-panel">
      <p className="understand-summary">{understanding.summary}</p>
      <div className="understand-mode">
        <span className="stack-pill">{understanding.mode}</span>
        <span className="stack-pill">LLM: {understanding.llm === "off" ? "off" : understanding.llm}</span>
      </div>
      <div className="understand-grid">
        {understanding.tools.map((tool) => (
          <article
            key={tool.id}
            className={`understand-card${tool.status === "planned" ? " is-planned" : ""}`}
          >
            <div className="understand-card-top">
              <h3>{tool.name}</h3>
              <span className={`understand-status status-${tool.status}`}>
                {STATUS_LABEL[tool.status] || tool.status}
              </span>
            </div>
            <div className="understand-kind">{KIND_LABEL[tool.kind] || tool.kind}</div>
            <p>{tool.detail}</p>
          </article>
        ))}
      </div>
    </div>
  );
}
