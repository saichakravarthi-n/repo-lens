import { useEffect, useMemo, useState } from "react";
import ApiLifecycle from "./ApiLifecycle.jsx";

const METHOD_COLORS = {
  GET: "#0f766e",
  POST: "#0369a1",
  PUT: "#a16207",
  PATCH: "#a16207",
  DELETE: "#b42318",
  USE: "#64748b",
  ALL: "#64748b",
  OPTIONS: "#64748b",
  HEAD: "#64748b",
};

function ApiMap({ groups, apis, activeGroupId, activeApiId, onSelectGroup, onSelectApi }) {
  const nodes = useMemo(() => {
    const list = groups.slice(0, 10);
    if (!list.length) return [];
    const w = 1000;
    const h = 300;
    const cx = w / 2;
    const cy = h / 2;
    return list.map((g, i) => {
      const t = (i / Math.max(list.length, 1)) * Math.PI * 2 - Math.PI / 2;
      const rx = list.length <= 3 ? 220 : 300;
      const ry = 95;
      return {
        ...g,
        x: cx + Math.cos(t) * rx - 70,
        y: cy + Math.sin(t) * ry - 28,
        w: 140,
        h: 56,
      };
    });
  }, [groups]);

  const activeGroup = groups.find((g) => g.id === activeGroupId) || groups[0];
  const activeApis = activeGroup
    ? apis.filter((a) => activeGroup.items.some((i) => i.id === a.id))
    : apis;
  const selectedApi =
    apis.find((a) => a.id === activeApiId) ||
    activeApis[0] ||
    null;

  if (!groups.length) {
    return (
      <div className="empty-atlas">
        No HTTP route patterns detected in scanned source. This repo may be a library without a web API.
      </div>
    );
  }

  return (
    <div className="atlas-panel">
      <svg className="map-svg atlas-svg" viewBox="0 0 1000 300" role="img" aria-label="API group map">
        {nodes.map((n, i) => {
          const next = nodes[(i + 1) % nodes.length];
          if (nodes.length < 2) return null;
          return (
            <path
              key={`e-${n.id}`}
              className={`map-edge${activeGroupId === n.id || activeGroupId === next.id ? " active" : ""}`}
              d={`M ${n.x + n.w / 2} ${n.y + n.h / 2} Q 500 150 ${next.x + next.w / 2} ${next.y + next.h / 2}`}
            />
          );
        })}
        {nodes.map((n) => (
          <g
            key={n.id}
            className={`map-node${activeGroupId === n.id ? " active" : ""}`}
            transform={`translate(${n.x} ${n.y})`}
            role="button"
            tabIndex={0}
            onClick={() => onSelectGroup(n.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") onSelectGroup(n.id);
            }}
          >
            <rect width={n.w} height={n.h} rx="2" />
            <text x="12" y="24">{n.name}</text>
            <text className="role" x="12" y="42">
              {n.count} route{n.count === 1 ? "" : "s"} · {n.methods.slice(0, 3).join("/")}
            </text>
          </g>
        ))}
      </svg>
      <div className="map-legend">
        <span>Click a path group, then a route to see its lifecycle</span>
        <span>{apis.length} routes indexed</span>
        <span>{groups.length} groups</span>
      </div>
      <div className="api-split">
        <div className="symbol-list">
          {activeApis.map((api) => (
            <button
              type="button"
              key={api.id}
              className={`symbol-row${selectedApi?.id === api.id ? " active" : ""}`}
              onClick={() => onSelectApi(api.id)}
            >
              <span className="method-pill" style={{ color: METHOD_COLORS[api.method] || "#334155" }}>
                {api.method}
              </span>
              <span className="symbol-main">
                <strong>{api.path}</strong>
                <span className="symbol-explain">{api.explain}</span>
                <span className="symbol-meta">
                  {api.file}:{api.line}
                </span>
              </span>
            </button>
          ))}
        </div>
        {selectedApi && (
          <ApiLifecycle
            key={selectedApi.id}
            lifecycle={selectedApi.lifecycle}
            method={selectedApi.method}
            path={selectedApi.path}
          />
        )}
      </div>
    </div>
  );
}

function FunctionExplorer({ functions, activeId, onSelect }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return functions.filter((f) => {
      if (kind !== "all" && f.kind !== kind) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        f.file.toLowerCase().includes(q) ||
        (f.explain || "").toLowerCase().includes(q)
      );
    });
  }, [functions, query, kind]);

  const active = functions.find((f) => f.id === activeId) || filtered[0];

  if (!functions.length) {
    return (
      <div className="empty-atlas">
        No functions/classes detected in scanned source files.
      </div>
    );
  }

  const kinds = ["all", ...new Set(functions.map((f) => f.kind))];

  return (
    <div className="atlas-panel fn-panel">
      <div className="fn-toolbar">
        <input
          className="lens-input fn-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter functions…"
          aria-label="Filter functions"
        />
        <div className="fn-kinds">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              className={`chip${kind === k ? " chip-on" : ""}`}
              onClick={() => setKind(k)}
            >
              {k}
            </button>
          ))}
        </div>
      </div>
      <div className="fn-split">
        <div className="symbol-list fn-list">
          {filtered.slice(0, 80).map((f) => (
            <button
              type="button"
              key={f.id}
              className={`symbol-row${active?.id === f.id ? " active" : ""}`}
              onClick={() => onSelect(f.id)}
            >
              <span className="kind-pill">{f.kind}</span>
              <span className="symbol-main">
                <strong>{f.name}</strong>
                <span className="symbol-meta">
                  {f.file}:{f.line}
                </span>
              </span>
            </button>
          ))}
        </div>
        {active && (
          <div className="fn-detail" key={active.id}>
            <div className="fn-detail-kicker">{active.kind}</div>
            <h3>{active.name}</h3>
            <p>{active.explain}</p>
            <div className="symbol-meta">
              {active.file}:{active.line}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function CodeAtlas({
  apis = [],
  apiGroups = [],
  functions = [],
  focusLabel = null,
  emptyHint = null,
}) {
  const [tab, setTab] = useState(apis.length ? "apis" : "functions");
  const [activeGroup, setActiveGroup] = useState(apiGroups[0]?.id || null);
  const [activeApi, setActiveApi] = useState(null);
  const [activeFn, setActiveFn] = useState(functions[0]?.id || null);

  useEffect(() => {
    const groupId = apiGroups[0]?.id || null;
    setActiveGroup(groupId);
    const firstInGroup = groupId
      ? apis.find((a) => apiGroups[0]?.items?.some((i) => i.id === a.id))
      : apis[0];
    setActiveApi(firstInGroup?.id || apis[0]?.id || null);
    setActiveFn(functions[0]?.id || null);
    if (!apis.length && functions.length) setTab("functions");
    else if (apis.length) setTab("apis");
  }, [apis, apiGroups, functions]);

  function selectGroup(id) {
    setActiveGroup(id);
    const group = apiGroups.find((g) => g.id === id);
    const first = apis.find((a) => group?.items?.some((i) => i.id === a.id));
    if (first) setActiveApi(first.id);
  }

  return (
    <div className="code-atlas">
      {focusLabel && (
        <div className="atlas-focus-banner">
          Showing symbols under <strong>{focusLabel}</strong>
          {emptyHint ? ` · ${emptyHint}` : ""}
        </div>
      )}
      <div className="atlas-tabs">
        <button
          type="button"
          className={`atlas-tab${tab === "apis" ? " on" : ""}`}
          onClick={() => setTab("apis")}
        >
          APIs <span>{apis.length}</span>
        </button>
        <button
          type="button"
          className={`atlas-tab${tab === "functions" ? " on" : ""}`}
          onClick={() => setTab("functions")}
        >
          Functions <span>{functions.length}</span>
        </button>
      </div>
      {tab === "apis" ? (
        <ApiMap
          groups={apiGroups}
          apis={apis}
          activeGroupId={activeGroup}
          activeApiId={activeApi}
          onSelectGroup={selectGroup}
          onSelectApi={setActiveApi}
        />
      ) : (
        <FunctionExplorer functions={functions} activeId={activeFn} onSelect={setActiveFn} />
      )}
    </div>
  );
}
