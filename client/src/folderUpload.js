const TEXT_EXT = /\.(md|mdx|txt|json|js|jsx|mjs|cjs|ts|tsx|py|go|rs|java|rb|php|yml|yaml|toml|ini|cfg|conf|css|scss|html|vue|svelte|xml|sh|bash|zsh|env|dockerfile|makefile|gitignore|npmrc|editorconfig)$/i;
const TEXT_NAMES = new Set([
  "readme",
  "license",
  "makefile",
  "dockerfile",
  "gemfile",
  "procfile",
  "cargo.toml",
  "go.mod",
  "go.sum",
]);

const SKIP_PART = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  "coverage",
  "vendor",
  "__pycache__",
  ".venv",
  "venv",
  "target",
]);

const MAX_FILES = 350;
const MAX_FILE_BYTES = 180_000;

export function isLikelyTextFile(relativePath, size) {
  if (size > MAX_FILE_BYTES) return false;
  const parts = relativePath.split(/[/\\]/);
  if (parts.some((p) => SKIP_PART.has(p))) return false;
  const base = parts[parts.length - 1] || "";
  if (TEXT_NAMES.has(base.toLowerCase())) return true;
  if (base.startsWith(".") && TEXT_EXT.test(base)) return true;
  return TEXT_EXT.test(base);
}

/** Read <input webkitdirectory> FileList into upload payload. */
export async function filesFromDirectoryInput(fileList) {
  const all = [...fileList];
  if (!all.length) return { folderName: "upload", files: [] };

  const folderName = (all[0].webkitRelativePath || all[0].name).split(/[/\\]/)[0] || "upload";
  const selected = all.filter((f) =>
    isLikelyTextFile(f.webkitRelativePath || f.name, f.size)
  );

  const files = [];
  for (const file of selected.slice(0, MAX_FILES)) {
    try {
      const content = await file.text();
      files.push({
        path: file.webkitRelativePath || file.name,
        content,
      });
    } catch {
      // skip unreadable
    }
  }
  return { folderName, files };
}
