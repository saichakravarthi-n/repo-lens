const LAYER_TONE = {
  L3: "layer-l3",
  L4: "layer-l4",
  L7: "layer-l7",
  App: "layer-app",
};

export default function ApiLifecycle({ lifecycle, method, path }) {
  if (!lifecycle?.steps?.length) {
    return (
      <div className="api-life empty-atlas">
        No lifecycle inferred for this route yet.
      </div>
    );
  }

  return (
    <div className="api-life" aria-label="API request lifecycle">
      <div className="api-life-head">
        <div>
          <div className="api-life-kicker">Request lifecycle</div>
          <h3>
            <span className="api-life-method">{lifecycle.method || method}</span>{" "}
            {lifecycle.path || path}
          </h3>
        </div>
        <p className="api-life-summary">{lifecycle.summary}</p>
      </div>

      <ol className="api-life-flow">
        {lifecycle.steps.map((s, i) => (
          <li key={s.id} className="api-life-step" style={{ "--life-i": i }}>
            <div className="api-life-index">{String(i + 1).padStart(2, "0")}</div>
            <div className="api-life-card">
              <div className="api-life-card-top">
                <strong>{s.title}</strong>
                <span className={`api-life-layer ${LAYER_TONE[s.layer] || ""}`}>
                  {s.layer}
                </span>
              </div>
              <p>{s.detail}</p>
            </div>
            {i < lifecycle.steps.length - 1 && (
              <div className="api-life-arrow" aria-hidden="true" />
            )}
          </li>
        ))}
      </ol>

      <p className="api-life-note">
        Layers: <b>L3</b> IP/DNS · <b>L4</b> TCP/TLS · <b>L7</b> HTTP routing ·{" "}
        <b>App</b> your handler. If this API sits behind AWS ALB in production, the
        ALB hop is L7 on top of a separate ALB→target TCP connection.
      </p>
    </div>
  );
}
