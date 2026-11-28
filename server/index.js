import express from "express";
import cors from "cors";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import { handleHealth, handleAnalyze, handleAsk, errorStatus } from "./handlers.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const isProd = process.env.NODE_ENV === "production";
const PORT = Number(process.env.PORT) || 8787;

const app = express();
app.use(cors());
app.use(express.json({ limit: "8mb" }));

app.get("/api/health", (_req, res) => {
  res.json(handleHealth());
});

app.post("/api/analyze", async (req, res) => {
  try {
    res.json(await handleAnalyze(req.body || {}));
  } catch (err) {
    res.status(errorStatus(err)).json({
      error: err.message || "Could not analyze that repository.",
    });
  }
});

app.post("/api/ask", async (req, res) => {
  try {
    res.json(await handleAsk(req.body || {}));
  } catch (err) {
    res.status(errorStatus(err)).json({
      error: err.message || "Could not answer that question.",
    });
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

// Local / classic Node hosting only — Vercel uses /api serverless entrypoints.
if (!process.env.VERCEL) {
  app.listen(PORT, "127.0.0.1", () => {
    console.log(`Repo Lens API on http://127.0.0.1:${PORT}`);
  });
}

export default app;
