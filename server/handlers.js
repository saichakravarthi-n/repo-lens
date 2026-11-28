import { normalizeGitUrl, shallowClone, cleanupClone, GitUrlError, fetchPublicArchive } from "./git.js";
import { analyzeRepo } from "./analyze.js";
import {
  buildChunks,
  buildAskBundle,
  storeSession,
  getSession,
  sessionFromAskBundle,
  maybeLlmAnswer,
  sessionKeyForClone,
} from "./corpus.js";
import {
  LocalPathError,
  resolveLocalFolder,
  materializeUpload,
  cleanupLocalTemp,
} from "./local.js";

const inflight = new Map();

function publicAnalysis(analysis, sessionId, askBundle, sourceMeta = {}) {
  const { _docBodies, _sourceExcerpts, ...rest } = analysis;
  return {
    ...rest,
    sessionId,
    askBundle,
    askReady: true,
    sourceType: sourceMeta.source || "git",
    localPath: sourceMeta.localPath || null,
    askMode:
      process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY
        ? "llm+retrieval"
        : "retrieval",
  };
}

async function runAnalysis({ dir, meta, ephemeral, localPath = null }) {
  try {
    const analysis = await analyzeRepo(dir, meta);
    if (localPath) {
      analysis.repo = { ...analysis.repo, localPath };
    }
    const chunks = buildChunks(analysis);
    const sessionId = storeSession({
      cloneUrl: meta.cloneUrl,
      analysis,
      chunks,
    });
    const askBundle = buildAskBundle(analysis, chunks);
    return publicAnalysis(analysis, sessionId, askBundle, {
      source: meta.source,
      localPath,
    });
  } finally {
    if (ephemeral) await cleanupLocalTemp(dir);
  }
}

async function obtainRemoteDir(meta) {
  // On Vercel (and similar), prefer HTTP archive — git binary may be missing.
  if (process.env.VERCEL || process.env.REPO_LENS_FORCE_ARCHIVE === "1") {
    return fetchPublicArchive(meta);
  }
  try {
    return await shallowClone(meta.cloneUrl);
  } catch (err) {
    // Fallback if git clone fails in restricted runtimes
    try {
      return await fetchPublicArchive(meta);
    } catch {
      throw err;
    }
  }
}

export function handleHealth() {
  return { ok: true, name: "Repo Lens" };
}

export async function handleAnalyze(body = {}) {
  const hasUrl = Boolean(String(body?.url || "").trim());
  const hasLocal = Boolean(String(body?.localPath || "").trim());
  const hasUpload = Array.isArray(body?.files) && body.files.length > 0;

  if ([hasUrl, hasLocal, hasUpload].filter(Boolean).length !== 1) {
    const err = new Error(
      "Provide exactly one of: a public git URL, a local folder path, or a selected folder upload."
    );
    err.status = 400;
    throw err;
  }

  if (hasLocal && (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME)) {
    const err = new LocalPathError(
      "Local folder paths are not available on Vercel. Use a public git URL or Choose folder… upload."
    );
    throw err;
  }

  if (hasUrl) {
    const meta = normalizeGitUrl(body.url);
    meta.source = "git";
    const key = meta.cloneUrl;
    if (inflight.has(key)) {
      return inflight.get(key);
    }
    const job = (async () => {
      const dir = await obtainRemoteDir(meta);
      try {
        return await runAnalysis({ dir, meta, ephemeral: true });
      } catch (err) {
        await cleanupClone(dir);
        throw err;
      }
    })();
    inflight.set(key, job);
    try {
      return await job;
    } finally {
      inflight.delete(key);
    }
  }

  if (hasLocal) {
    const local = await resolveLocalFolder(body.localPath);
    return runAnalysis({
      dir: local.dir,
      meta: local.meta,
      ephemeral: false,
      localPath: local.dir,
    });
  }

  const folderName =
    body.folderName || String(body.files[0]?.path || "upload").split(/[/\\]/)[0] || "upload";
  const uploaded = await materializeUpload(body.files, folderName);
  return runAnalysis({
    dir: uploaded.dir,
    meta: uploaded.meta,
    ephemeral: true,
  });
}

export async function handleAsk(body = {}) {
  const question = String(body?.question || "").trim();
  const sessionId = body?.sessionId;
  if (!question) {
    const err = new Error("Ask a question about this repository.");
    err.status = 400;
    throw err;
  }
  if (question.length > 500) {
    const err = new Error("Keep questions under 500 characters.");
    err.status = 400;
    throw err;
  }

  let session = getSession(sessionId);
  if (!session && body?.url) {
    try {
      const meta = normalizeGitUrl(body.url);
      session = getSession(`repo:${sessionKeyForClone(meta.cloneUrl)}`);
    } catch {
      // ignore
    }
  }
  if (!session && body?.localPath && !process.env.VERCEL) {
    try {
      const local = await resolveLocalFolder(body.localPath);
      session = getSession(`repo:${sessionKeyForClone(local.meta.cloneUrl)}`);
    } catch {
      // ignore
    }
  }

  // Serverless-safe: client resends askBundle from the map response
  if (!session && body?.askBundle) {
    session = sessionFromAskBundle(body.askBundle);
  }

  if (!session) {
    const err = new Error("No indexed repo session found. Map the repository again, then ask.");
    err.status = 404;
    throw err;
  }

  const result = await maybeLlmAnswer({
    analysis: session.analysis,
    chunks: session.chunks,
    question,
  });
  return {
    ...result,
    sessionId: session.id === "client-bundle" ? sessionId || "client-bundle" : session.id,
    repo: session.analysis.repo?.name,
  };
}

export function errorStatus(err) {
  if (err instanceof GitUrlError || err instanceof LocalPathError) return err.status || 400;
  if (err?.status) return err.status;
  return 502;
}
