import { readdir, readFile } from "node:fs/promises";
import { join, relative, extname, dirname, normalize } from "node:path";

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
]);

const CODE_EXTS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".py", ".go"]);
const MAX_FILES = 100;
const MAX_BYTES = 80_000;
const MAX_EDGES = 40;

async function walk(root, dir, out, depth = 0) {
  if (out.length >= MAX_FILES || depth > 5) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (out.length >= MAX_FILES) break;
    if (ent.name.startsWith(".") && ent.name !== ".github") continue;
    const full = join(dir, ent.name);
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      await walk(root, full, out, depth + 1);
    } else if (CODE_EXTS.has(extname(ent.name).toLowerCase())) {
      out.push(full);
    }
  }
}

function extractImports(text, ext) {
  const imports = [];
  if ([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx"].includes(ext)) {
    const patterns = [
      /import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
      /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
      /export\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/g,
      /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    ];
    for (const re of patterns) {
      let m;
      while ((m = re.exec(text)) !== null) imports.push(m[1]);
    }
  } else if (ext === ".py") {
    const fromRe = /^from\s+([.\w]+)\s+import\s+/gm;
    const impRe = /^import\s+([.\w]+(?:\s*,\s*[.\w]+)*)/gm;
    let m;
    while ((m = fromRe.exec(text)) !== null) imports.push(m[1]);
    while ((m = impRe.exec(text)) !== null) {
      for (const part of m[1].split(",")) imports.push(part.trim());
    }
  } else if (ext === ".go") {
    const re = /import\s+(?:\(([^)]+)\)|["']([^"']+)["'])/gs;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[2]) imports.push(m[2]);
      if (m[1]) {
        for (const line of m[1].split("\n")) {
          const q = line.match(/["']([^"']+)["']/);
          if (q) imports.push(q[1]);
        }
      }
    }
  }
  return [...new Set(imports)];
}

function topSegment(relPath) {
  const parts = relPath.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[0] || relPath;
}

function resolveRelative(fromFile, spec) {
  if (!spec.startsWith(".")) return null;
  const base = dirname(fromFile);
  let resolved = normalize(join(base, spec)).replace(/\\/g, "/");
  return resolved;
}

/**
 * Build cross-folder edges from import statements (no LLM / no native AST).
 */
export async function scanImports(root) {
  const files = [];
  await walk(root, root, files);

  const edges = [];
  const seen = new Set();
  let filesWithImports = 0;
  let importCount = 0;

  for (const full of files) {
    const rel = relative(root, full).replace(/\\/g, "/");
    const ext = extname(full).toLowerCase();
    let text;
    try {
      const buf = await readFile(full);
      text = buf.subarray(0, MAX_BYTES).toString("utf8");
    } catch {
      continue;
    }
    const specs = extractImports(text, ext);
    if (!specs.length) continue;
    filesWithImports += 1;
    importCount += specs.length;

    const fromTop = topSegment(rel);
    for (const spec of specs) {
      let toTop = null;
      if (spec.startsWith(".")) {
        const resolved = resolveRelative(rel, spec);
        if (resolved) toTop = topSegment(resolved);
      } else if ([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx"].includes(ext)) {
        // package import — skip external node_modules style
        continue;
      } else if (ext === ".py" && !spec.startsWith(".")) {
        // absolute/package — treat first module as area if it matches a top folder
        toTop = spec.split(".")[0];
      }

      if (!toTop || toTop === fromTop) continue;
      if (toTop.startsWith(".")) continue;
      const key = `${fromTop}->${toTop}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({
        from: fromTop,
        to: toTop,
        label: "imports",
        via: rel,
      });
      if (edges.length >= MAX_EDGES) break;
    }
    if (edges.length >= MAX_EDGES) break;
  }

  return {
    edges,
    stats: {
      filesScanned: files.length,
      filesWithImports,
      importStatements: importCount,
      graphEdges: edges.length,
    },
  };
}
