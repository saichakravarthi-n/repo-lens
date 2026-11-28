import { mkdtemp, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import * as tar from "tar";

const ALLOWED_HOSTS = new Set([
  "github.com",
  "www.github.com",
  "gitlab.com",
  "www.gitlab.com",
  "bitbucket.org",
  "www.bitbucket.org",
  "codeberg.org",
  "www.codeberg.org",
  "git.sr.ht",
]);

const MAX_CLONE_SECONDS = 45;
const MAX_CLONE_BYTES = 80 * 1024 * 1024; // soft intent; enforced via sparse + depth

export class GitUrlError extends Error {
  constructor(message) {
    super(message);
    this.name = "GitUrlError";
    this.status = 400;
  }
}

export function normalizeGitUrl(raw) {
  if (!raw || typeof raw !== "string") {
    throw new GitUrlError("Paste a public git repository URL.");
  }

  let input = raw.trim();
  if (!input) {
    throw new GitUrlError("Paste a public git repository URL.");
  }

  // Accept owner/repo shorthand as GitHub
  if (/^[\w.-]+\/[\w.-]+$/.test(input)) {
    input = `https://github.com/${input}`;
  }

  // SSH → HTTPS
  const ssh = input.match(/^git@([^:]+):(.+?)(?:\.git)?$/i);
  if (ssh) {
    input = `https://${ssh[1]}/${ssh[2].replace(/\.git$/i, "")}`;
  }

  let url;
  try {
    url = new URL(input);
  } catch {
    throw new GitUrlError(
      "That does not look like a valid URL. Try something like https://github.com/sindresorhus/is-plain-obj"
    );
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new GitUrlError("Only http(s) git URLs are supported.");
  }

  const host = url.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host) && !host.endsWith(".github.com")) {
    // Allow other hosts but warn via allowing common public hosts primarily;
    // still allow generic https git hosts for public repos.
    if (!host.includes(".")) {
      throw new GitUrlError("Unrecognized git host.");
    }
  }

  // Strip tree/blob paths from GitHub/GitLab browse URLs
  let path = url.pathname.replace(/\/$/, "");
  path = path.replace(/\/(?:tree|blob|src|raw)\/[^/]+.*$/, "");
  path = path.replace(/\.git$/i, "");

  const parts = path.split("/").filter(Boolean);
  if (parts.length < 2) {
    throw new GitUrlError(
      "URL must point to a repository (for example https://github.com/owner/repo)."
    );
  }

  const owner = parts[0];
  const repo = parts[1];
  const cloneUrl = `https://${host}/${owner}/${repo}.git`;
  const displayName = `${owner}/${repo}`;

  return { cloneUrl, displayName, host, owner, repo };
}

function run(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      ...options,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
        GIT_ASKPASS: "echo",
        ...(options.env || {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new GitUrlError(`Clone timed out after ${MAX_CLONE_SECONDS}s. Try a smaller public repo.`));
    }, (options.timeoutMs || MAX_CLONE_SECONDS * 1000));

    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(Object.assign(new Error(stderr || stdout || `Command failed (${code})`), { code, stderr, stdout }));
    });
  });
}

export async function shallowClone(cloneUrl) {
  const dir = await mkdtemp(join(tmpdir(), "repo-lens-"));
  try {
    await run(
      "git",
      [
        "-c",
        "credential.helper=",
        "clone",
        "--depth",
        "1",
        "--single-branch",
        "--no-tags",
        cloneUrl,
        dir,
      ],
      { timeoutMs: MAX_CLONE_SECONDS * 1000 }
    );

    await access(dir, constants.R_OK);
    return dir;
  } catch (err) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    const msg = String(err.stderr || err.message || err);
    if (/not found|could not read|Repository not found|403|404|Authentication failed|access denied|could not resolve host|unable to access/i.test(msg)) {
      throw new GitUrlError(
        "Could not clone that repository. Check that the URL is public and correct."
      );
    }
    if (err instanceof GitUrlError) throw err;
    throw new GitUrlError(
      "Could not clone that repository. Check that the URL is public and correct."
    );
  }
}

export async function cleanupClone(dir) {
  if (!dir) return;
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}

function archiveUrlFor(meta) {
  const host = (meta.host || "").toLowerCase();
  if (host.includes("github")) {
    return `https://codeload.github.com/${meta.owner}/${meta.repo}/tar.gz/HEAD`;
  }
  if (host.includes("gitlab")) {
    const id = encodeURIComponent(`${meta.owner}/${meta.repo}`);
    return `https://${host}/api/v4/projects/${id}/repository/archive.tar.gz`;
  }
  // Generic fallback: GitHub-style codeload won't work; throw guidance
  return null;
}

/** Download a public repo archive (no git binary required). Used on Vercel. */
export async function fetchPublicArchive(meta) {
  const url = archiveUrlFor(meta);
  if (!url) {
    throw new GitUrlError(
      "On this host, only GitHub and GitLab public HTTPS URLs can be fetched without git."
    );
  }

  const dir = await mkdtemp(join(tmpdir(), "repo-lens-arc-"));
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Repo-Lens" },
      redirect: "follow",
    });
    if (!res.ok) {
      throw new GitUrlError(
        "Could not download that repository archive. Check that the URL is public and correct."
      );
    }
    if (!res.body) {
      throw new GitUrlError("Empty archive response from host.");
    }

    const nodeStream = Readable.fromWeb(res.body);
    // GitHub/GitLab archives wrap files in a single top-level folder — strip it.
    await pipeline(nodeStream, createGunzip(), tar.x({ cwd: dir, strip: 1 }));

    await access(dir, constants.R_OK);
    return dir;
  } catch (err) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    if (err instanceof GitUrlError) throw err;
    throw new GitUrlError(
      "Could not fetch that repository. Check that the URL is public and correct."
    );
  }
}

export { MAX_CLONE_BYTES };
