/** Does a file path belong to a top-level map part? */
export function pathMatchesPart(filePath, partId) {
  if (!partId) return true;
  if (!filePath) return false;
  const path = String(filePath).replace(/\\/g, "/");
  const id = String(partId).replace(/\\/g, "/");
  if (path === id) return true;
  if (path.startsWith(`${id}/`)) return true;
  // file part selected (e.g. README.md)
  if (path === id || path.endsWith(`/${id}`)) return true;
  return false;
}

export function filterByPart(items, partId, getPath = (x) => x.file || x.path) {
  if (!partId) return items || [];
  return (items || []).filter((item) => pathMatchesPart(getPath(item), partId));
}

export function filterApiGroups(groups, apis, partId) {
  if (!partId) return groups || [];
  const kept = new Set(filterByPart(apis, partId).map((a) => a.id));
  return (groups || [])
    .map((g) => {
      const items = (g.items || []).filter((i) => kept.has(i.id));
      if (!items.length) return null;
      return {
        ...g,
        items,
        count: items.length,
        methods: [...new Set(items.map((i) => i.method))],
      };
    })
    .filter(Boolean);
}

export function buildAskSuggestions(data) {
  if (!data) return [];
  const out = [];
  out.push(`What is ${data.overview?.title || data.repo?.name || "this project"} for?`);
  if (data.overview?.apiCount > 0) {
    out.push("What HTTP APIs does this expose, and what do they do?");
    const first = data.apis?.[0];
    if (first) out.push(`Explain ${first.method} ${first.path}`);
  }
  if (data.overview?.functionCount > 0) {
    const top = data.functions?.[0];
    out.push(top ? `What does ${top.name} do?` : "Which functions matter most?");
  }
  if ((data.importEdges || []).length) {
    const e = data.importEdges[0];
    out.push(`How does ${e.from} relate to ${e.to}?`);
  }
  out.push("How should a new contributor start exploring this repo?");
  // unique, max 6
  return [...new Set(out)].slice(0, 6);
}
