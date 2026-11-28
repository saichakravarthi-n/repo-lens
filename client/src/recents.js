const KEY = "repo-lens.recents.v1";
const MAX = 8;

export function loadRecents() {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveRecent(entry) {
  if (!entry?.kind) return loadRecents();
  const next = {
    kind: entry.kind, // git | local-path | upload
    label: entry.label || entry.url || entry.localPath || "Project",
    url: entry.url || null,
    localPath: entry.localPath || null,
    title: entry.title || entry.label || "Project",
    at: Date.now(),
  };
  const prev = loadRecents().filter((r) => {
    if (next.kind === "git") return !(r.kind === "git" && r.url === next.url);
    if (next.kind === "local-path") return !(r.kind === "local-path" && r.localPath === next.localPath);
    return !(r.kind === next.kind && r.label === next.label);
  });
  const list = [next, ...prev].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // ignore quota
  }
  return list;
}

export function clearRecents() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
  return [];
}
