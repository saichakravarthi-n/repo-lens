import { access, mkdir, mkdtemp, writeFile, realpath, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import { cleanupClone } from "./git.js";

export class LocalPathError extends Error {
  constructor(message) {
    super(message);
    this.name = "LocalPathError";
    this.status = 400;
  }
}

const MAX_UPLOAD_FILES = 400;
const MAX_UPLOAD_BYTES = 2_500_000;
const MAX_FILE_CHARS = 200_000;

const BLOCKED_PREFIXES = [
  "/etc",
  "/proc",
  "/sys",
  "/dev",
  "/boot",
  "/root",
  "/var/run",
  "/var/log",
];

export async function resolveLocalFolder(rawPath) {
  if (!rawPath || typeof rawPath !== "string") {
    throw new LocalPathError("Choose a local folder path.");
  }
  const trimmed = rawPath.trim().replace(/^["']|["']$/g, "");
  if (!trimmed) throw new LocalPathError("Choose a local folder path.");

  const abs = resolve(isAbsolute(trimmed) ? trimmed : resolve(process.cwd(), trimmed));
  const normalized = normalize(abs);

  for (const blocked of BLOCKED_PREFIXES) {
    if (normalized === blocked || normalized.startsWith(blocked + sep)) {
      throw new LocalPathError("That system path cannot be mapped.");
    }
  }

  let real;
  try {
    real = await realpath(normalized);
  } catch {
    throw new LocalPathError(
      `Folder not found: ${normalized}. Use an absolute path on the machine running Repo Lens.`
    );
  }

  let st;
  try {
    st = await stat(real);
  } catch {
    throw new LocalPathError(`Cannot read folder: ${real}`);
  }
  if (!st.isDirectory()) {
    throw new LocalPathError("Path must be a directory (a project folder).");
  }

  try {
    await access(real, constants.R_OK);
  } catch {
    throw new LocalPathError(`No permission to read: ${real}`);
  }

  const name = basename(real) || "local-project";
  return {
    dir: real,
    meta: {
      displayName: `local/${name}`,
      host: "local",
      owner: "local",
      repo: name,
      cloneUrl: `local://${real}`,
      source: "local-path",
    },
  };
}

function safeRelPath(rel) {
  const cleaned = String(rel || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("\0")) return null;
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.some((p) => p === ".." || p === ".")) return null;
  if (parts[0] === ".git" && parts.length > 2) {
    // allow .gitignore at root-ish but skip deep .git objects
  }
  if (parts.includes(".git") && parts.some((p) => p === "objects" || p === "hooks")) return null;
  return parts.join("/");
}

export async function materializeUpload(files, folderName = "upload") {
  if (!Array.isArray(files) || files.length === 0) {
    throw new LocalPathError("No files received from the folder picker.");
  }
  if (files.length > MAX_UPLOAD_FILES) {
    throw new LocalPathError(
      `Folder is too large to upload (${files.length} files). Cap is ${MAX_UPLOAD_FILES}, or use a local path instead.`
    );
  }

  const safeName = String(folderName || "upload")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "upload";

  const root = await mkdtemp(join(tmpdir(), "repo-lens-upload-"));
  let written = 0;
  let bytes = 0;

  try {
    for (const file of files) {
      const rel = safeRelPath(file.path || file.relativePath);
      if (!rel) continue;
      const content = String(file.content ?? "");
      if (content.length > MAX_FILE_CHARS) continue;
      bytes += Buffer.byteLength(content, "utf8");
      if (bytes > MAX_UPLOAD_BYTES) {
        throw new LocalPathError(
          "Uploaded folder exceeds the text-size budget. Try a smaller folder or a local path on this machine."
        );
      }
      const dest = join(root, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, "utf8");
      written += 1;
    }

    if (written === 0) {
      throw new LocalPathError(
        "No readable text files found in that folder (binaries and huge files are skipped)."
      );
    }

    return {
      dir: root,
      ephemeral: true,
      meta: {
        displayName: `local/${safeName}`,
        host: "local",
        owner: "local",
        repo: safeName,
        cloneUrl: `upload://${safeName}/${root}`,
        source: "local-upload",
      },
    };
  } catch (err) {
    await cleanupClone(root);
    throw err;
  }
}

export { cleanupClone as cleanupLocalTemp };
