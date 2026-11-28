import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, extname, basename } from "node:path";
import { scanCode } from "./codeScan.js";
import { scanImports } from "./imports.js";
import { buildUnderstandingPipeline } from "./pipeline.js";
import { enrichApisWithLifecycle } from "./apiLifecycle.js";

const DOC_NAMES = new Set([
  "readme.md",
  "readme",
  "contributing.md",
  "changelog.md",
  "history.md",
  "license",
  "license.md",
  "code_of_conduct.md",
  "security.md",
  "architecture.md",
  "design.md",
  "overview.md",
  "getting-started.md",
  "quickstart.md",
]);

const MANIFEST_FILES = [
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "Cargo.toml",
  "go.mod",
  "pyproject.toml",
  "requirements.txt",
  "setup.py",
  "Pipfile",
  "Gemfile",
  "composer.json",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "Makefile",
  "CMakeLists.txt",
  "Dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "tsconfig.json",
  "vite.config.js",
  "vite.config.ts",
  "next.config.js",
  "next.config.mjs",
  "next.config.ts",
];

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
]);

const MAX_MD_FILES = 40;
const MAX_MD_BYTES = 120_000;
const MAX_TREE_ENTRIES = 80;

async function safeRead(path, max = MAX_MD_BYTES) {
  try {
    const buf = await readFile(path);
    const truncated = buf.length > max;
    const text = buf.subarray(0, max).toString("utf8");
    return { text, truncated, bytes: buf.length };
  } catch {
    return null;
  }
}

async function walkMarkdown(root, dir, out, depth = 0) {
  if (out.length >= MAX_MD_FILES || depth > 5) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (out.length >= MAX_MD_FILES) break;
    if (ent.name.startsWith(".") && ent.name !== ".github") continue;
    const full = join(dir, ent.name);
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      await walkMarkdown(root, full, out, depth + 1);
    } else if (/\.(md|mdx|rst|txt)$/i.test(ent.name) || DOC_NAMES.has(ent.name.toLowerCase())) {
      if (ent.name.toLowerCase() === "license" || ent.name.toLowerCase() === "license.txt") continue;
      const rel = relative(root, full);
      const data = await safeRead(full);
      if (!data) continue;
      out.push({
        path: rel.replace(/\\/g, "/"),
        name: ent.name,
        text: data.text,
        truncated: data.truncated,
      });
    }
  }
}

async function topLevelStructure(root) {
  const entries = await readdir(root, { withFileTypes: true });
  const items = [];
  for (const ent of entries) {
    if (ent.name === ".git") continue;
    const full = join(root, ent.name);
    let kind = ent.isDirectory() ? "dir" : "file";
    let children = [];
    if (ent.isDirectory() && !SKIP_DIRS.has(ent.name)) {
      try {
        const kids = await readdir(full, { withFileTypes: true });
        children = kids
          .filter((k) => k.name !== ".git" && !SKIP_DIRS.has(k.name))
          .slice(0, 24)
          .map((k) => ({
            name: k.name,
            kind: k.isDirectory() ? "dir" : "file",
          }));
      } catch {
        children = [];
      }
    }
    items.push({ name: ent.name, kind, children });
  }
  items.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return items.slice(0, MAX_TREE_ENTRIES);
}

function extractTitle(md) {
  const m = md.match(/^#\s+(.+)$/m);
  return m ? cleanInline(m[1]) : null;
}

function cleanInline(s) {
  return s
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function looksLikeCode(text) {
  const t = text.trim();
  if (!t) return true;
  if (/^```/.test(t) || /```$/.test(t)) return true;
  if (/\/\/=>/.test(t) || /\/\/\s*=>/.test(t)) return true;
  if (/[{;}=<>]/.test(t) && (t.match(/[{;}]/g) || []).length >= 2) return true;
  if (/^(npm |yarn |pnpm |bun |pip |cargo |go |docker )/i.test(t) && t.length < 120) return true;
  if (/^[a-zA-Z_$][\w$]*\s*\(/.test(t) && /;/.test(t)) return true;
  if ((t.match(/`/g) || []).length >= 4 && t.length < 160) return true;
  // Mostly punctuation / identifiers, little prose
  const words = t.split(/\s+/).filter(Boolean);
  const proseWords = words.filter((w) => /^[A-Za-z][A-Za-z'-]{2,}$/.test(w));
  if (words.length <= 8 && proseWords.length <= 2) return true;
  return false;
}

function extractParagraphs(md, limit = 3) {
  const withoutFront = md.replace(/^---[\s\S]*?---\s*/, "");
  const blocks = withoutFront
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean)
    .filter((b) => {
      if (b.startsWith("#") || b.startsWith("```") || b.startsWith("|") || b.startsWith("<")) return false;
      if (b.startsWith("- [")) return false;
      if (/^[-*+]\s/.test(b) && b.length < 120) return false;
      return true;
    });
  const paras = [];
  for (const b of blocks) {
    if (/^```/.test(b)) continue;
    if (/^#{1,6}\s/.test(b)) continue;
    if (/^[-*+]\s/.test(b) && b.length < 120) continue;
    // Skip badge / shield rows and link-only blocks
    if (/\[!\[[^\]]*\]\([^)]+\)\]\([^)]+\)/.test(b) && (b.match(/\[!\[/g) || []).length >= 1) {
      const withoutBadges = b.replace(/\[!\[[^\]]*\]\([^)]+\)\]\([^)]+\)/g, "").trim();
      if (withoutBadges.length < 40) continue;
    }
    if (/^!\[/.test(b) && b.length < 200) continue;
    if (looksLikeCode(b)) continue;
    const text = cleanInline(b.replace(/\n/g, " "));
    if (text.length < 40) continue;
    if (looksLikeCode(text)) continue;
    if (/^(build status|npm version|npm downloads|install size|license)/i.test(text)) continue;
    paras.push(text);
    if (paras.length >= limit) break;
  }
  return paras;
}

function extractSectionBody(md, headingText) {
  const lines = md.split("\n");
  let start = -1;
  let level = 2;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,3})\s+(.+)$/);
    if (m && cleanInline(m[2]).toLowerCase() === cleanInline(headingText).toLowerCase()) {
      start = i + 1;
      level = m[1].length;
      break;
    }
  }
  if (start < 0) return null;
  const collected = [];
  for (let i = start; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,3})\s+/);
    if (m && m[1].length <= level) break;
    collected.push(lines[i]);
  }
  const chunk = collected.join("\n").trim();
  if (!chunk) return null;
  const para = extractParagraphs(chunk, 1)[0];
  if (para) return para;
  // Prefer a short install command line when that is all the section has
  const bodyLines = chunk
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^```/.test(l));
  const cmd = bodyLines.find((l) =>
    /^(npm |yarn |pnpm |bun |pip |cargo |go get|composer |gem )/i.test(l)
  );
  if (cmd) return `From the docs: \`${cmd}\`.`;
  if (bodyLines[0] && bodyLines[0].length < 120 && !looksLikeCode(bodyLines[0])) {
    return cleanInline(bodyLines[0]);
  }
  return `See “${headingText}” in the README for the author-documented entry path.`;
}

function extractHeadings(md) {
  const headings = [];
  for (const line of md.split("\n")) {
    const m = line.match(/^(#{1,3})\s+(.+)$/);
    if (m) {
      headings.push({ level: m[1].length, text: cleanInline(m[2]) });
    }
  }
  return headings;
}

function inferStack(manifests, structure) {
  const names = new Set(structure.map((s) => s.name.toLowerCase()));
  const stack = [];
  if (manifests.packageJson) {
    stack.push("JavaScript/Node");
    const deps = {
      ...(manifests.packageJson.dependencies || {}),
      ...(manifests.packageJson.devDependencies || {}),
    };
    if (deps.react || deps["react-dom"]) stack.push("React");
    if (deps.next) stack.push("Next.js");
    if (deps.vue) stack.push("Vue");
    if (deps.express || deps.fastify || deps.koa) stack.push("HTTP server");
    if (deps.typescript || names.has("tsconfig.json")) stack.push("TypeScript");
    if (deps.vite) stack.push("Vite");
  }
  if (manifests.cargoToml) stack.push("Rust");
  if (manifests.goMod) stack.push("Go");
  if (manifests.pyproject || manifests.requirements || names.has("setup.py")) stack.push("Python");
  if (names.has("dockerfile") || names.has("docker-compose.yml")) stack.push("Docker");
  if (names.has("makefile")) stack.push("Make");
  return [...new Set(stack)];
}

function roleForPath(name, kind) {
  const n = name.toLowerCase();
  if (kind === "file") {
    if (n.startsWith("readme")) return "Project introduction";
    if (n === "package.json") return "Node package manifest";
    if (n === "cargo.toml") return "Rust crate manifest";
    if (n === "go.mod") return "Go module manifest";
    if (n.includes("docker")) return "Container definition";
    if (n === "makefile") return "Build / task entrypoints";
    return "Project file";
  }
  const map = {
    src: "Application source",
    lib: "Library code",
    app: "App entry / routes",
    apps: "Application packages",
    packages: "Shared packages",
    docs: "Documentation",
    doc: "Documentation",
    test: "Tests",
    tests: "Tests",
    __tests__: "Tests",
    spec: "Specs / tests",
    scripts: "Tooling scripts",
    tools: "Developer tools",
    examples: "Usage examples",
    example: "Usage examples",
    demo: "Demos",
    public: "Static assets",
    assets: "Static assets",
    static: "Static assets",
    config: "Configuration",
    configs: "Configuration",
    ".github": "CI and community meta",
    cmd: "CLI entrypoints",
    internal: "Internal packages",
    pkg: "Go packages",
    api: "API layer",
    server: "Server",
    client: "Client",
    web: "Web frontend",
    ui: "UI components",
    components: "UI components",
    pages: "Pages / routes",
    routes: "Routes",
    middleware: "Middleware",
    models: "Data models",
    db: "Database",
    migrations: "Schema migrations",
  };
  return map[n] || (kind === "dir" ? "Project area" : "File");
}

function buildParts(structure, manifests, docs) {
  const parts = [];
  for (const item of structure) {
    if (item.name.startsWith(".") && item.name !== ".github") continue;
    if (item.kind === "file" && !MANIFEST_FILES.includes(item.name) && !/^readme/i.test(item.name)) {
      continue;
    }
    parts.push({
      id: item.name,
      name: item.name,
      kind: item.kind,
      role: roleForPath(item.name, item.kind),
      children: (item.children || []).slice(0, 8).map((c) => c.name),
    });
  }

  // Ensure docs folder surfaces even if empty-ish
  const hasDocsPart = parts.some((p) => p.name.toLowerCase() === "docs" || p.name.toLowerCase() === "doc");
  if (!hasDocsPart && docs.some((d) => d.path.startsWith("docs/") || d.path.startsWith("doc/"))) {
    parts.push({
      id: "docs",
      name: "docs",
      kind: "dir",
      role: "Documentation",
      children: docs.filter((d) => d.path.startsWith("docs/") || d.path.startsWith("doc/")).map((d) => d.path).slice(0, 8),
    });
  }

  return parts.slice(0, 16);
}

function buildConnections(parts, docs, stack) {
  const connections = [];
  const byName = Object.fromEntries(parts.map((p) => [p.name.toLowerCase(), p]));

  const link = (from, to, label) => {
    if (!byName[from] || !byName[to]) return;
    connections.push({ from, to, label });
  };

  link("src", "test", "verified by");
  link("src", "tests", "verified by");
  link("lib", "test", "verified by");
  link("lib", "tests", "verified by");
  link("app", "public", "serves");
  link("server", "client", "API for");
  link("client", "server", "calls");
  link("cmd", "internal", "uses");
  link("cmd", "pkg", "uses");
  link("docs", "src", "describes");
  link("docs", "lib", "describes");
  link("docs", "app", "describes");
  link("packages", "apps", "consumed by");
  link("src", "docs", "documented in");

  // Doc-grounded links: if a doc mentions another top-level dir
  const topNames = parts.filter((p) => p.kind === "dir").map((p) => p.name);
  for (const doc of docs.slice(0, 12)) {
    const lower = doc.text.toLowerCase();
    for (const name of topNames) {
      if (name.length < 3) continue;
      const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      if (re.test(lower) && doc.path.toLowerCase().includes("readme") === false) {
        const from = doc.path.split("/")[0].toLowerCase() === "docs" || doc.path.split("/")[0].toLowerCase() === "doc"
          ? (byName.docs ? "docs" : byName.doc ? "doc" : null)
          : null;
        if (from && byName[name.toLowerCase()]) {
          const exists = connections.some((c) => c.from === from && c.to === name.toLowerCase());
          if (!exists) {
            connections.push({
              from,
              to: name.toLowerCase(),
              label: "mentions",
            });
          }
        }
      }
    }
  }

  if (stack.includes("Docker") && byName.src) {
    connections.push({ from: "dockerfile", to: "src", label: "packages" });
  }

  // Soft links for small repos that only expose readme / manifest / meta
  const readmePart = parts.find((p) => /^readme/i.test(p.name));
  const pkgPart = parts.find((p) => p.name === "package.json");
  const metaPart = parts.find((p) => p.name === ".github");
  if (readmePart && pkgPart) {
    connections.push({ from: readmePart.id, to: pkgPart.id, label: "describes" });
  }
  if (readmePart && metaPart) {
    connections.push({ from: metaPart.id, to: readmePart.id, label: "supports" });
  }
  if (pkgPart && parts.some((p) => p.name === "lib" || p.name === "src" || p.name === "index.js")) {
    const code = parts.find((p) => p.name === "lib" || p.name === "src") || parts.find((p) => p.name === "index.js");
    if (code) connections.push({ from: pkgPart.id, to: code.id, label: "packages" });
  }

  // Deduplicate
  const seen = new Set();
  return connections.filter((c) => {
    const key = `${c.from}->${c.to}:${c.label}`;
    if (seen.has(key)) return false;
    seen.add(key);
    // normalize ids to actual part ids
    const fromPart = parts.find((p) => p.name.toLowerCase() === String(c.from).toLowerCase() || p.id === c.from);
    const toPart = parts.find((p) => p.name.toLowerCase() === String(c.to).toLowerCase() || p.id === c.to);
    if (!fromPart || !toPart) return false;
    c.from = fromPart.id;
    c.to = toPart.id;
    return true;
  }).slice(0, 14);
}

function buildNarrative(readme, docs, parts, stack, displayName, pkgDescription = "") {
  const sections = [];
  const readmeParas = readme ? extractParagraphs(readme.text, 4) : [];
  const title = readme ? extractTitle(readme.text) : null;

  const purposeBody =
    readmeParas[0] ||
    pkgDescription ||
    `${displayName} did not expose a clear README summary. The map below is based on directory layout and manifests.`;

  sections.push({
    id: "purpose",
    title: "What this project is for",
    source: readme ? readme.path : pkgDescription ? "package.json" : null,
    body: purposeBody,
  });

  if (readmeParas[1] && !looksLikeCode(readmeParas[1])) {
    sections.push({
      id: "context",
      title: "How the authors frame it",
      source: readme.path,
      body: readmeParas[1],
    });
  }

  if (stack.length) {
    sections.push({
      id: "stack",
      title: "Technology shape",
      source: null,
      body: `From the repo manifests and top-level files, this project looks like: ${stack.join(", ")}.`,
    });
  }

  // Walkthrough stops from major dirs
  const dirParts = parts.filter((p) => p.kind === "dir").slice(0, 6);
  if (dirParts.length) {
    sections.push({
      id: "layout",
      title: "How the major parts fit",
      source: null,
      body: dirParts.map((p) => `${p.name} — ${p.role}${p.children.length ? ` (includes ${p.children.slice(0, 4).join(", ")})` : ""}`).join(" · "),
      stops: dirParts.map((p) => ({
        id: p.id,
        title: p.name,
        detail: p.role,
      })),
    });
  }

  // Doc-driven chapters from secondary markdown
  const secondary = docs
    .filter((d) => d !== readme && !/^license/i.test(d.name))
    .slice(0, 8);

  for (const doc of secondary) {
    const headings = extractHeadings(doc.text).filter((h) => h.level <= 2).slice(0, 4);
    const paras = extractParagraphs(doc.text, 2);
    if (!paras[0] && !headings.length) continue;
    sections.push({
      id: `doc-${doc.path}`,
      title: extractTitle(doc.text) || doc.path,
      source: doc.path,
      body: paras[0] || `Key sections: ${headings.map((h) => h.text).join(", ")}.`,
      headings: headings.map((h) => h.text),
    });
  }

  // Getting started hints from README headings
  if (readme) {
    const heads = extractHeadings(readme.text);
    const start = heads.find((h) => /install|getting started|quick\s*start|usage|how to|setup/i.test(h.text));
    if (start) {
      const body = extractSectionBody(readme.text, start.text);
      sections.push({
        id: "start",
        title: start.text,
        source: readme.path,
        body: body || `See “${start.text}” in ${readme.path} for the author-documented entry path.`,
      });
    }
  }

  return { title, sections };
}

async function loadManifests(root) {
  const manifests = {};
  const pkg = await safeRead(join(root, "package.json"), 80_000);
  if (pkg) {
    try {
      manifests.packageJson = JSON.parse(pkg.text);
    } catch {
      manifests.packageJsonRaw = true;
    }
  }
  const cargo = await safeRead(join(root, "Cargo.toml"), 40_000);
  if (cargo) manifests.cargoToml = cargo.text.slice(0, 2000);
  const gomod = await safeRead(join(root, "go.mod"), 20_000);
  if (gomod) manifests.goMod = gomod.text.split("\n")[0];
  const pyproject = await safeRead(join(root, "pyproject.toml"), 40_000);
  if (pyproject) manifests.pyproject = true;
  const req = await safeRead(join(root, "requirements.txt"), 20_000);
  if (req) manifests.requirements = true;

  const present = [];
  for (const name of MANIFEST_FILES) {
    try {
      await stat(join(root, name));
      present.push(name);
    } catch {
      // missing
    }
  }
  manifests.present = present;
  return manifests;
}

export async function analyzeRepo(root, meta) {
  const structure = await topLevelStructure(root);
  const docs = [];
  await walkMarkdown(root, root, docs);

  const readme =
    docs.find((d) => /^readme(\.md|\.mdx|\.rst|\.txt)?$/i.test(d.name) && !d.path.includes("/")) ||
    docs.find((d) => /^readme/i.test(d.name));

  const manifests = await loadManifests(root);
  const stack = inferStack(manifests, structure);
  const parts = buildParts(structure, manifests, docs);
  let connections = buildConnections(parts, docs, stack);
  const pkgDescription =
    manifests.packageJson && typeof manifests.packageJson.description === "string"
      ? manifests.packageJson.description.trim()
      : "";
  const narrative = buildNarrative(
    readme,
    docs,
    parts,
    stack,
    meta.displayName,
    pkgDescription
  );

  const description = pkgDescription || narrative.sections[0]?.body || "";
  const overviewSummary = narrative.sections[0]?.body || pkgDescription || "";

  const code = await scanCode(root);
  code.apis = enrichApisWithLifecycle(code.apis, {
    stack,
    manifests,
    structure,
    sourceType: meta?.source,
  });
  // Keep group items in sync with enriched API objects when present
  if (Array.isArray(code.apiGroups)) {
    const byId = Object.fromEntries(code.apis.map((a) => [a.id, a]));
    code.apiGroups = code.apiGroups.map((g) => ({
      ...g,
      items: (g.items || []).map((it) => byId[it.id] || it),
    }));
  }
  const imports = await scanImports(root);

  // Merge import-graph edges into the visual map when endpoints exist as parts
  const partIds = new Set(parts.map((p) => p.id));
  const partByName = Object.fromEntries(parts.map((p) => [p.name.toLowerCase(), p]));
  for (const edge of imports.edges || []) {
    const from = partByName[String(edge.from).toLowerCase()];
    const to = partByName[String(edge.to).toLowerCase()];
    if (!from || !to) continue;
    if (!partIds.has(from.id) || !partIds.has(to.id)) continue;
    const fromId = from.id;
    const toId = to.id;
    const exists = connections.some(
      (c) => c.from === fromId && c.to === toId && (c.label === "imports" || c.label === "uses")
    );
    if (!exists) connections.push({ from: fromId, to: toId, label: "imports" });
  }
  connections = connections.slice(0, 24);

  // Server-only grounding material for Ask (stripped before client response in index.js if needed)
  const docBodies = docs.slice(0, 20).map((d) => ({
    path: d.path,
    text: d.text.slice(0, 8000),
  }));

  // Enrich narrative with API / function chapters when code is present
  if (code.stats.apiCount > 0) {
    narrative.sections.push({
      id: "apis",
      title: "HTTP APIs in this repo",
      source: null,
      body: `Found ${code.stats.apiCount} route(s) across ${code.apiGroups.length} path group(s). Open the API map below to inspect each method and what it does.`,
    });
  }
  if (code.stats.functionCount > 0) {
    const top = code.functions.slice(0, 5).map((f) => f.name).join(", ");
    narrative.sections.push({
      id: "functions",
      title: "Key functions & types",
      source: null,
      body: `Indexed ${code.stats.functionCount} function(s)/class(es) from source (scanned ${code.stats.filesScanned} files). Notable names: ${top}.`,
    });
  }
  if (imports.stats.graphEdges > 0) {
    narrative.sections.push({
      id: "imports",
      title: "Import relationships",
      source: null,
      body: `Detected ${imports.stats.graphEdges} cross-folder import edge(s) from ${imports.stats.filesWithImports} file(s) — used to connect nodes on the map.`,
    });
  }

  const understanding = buildUnderstandingPipeline({
    meta,
    code,
    imports,
    docs,
    manifests,
    stack,
  });

  return {
    repo: {
      name: meta.displayName,
      host: meta.host,
      owner: meta.owner,
      repo: meta.repo,
      title: narrative.title || meta.repo,
      description: typeof description === "string" ? description.slice(0, 280) : "",
      stack,
    },
    overview: {
      summary: overviewSummary,
      title: narrative.title || meta.displayName,
      docCount: docs.length,
      topLevelDirs: structure.filter((s) => s.kind === "dir").map((s) => s.name),
      manifests: manifests.present,
      apiCount: code.stats.apiCount,
      functionCount: code.stats.functionCount,
      filesScanned: code.stats.filesScanned,
      importEdges: imports.stats.graphEdges,
    },
    parts,
    connections,
    importEdges: imports.edges,
    understanding,
    narrative: narrative.sections,
    structure,
    documents: docs.map((d) => ({
      path: d.path,
      title: extractTitle(d.text) || d.name,
      headings: extractHeadings(d.text).slice(0, 8).map((h) => h.text),
      excerpt: extractParagraphs(d.text, 1)[0] || null,
    })),
    apis: code.apis,
    apiGroups: code.apiGroups,
    functions: code.functions,
    codeFiles: code.files,
    _docBodies: docBodies,
    _sourceExcerpts: code.sourceExcerpts || [],
  };
}
