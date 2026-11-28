const KIND_LABEL = {
  deterministic: "Deterministic",
  heuristic: "Heuristic",
  "open-source": "Open source",
  "open-source-style": "Open techniques",
  hybrid: "Hybrid",
};

function ToolRow({ tool, index, planned }) {
  return (
    <li
      className={`understand-step${planned ? " is-planned" : ""}`}
      style={{ "--step-i": index }}
    >
      <div className="understand-step-rail" aria-hidden="true">
        <span className="understand-step-dot" />
      </div>
      <div className="understand-step-body">
        <div className="understand-step-top">
          <h3>{tool.name}</h3>
          <span className="understand-step-meta">
            <span className="understand-kind">{KIND_LABEL[tool.kind] || tool.kind}</span>
            <span className={`understand-status status-${tool.status}`}>
              {planned ? "Planned" : "Used"}
            </span>
          </span>
        </div>
        <p>{tool.detail}</p>
      </div>
    </li>
  );
}

export default function UnderstandingStack({ understanding }) {
  if (!understanding?.tools?.length) return null;

  const used = understanding.tools.filter((t) => t.status === "used");
  const planned = understanding.tools.filter((t) => t.status === "planned");
  const skipped = understanding.tools.filter(
    (t) => t.status !== "used" && t.status !== "planned"
  );

  return (
    <div className="understand-panel">
      <div className="understand-hero">
        <p className="understand-summary">{understanding.summary}</p>
        <div className="understand-mode">
          <span className="stack-pill">{understanding.mode}</span>
          <span className="stack-pill">
            LLM: {understanding.llm === "off" ? "off" : understanding.llm}
          </span>
          <span className="stack-pill">
            {used.length} active · {planned.length} planned
          </span>
        </div>
      </div>

      <div className="understand-groups">
        <section className="understand-group" aria-labelledby="understand-used-heading">
          <h3 id="understand-used-heading" className="understand-group-title">
            Active on this map
          </h3>
          <ol className="understand-steps">
            {used.map((tool, i) => (
              <ToolRow key={tool.id} tool={tool} index={i} planned={false} />
            ))}
          </ol>
        </section>

        {planned.length > 0 && (
          <section className="understand-group" aria-labelledby="understand-planned-heading">
            <h3 id="understand-planned-heading" className="understand-group-title">
              Next upgrades
            </h3>
            <ol className="understand-steps">
              {planned.map((tool, i) => (
                <ToolRow key={tool.id} tool={tool} index={i} planned />
              ))}
            </ol>
          </section>
        )}

        {skipped.length > 0 && (
          <section className="understand-group" aria-labelledby="understand-skipped-heading">
            <h3 id="understand-skipped-heading" className="understand-group-title">
              Skipped
            </h3>
            <ol className="understand-steps">
              {skipped.map((tool, i) => (
                <ToolRow key={tool.id} tool={tool} index={i} planned />
              ))}
            </ol>
          </section>
        )}
      </div>
    </div>
  );
}
