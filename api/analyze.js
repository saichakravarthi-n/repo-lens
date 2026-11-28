import { handleAnalyze, errorStatus } from "../server/handlers.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Use POST." });
  }

  try {
    const result = await handleAnalyze(req.body || {});
    return res.status(200).json(result);
  } catch (err) {
    return res.status(errorStatus(err)).json({
      error: err.message || "Could not analyze that repository.",
    });
  }
}
