import express from "express";
import cors from "cors";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import { normalizeGitUrl, shallowClone, cleanupClone, GitUrlError } from "./git.js";
import { analyzeRepo } from "./analyze.js";
import {
  buildChunks,
  storeSession,
  getSession,
  maybeLlmAnswer,
  sessionKeyForClone,
} from "./corpus.js";
import {
  LocalPathError,
  resolveLocalFolder,
  materializeUpload,
  cleanupLocalTemp,
} from "./local.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const isProd = process.env.NODE_ENV === "production";
const PORT = Number(process.env.PORT) || 8787;

const app = express();
app.use(cors());
app.use(express.json({ limit: "8mb" }));

const inflight = new Map();

function publicAnalysis(analysis, sessionId, sourceMeta = {}) {
  const { _docBodies, _sourceExcerpts, ...rest } = analysis;
  return {
    ...rest,
    sessionId,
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
    return publicAnalysis(analysis, sessionId, {
      source: meta.source,
      localPath,
    });
  } finally {
    if (ephemeral) await cleanupLocalTemp(dir);
  }
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, name: "Repo Lens" });
});

app.post("/api/analyze", async (req, res) => {
  const hasUrl = Boolean(String(req.body?.url || "").trim());
  const hasLocal = Boolean(String(req.body?.localPath || "").trim());
  const hasUpload = Array.isArray(req.body?.files) && req.body.files.length > 0;

  if ([hasUrl, hasLocal, hasUpload].filter(Boolean).length !== 1) {
    return res.status(400).json({
      error:
        "Provide exactly one of: a public git URL, a local folder path, or a selected folder upload.",
    });
  }

  try {
    if (hasUrl) {
      const meta = normalizeGitUrl(req.body.url);
      meta.source = "git";
      const key = meta.cloneUrl;
      if (inflight.has(key)) {
        return res.json(await inflight.get(key));
      }
      const job = (async () => {
        const dir = await shallowClone(meta.cloneUrl);
        try {
          return await runAnalysis({ dir, meta, ephemeral: true });
        } catch (err) {
          await cleanupClone(dir);
          throw err;
        }
      })();
      // shallowClone cleanup: runAnalysis ephemeral cleans clone dir — but clone uses cleanupClone via ephemeral cleanupLocalTemp which is same rm. OK.
      // Actually runAnalysis uses cleanupLocalTemp which is cleanupClone — good for temp clone dirs.
      inflight.set(key, job);
      try {
        res.json(await job);
      } finally {
        inflight.delete(key);
      }
      return;
    }

    if (hasLocal) {
      const local = await resolveLocalFolder(req.body.localPath);
      const result = await runAnalysis({
        dir: local.dir,
        meta: local.meta,
        ephemeral: false,
        localPath: local.dir,
      });
      return res.json(result);
    }

    const folderName =
      req.body.folderName ||
      String(req.body.files[0]?.path || "upload").split(/[/\\]/)[0] ||
      "upload";
    const uploaded = await materializeUpload(req.body.files, folderName);
    const result = await runAnalysis({
      dir: uploaded.dir,
      meta: uploaded.meta,
      ephemeral: true,
    });
    return res.json(result);
  } catch (err) {
    const status =
      err instanceof GitUrlError || err instanceof LocalPathError ? err.status || 400 : 502;
    res.status(status).json({
      error: err.message || "Could not analyze that repository.",
    });
  }
});

app.post("/api/ask", async (req, res) => {
  const question = String(req.body?.question || "").trim();
  const sessionId = req.body?.sessionId;
  if (!question) {
    return res.status(400).json({ error: "Ask a question about this repository." });
  }
  if (question.length > 500) {
    return res.status(400).json({ error: "Keep questions under 500 characters." });
  }

  let session = getSession(sessionId);
  if (!session && req.body?.url) {
    try {
      const meta = normalizeGitUrl(req.body.url);
      session = getSession(`repo:${sessionKeyForClone(meta.cloneUrl)}`);
    } catch {
      // ignore
    }
  }
  if (!session && req.body?.localPath) {
    try {
      const local = await resolveLocalFolder(req.body.localPath);
      session = getSession(`repo:${sessionKeyForClone(local.meta.cloneUrl)}`);
    } catch {
      // ignore
    }
  }

  if (!session) {
    return res.status(404).json({
      error: "No indexed repo session found. Map the repository again, then ask.",
    });
  }

  try {
    const result = await maybeLlmAnswer({
      analysis: session.analysis,
      chunks: session.chunks,
      question,
    });
    res.json({
      ...result,
      sessionId: session.id,
      repo: session.analysis.repo?.name,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || "Could not answer that question." });
  }
});

if (isProd) {
  const dist = join(root, "client", "dist");
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get("*", (_req, res) => {
      res.sendFile(join(dist, "index.html"));
    });
  }
}

app.listen(PORT, "127.0.0.1", () => {
  console.log(`Repo Lens API on http://127.0.0.1:${PORT}`);
});
