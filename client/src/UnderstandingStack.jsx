import { useId, useState } from "react";

const SHORT = {
  ingest: "Ingest",
  markdown: "Docs",
  manifests: "Manifests",
  structure: "Layout",
  routes: "Routes",
  symbols: "Symbols",
  imports: "Imports",
  lifecycle: "Lifecycle",
  ask: "Ask",
  "tree-sitter": "tree-sitter",
  embeddings: "Embeddings",
};

const KIND_LABEL = {
  deterministic: "Deterministic",
  heuristic: "Heuristic",
  "open-source": "Open source",
  "open-source-style": "Open techniques",
  hybrid: "Hybrid",
};

export default function UnderstandingStack({ understanding }) {
  const panelId = useId();
  const [activeId, setActiveId] = useState(null);

  if (!understanding?.tools?.length) return null;

  const used = understanding.tools.filter((t) => t.status === "used");
  const planned = understanding.tools.filter((t) => t.status === "planned");
  const active = understanding.tools.find((t) => t.id === activeId) || null;
  const showPlanned = activeId === "__planned";

  function toggle(id) {
    setActiveId((cur) => (cur === id ? null : id));
  }

  return (
    <div className="lens">
      <div className="lens-bar">
        <div className="lens-label">
          <span className="lens-label-kicker">Understood with</span>
          <span className="lens-label-mode">
            {understanding.llm === "off" ? "no LLM" : "LLM optional"}
          </span>
        </div>

        <div className="lens-flow" role="list">
          {used.map((tool, i) => {
            const selected = activeId === tool.id;
            return (
              <div className="lens-flow-item" role="listitem" key={tool.id}>
                {i > 0 && <span className="lens-sep" aria-hidden="true" />}
                <button
                  type="button"
                  className={`lens-chip${selected ? " is-on" : ""}`}
                  aria-pressed={selected}
                  aria-controls={panelId}
                  onClick={() => toggle(tool.id)}
                >
                  {SHORT[tool.id] || tool.name}
                </button>
              </div>
            );
          })}
          {planned.length > 0 && (
            <div className="lens-flow-item" role="listitem">
              <span className="lens-sep" aria-hidden="true" />
              <button
                type="button"
                className={`lens-chip lens-chip-planned${showPlanned ? " is-on" : ""}`}
                aria-pressed={showPlanned}
                aria-controls={panelId}
                onClick={() => toggle("__planned")}
              >
                +{planned.length} planned
              </button>
            </div>
          )}
        </div>
      </div>

      <div
        id={panelId}
        className={`lens-detail${active || showPlanned ? " is-open" : ""}`}
        hidden={!active && !showPlanned}
      >
        {active && (
          <>
            <div className="lens-detail-top">
              <strong>{active.name}</strong>
              <span>
                {KIND_LABEL[active.kind] || active.kind} · used on this map
              </span>
            </div>
            <p>{active.detail}</p>
          </>
        )}
        {showPlanned && (
          <>
            <div className="lens-detail-top">
              <strong>Planned upgrades</strong>
              <span>Not wired yet</span>
            </div>
            <ul className="lens-planned-list">
              {planned.map((tool) => (
                <li key={tool.id}>
                  <span>{tool.name}</span>
                  <span>{tool.detail}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
