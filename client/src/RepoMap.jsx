import { useEffect, useMemo, useState } from "react";

function layoutNodes(parts) {
  const nodes = parts.slice(0, 12);
  const w = 1000;
  const h = 340;
  const cx = w / 2;
  const cy = h / 2;
  if (nodes.length === 0) return [];
  if (nodes.length === 1) {
    return [{ ...nodes[0], x: cx - 70, y: cy - 28, w: 140, h: 56 }];
  }

  return nodes.map((part, i) => {
    const t = (i / nodes.length) * Math.PI * 2 - Math.PI / 2;
    const rx = nodes.length <= 4 ? 280 : 340;
    const ry = nodes.length <= 4 ? 100 : 110;
    const x = cx + Math.cos(t) * rx - 70;
    const y = cy + Math.sin(t) * ry - 28;
    return { ...part, x, y, w: 140, h: 56 };
  });
}

export default function RepoMap({ parts, connections, activeId, onSelect }) {
  const [active, setActive] = useState(activeId || parts[0]?.id || null);
  const nodes = useMemo(() => layoutNodes(parts), [parts]);
  const byId = useMemo(() => Object.fromEntries(nodes.map((n) => [n.id, n])), [nodes]);

  useEffect(() => {
    if (activeId && activeId !== active) setActive(activeId);
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!parts.some((p) => p.id === active)) {
      setActive(parts[0]?.id || null);
    }
  }, [parts, active]);

  const activePart = parts.find((p) => p.id === active) || parts[0];

  function select(id) {
    setActive(id);
    onSelect?.(id);
  }

  return (
    <div className="map-panel">
      <svg className="map-svg" viewBox="0 0 1000 340" role="img" aria-label="Repository part map">
        {connections.map((c, i) => {
          const a = byId[c.from];
          const b = byId[c.to];
          if (!a || !b) return null;
          const x1 = a.x + a.w / 2;
          const y1 = a.y + a.h / 2;
          const x2 = b.x + b.w / 2;
          const y2 = b.y + b.h / 2;
          const midX = (x1 + x2) / 2;
          const midY = (y1 + y2) / 2 - 24;
          const lit = active === c.from || active === c.to;
          return (
            <g key={`${c.from}-${c.to}-${i}`}>
              <path
                className={`map-edge${lit ? " active" : ""}`}
                d={`M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`}
              />
              {lit && (
                <text
                  x={midX}
                  y={midY - 6}
                  textAnchor="middle"
                  style={{ fontFamily: "IBM Plex Mono, monospace", fontSize: 10, fill: "#0f766e" }}
                >
                  {c.label}
                </text>
              )}
            </g>
          );
        })}
        {nodes.map((n) => (
          <g
            key={n.id}
            className={`map-node${active === n.id ? " active" : ""}`}
            transform={`translate(${n.x} ${n.y})`}
            role="button"
            tabIndex={0}
            aria-pressed={active === n.id}
            onClick={(e) => {
              e.stopPropagation();
              select(n.id);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                select(n.id);
              }
            }}
          >
            {/* Larger hit target */}
            <rect width={n.w} height={n.h} rx="2" fill="transparent" stroke="transparent" />
            <rect width={n.w} height={n.h} rx="2" />
            <text x="12" y="24" style={{ pointerEvents: "none" }}>
              {n.name.length > 16 ? `${n.name.slice(0, 15)}…` : n.name}
            </text>
            <text className="role" x="12" y="42" style={{ pointerEvents: "none" }}>
              {(n.role || "").length > 22 ? `${n.role.slice(0, 21)}…` : n.role}
            </text>
          </g>
        ))}
      </svg>
      <div className="map-legend">
        <span>Click a node to focus it</span>
        <span>
          {connections.length
            ? `${connections.length} relation${connections.length === 1 ? "" : "s"} drawn`
            : "No cross-part relations inferred yet"}
        </span>
        <span>{parts.length} mapped parts</span>
      </div>
      {activePart && (
        <div className="map-detail" key={activePart.id}>
          <h3>{activePart.name}</h3>
          <p>{activePart.role}</p>
          {activePart.children?.length > 0 && (
            <div className="children">Contains: {activePart.children.join(", ")}</div>
          )}
        </div>
      )}
    </div>
  );
}
