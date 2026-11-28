import { readdir, readFile } from "node:fs/promises";
import { join, relative, extname, basename } from "node:path";

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "vendor",
  "dist",
  "build",
  ".next",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  "target",
  ".turbo",
  ".cache",
  "out",
  "bundle",
  "min",
]);

const CODE_EXTS = new Set([
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".rb",
  ".php",
]);

const MAX_FILES = 120;
const MAX_FILE_BYTES = 100_000;
const MAX_APIS = 80;
const MAX_FUNCTIONS = 120;

async function walkCodeFiles(root, dir, out, depth = 0) {
  if (out.length >= MAX_FILES || depth > 6) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (out.length >= MAX_FILES) break;
    if (ent.name.startsWith(".") && ent.name !== ".github") continue;
    const full = join(dir, ent.name);
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      await walkCodeFiles(root, full, out, depth + 1);
      continue;
    }
    const ext = extname(ent.name).toLowerCase();
    if (!CODE_EXTS.has(ext)) continue;
    // Skip obvious minified / generated
    if (/\.min\./i.test(ent.name) || ent.name.endsWith(".d.ts")) continue;
    out.push(full);
  }
}

async function readLimited(path) {
  try {
    const buf = await readFile(path);
    return buf.subarray(0, MAX_FILE_BYTES).toString("utf8");
  } catch {
    return null;
  }
}

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

function explainApi(method, path) {
  const m = method.toUpperCase();
  const p = path || "/";
  if (m === "GET" && (p === "/" || p === "")) return "Fetches the main resource or health of this route.";
  if (m === "GET" && /health|ready|live/i.test(p)) return "Health/readiness probe — returns service status.";
  if (m === "GET" && /:/.test(p)) return `Reads a specific resource at ${p}.`;
  if (m === "GET") return `Reads data from ${p}.`;
  if (m === "POST") return `Creates or submits data via ${p}.`;
  if (m === "PUT" || m === "PATCH") return `Updates an existing resource at ${p}.`;
  if (m === "DELETE") return `Removes a resource at ${p}.`;
  if (m === "ALL" || m === "USE") return `Middleware or catch-all handler mounted at ${p}.`;
  return `Handles ${m} ${p}.`;
}

function explainFunction(name, kind, file) {
  const n = name;
  const base = basename(file);
  if (kind === "export-default") return `Default export from ${base} — likely the main entry this file exposes.`;
  if (kind === "class") return `Class \`${n}\` defined in ${base}.`;
  if (kind === "method") return `Method \`${n}\` on a class/object in ${base}.`;
  if (/^handle|^on[A-Z]/.test(n)) return `Event/request handler \`${n}\` in ${base}.`;
  if (/^get|^fetch|^load|^read/.test(n)) return `Reads or loads data — \`${n}\` in ${base}.`;
  if (/^set|^update|^save|^write|^create|^add/.test(n)) return `Writes or updates state — \`${n}\` in ${base}.`;
  if (/^is|^has|^can|^should/.test(n)) return `Predicate/check — \`${n}\` returns a yes/no answer.`;
  if (/^parse|^format|^normalize|^transform/.test(n)) return `Transforms data — \`${n}\` in ${base}.`;
  if (/^render|^draw|^paint/.test(n)) return `UI/render helper — \`${n}\` in ${base}.`;
  if (/middleware|guard|auth/i.test(n)) return `Auth/guard/middleware-style function in ${base}.`;
  return `Function \`${n}\` in ${base}.`;
}

function extractApisFromText(text, rel) {
  const apis = [];
  const patterns = [
    // Express / Connect style
    /\b(?:app|router|server)\s*\.\s*(get|post|put|patch|delete|all|use|options|head)\s*\(\s*[`'"]([^`'"]+)[`'"]/gi,
    // Express route object less common
    /\.\s*route\s*\(\s*[`'"]([^`'"]+)[`'"]\s*\)\s*\.\s*(get|post|put|patch|delete|all)/gi,
    // Fastify
    /\bfastify\s*\.\s*(get|post|put|patch|delete|all|route)\s*\(\s*[`'"]([^`'"]+)[`'"]/gi,
    // Koa-router / @koa
    /\brouter\s*\.\s*(get|post|put|patch|delete|all)\s*\(\s*[`'"]([^`'"]+)[`'"]/gi,
    // NestJS decorators
    /@(Get|Post|Put|Patch|Delete|Options|Head|All)\s*\(\s*[`'"]?([^`'")]*)[`'"]?\s*\)/gi,
    // Flask / Quart
    /@(?:app|bp|blueprint)\s*\.\s*route\s*\(\s*[`'"]([^`'"]+)[`'"](?:[^)]*methods\s*=\s*\[[^\]]*['"](\w+)['"])?/gi,
    // FastAPI
    /@(?:app|router)\s*\.\s*(get|post|put|patch|delete|options|head)\s*\(\s*[`'"]([^`'"]+)[`'"]/gi,
    // Go mux / chi / gin-ish
    /\.(?:HandleFunc|Handle)\s*\(\s*[`'"]([^`'"]+)[`'"]/gi,
    /\.(?:GET|POST|PUT|PATCH|DELETE|Any)\s*\(\s*[`'"]([^`'"]+)[`'"]/g,
    // Rails-ish in ruby (limited)
    /\b(?:get|post|put|patch|delete)\s+['"]([^'"]+)['"]/gi,
  ];

  for (const re of patterns) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      let method = "GET";
      let path = "/";
      // Different capture shapes
      if (re.source.includes("route\\s*\\(") && re.source.includes("Flask")) {
        path = m[1];
        method = (m[2] || "GET").toUpperCase();
      } else if (m[0].includes("@") && /Get|Post|Put|Patch|Delete/i.test(m[1] || "")) {
        method = String(m[1]).toUpperCase();
        path = m[2] || "/";
      } else if (/HandleFunc|Handle|\.GET|\.POST|\.Any/.test(m[0])) {
        if (m[0].includes(".GET")) method = "GET";
        else if (m[0].includes(".POST")) method = "POST";
        else if (m[0].includes(".PUT")) method = "PUT";
        else if (m[0].includes(".PATCH")) method = "PATCH";
        else if (m[0].includes(".DELETE")) method = "DELETE";
        else method = "ALL";
        path = m[1];
      } else if (m[2] && /get|post|put|patch|delete|all|use/i.test(m[1])) {
        method = String(m[1]).toUpperCase();
        path = m[2];
      } else if (m[2] && /get|post|put|patch|delete|all/i.test(m[2])) {
        // .route(path).get
        path = m[1];
        method = String(m[2]).toUpperCase();
      } else {
        method = String(m[1] || "GET").toUpperCase();
        path = m[2] || m[1] || "/";
        if (!m[2] && m[1] && m[1].startsWith("/")) {
          method = "ALL";
          path = m[1];
        }
      }
      if (!path || path.length > 180) continue;
      if (method === "USE" && path === "/") continue;
      apis.push({
        id: `${method}:${path}:${rel}:${lineOf(text, m.index)}`,
        method: method === "USE" ? "USE" : method,
        path,
        file: rel,
        line: lineOf(text, m.index),
        explain: explainApi(method, path),
      });
      if (apis.length >= MAX_APIS) return apis;
    }
  }
  return apis;
}

function extractFunctionsFromText(text, rel, ext) {
  const found = [];
  const seen = new Set();

  const push = (name, kind, index) => {
    if (!name || name.length < 2 || name.length > 80) return;
    if (/^(if|for|while|switch|catch|return|function|class|const|let|var)$/.test(name)) return;
    const key = `${kind}:${name}:${rel}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({
      id: `${rel}:${name}:${lineOf(text, index)}`,
      name,
      kind,
      file: rel,
      line: lineOf(text, index),
      explain: explainFunction(name, kind, rel),
    });
  };

  const patterns = [];

  if ([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx"].includes(ext)) {
    patterns.push(
      [/function\s*\*\s*([A-Za-z_$][\w$]*)\s*\(/g, "generator"],
      [/function\s+([A-Za-z_$][\w$]*)\s*\(/g, "function"],
      [/(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g, "function"],
      [/(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/g, "function"],
      [/(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?[A-Za-z_$][\w$]*\s*=>/g, "function"],
      [/(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/g, "function"],
      [/export\s+default\s+(?:async\s+)?function(?:\s+([A-Za-z_$][\w$]*))?/g, "export-default"],
      [/export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g, "export"],
      [/class\s+([A-Za-z_$][\w$]*)/g, "class"],
      [/^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm, "method"]
    );
  } else if (ext === ".py") {
    patterns.push(
      [/^def\s+([A-Za-z_][\w]*)\s*\(/gm, "function"],
      [/^async\s+def\s+([A-Za-z_][\w]*)\s*\(/gm, "function"],
      [/^class\s+([A-Za-z_][\w]*)/gm, "class"]
    );
  } else if (ext === ".go") {
    patterns.push(
      [/^func\s+\((?:[^)]+)\)\s+([A-Za-z_][\w]*)\s*\(/gm, "method"],
      [/^func\s+([A-Za-z_][\w]*)\s*\(/gm, "function"]
    );
  } else if (ext === ".rs") {
    patterns.push(
      [/fn\s+([A-Za-z_][\w]*)\s*(?:<[^>]*>)?\s*\(/g, "function"],
      [/struct\s+([A-Za-z_][\w]*)/g, "class"],
      [/impl\s+(?:[^{]*\s+for\s+)?([A-Za-z_][\w]*)/g, "class"]
    );
  } else if (ext === ".java") {
    patterns.push(
      [/(?:public|private|protected)\s+(?:static\s+)?[\w.<>,\[\]\s]+\s+([A-Za-z_][\w]*)\s*\(/g, "function"],
      [/class\s+([A-Za-z_][\w]*)/g, "class"]
    );
  } else if (ext === ".rb") {
    patterns.push(
      [/def\s+(?:self\.)?([A-Za-z_][\w?!]*)/g, "function"],
      [/class\s+([A-Za-z_][\w]*)/g, "class"]
    );
  } else if (ext === ".php") {
    patterns.push(
      [/function\s+([A-Za-z_][\w]*)\s*\(/g, "function"],
      [/class\s+([A-Za-z_][\w]*)/g, "class"]
    );
  }

  for (const [re, kind] of patterns) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const name = m[1] || "default";
      // Filter noisy "method" matches at top-level control flow
      if (kind === "method" && /^(if|for|while|switch|catch|try|else|do|return)$/.test(name)) continue;
      if (kind === "method" && ![".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"].includes(ext)) {
        push(name, kind, m.index);
      } else if (kind === "method") {
        // Only keep methods that look intentional (camelCase / common verbs) inside class-like files
        if (/^[a-z][A-Za-z0-9]+$/.test(name) && name.length > 3) push(name, kind, m.index);
      } else {
        push(name, kind, m.index);
      }
      if (found.length >= MAX_FUNCTIONS) return found;
    }
  }
  return found;
}

function dedupeApis(apis) {
  const seen = new Set();
  const out = [];
  for (const a of apis) {
    const key = `${a.method}:${a.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

export async function scanCode(root) {
  const files = [];
  await walkCodeFiles(root, root, files);

  const apis = [];
  const functions = [];
  const fileSummaries = [];
  const sourceExcerpts = [];

  for (const full of files) {
    const rel = relative(root, full).replace(/\\/g, "/");
    const ext = extname(full).toLowerCase();
    const text = await readLimited(full);
    if (!text) continue;

    const fileApis = extractApisFromText(text, rel);
    const fileFns = extractFunctionsFromText(text, rel, ext);
    apis.push(...fileApis);
    functions.push(...fileFns);

    if (fileApis.length || fileFns.length) {
      fileSummaries.push({
        path: rel,
        apiCount: fileApis.length,
        functionCount: fileFns.length,
      });
      // Keep a short excerpt for Q&A grounding
      sourceExcerpts.push({
        path: rel,
        text: text.slice(0, 4000),
      });
    } else if (
      /^(index|main|app|server|route|api)/i.test(basename(rel)) ||
      /\/(index|main|app|server)\./i.test(rel)
    ) {
      sourceExcerpts.push({
        path: rel,
        text: text.slice(0, 3000),
      });
    }
  }

  const uniqueApis = dedupeApis(apis).slice(0, MAX_APIS);
  // Prefer exported / top-level functions in ranking
  const rankedFns = [...functions]
    .sort((a, b) => {
      const score = (f) =>
        (f.kind === "export" || f.kind === "export-default" ? 3 : 0) +
        (f.kind === "function" ? 2 : 0) +
        (f.kind === "class" ? 2 : 0) +
        (f.kind === "method" ? 1 : 0);
      return score(b) - score(a);
    })
    .slice(0, MAX_FUNCTIONS);

  // Group APIs by path prefix for visual map nodes
  const groups = new Map();
  for (const api of uniqueApis) {
    const parts = api.path.split("/").filter(Boolean);
    const group = parts.length ? `/${parts[0]}` : "/";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(api);
  }

  const apiGroups = [...groups.entries()]
    .map(([name, items]) => ({
      id: `api:${name}`,
      name,
      count: items.length,
      methods: [...new Set(items.map((i) => i.method))],
      items,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    apis: uniqueApis,
    functions: rankedFns,
    apiGroups,
    stats: {
      filesScanned: files.length,
      apiCount: uniqueApis.length,
      functionCount: rankedFns.length,
      filesWithSymbols: fileSummaries.length,
    },
    files: fileSummaries.slice(0, 40),
    sourceExcerpts: sourceExcerpts.slice(0, 50),
  };
}
