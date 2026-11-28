import { createHash, randomUUID } from "node:crypto";

/** @type {Map<string, { id: string, cloneUrl: string, createdAt: number, chunks: object[], analysis: object }>} */
const sessions = new Map();
const TTL_MS = 60 * 60 * 1000; // 1 hour

function prune() {
  const now = Date.now();
  for (const [id, s] of sessions) {
    if (now - s.createdAt > TTL_MS) sessions.delete(id);
  }
}

export function sessionKeyForClone(cloneUrl) {
  return createHash("sha1").update(cloneUrl).digest("hex").slice(0, 16);
}

export function storeSession({ cloneUrl, analysis, chunks }) {
  prune();
  const id = randomUUID();
  const record = {
    id,
    cloneUrl,
    createdAt: Date.now(),
    chunks,
    analysis,
  };
  sessions.set(id, record);
  // Also index by repo key for reuse
  sessions.set(`repo:${sessionKeyForClone(cloneUrl)}`, record);
  return id;
}

export function getSession(sessionId) {
  prune();
  if (!sessionId) return null;
  return sessions.get(sessionId) || null;
}

/**
 * Portable ask context for serverless (Vercel) where in-memory sessions
 * do not survive across function instances. Kept size-capped for request bodies.
 */
export function buildAskBundle(analysis, chunks) {
  const portableChunks = (chunks || [])
    .filter((c) => c && c.type !== "source") // drop bulky raw source excerpts
    .map((c) => ({
      id: c.id,
      type: c.type,
      title: c.title,
      path: c.path || null,
      text: String(c.text || "").slice(0, 1200),
    }))
    .slice(0, 180);

  return {
    v: 1,
    repo: analysis.repo || {},
    overview: analysis.overview || {},
    parts: (analysis.parts || []).slice(0, 24),
    narrative: (analysis.narrative || []).slice(0, 20),
    apis: (analysis.apis || []).slice(0, 80),
    functions: (analysis.functions || []).slice(0, 100),
    documents: (analysis.documents || []).slice(0, 20),
    chunks: portableChunks,
  };
}

export function sessionFromAskBundle(askBundle) {
  if (!askBundle || typeof askBundle !== "object" || !Array.isArray(askBundle.chunks)) {
    return null;
  }
  if (!askBundle.chunks.length && !askBundle.repo) return null;
  return {
    id: "client-bundle",
    cloneUrl: askBundle.repo?.name || "client-bundle",
    createdAt: Date.now(),
    chunks: askBundle.chunks,
    analysis: {
      repo: askBundle.repo || {},
      overview: askBundle.overview || {},
      parts: askBundle.parts || [],
      narrative: askBundle.narrative || [],
      apis: askBundle.apis || [],
      functions: askBundle.functions || [],
      documents: askBundle.documents || [],
    },
  };
}

export function buildChunks(analysis) {
  const chunks = [];
  const push = (chunk) => {
    if (!chunk?.text || String(chunk.text).trim().length < 8) return;
    chunks.push({
      id: chunk.id || `c${chunks.length}`,
      type: chunk.type,
      title: chunk.title || chunk.type,
      path: chunk.path || null,
      text: String(chunk.text).slice(0, 2500),
    });
  };

  push({
    id: "overview",
    type: "overview",
    title: "Project overview",
    text: [
      analysis.repo?.title,
      analysis.repo?.name,
      analysis.overview?.summary,
      `Stack: ${(analysis.repo?.stack || []).join(", ")}`,
      `Docs: ${analysis.overview?.docCount}; APIs: ${analysis.overview?.apiCount}; Functions: ${analysis.overview?.functionCount}`,
    ]
      .filter(Boolean)
      .join("\n"),
  });

  for (const part of analysis.parts || []) {
    push({
      id: `part:${part.id}`,
      type: "structure",
      title: `Part ${part.name}`,
      path: part.name,
      text: `${part.name} (${part.kind}) — ${part.role}. Contains: ${(part.children || []).join(", ")}`,
    });
  }

  for (const section of analysis.narrative || []) {
    push({
      id: `narrative:${section.id}`,
      type: "narrative",
      title: section.title,
      path: section.source,
      text: `${section.title}\n${section.body}${section.headings?.length ? `\nHeadings: ${section.headings.join(", ")}` : ""}`,
    });
  }

  for (const doc of analysis.documents || []) {
    push({
      id: `doc:${doc.path}`,
      type: "doc",
      title: doc.title || doc.path,
      path: doc.path,
      text: `${doc.path}\n${doc.title || ""}\n${doc.excerpt || ""}\nHeadings: ${(doc.headings || []).join(", ")}`,
    });
  }

  // Full doc bodies if analyzer attached them (optional)
  for (const doc of analysis._docBodies || []) {
    push({
      id: `docbody:${doc.path}`,
      type: "doc-body",
      title: doc.path,
      path: doc.path,
      text: `${doc.path}\n${doc.text}`,
    });
  }

  for (const api of analysis.apis || []) {
    const life = api.lifecycle?.steps?.length
      ? `\nLifecycle: ${api.lifecycle.steps.map((s) => `${s.title} (${s.layer}): ${s.detail}`).join(" → ")}`
      : "";
    push({
      id: `api:${api.id}`,
      type: "api",
      title: `${api.method} ${api.path}`,
      path: api.file,
      text: `HTTP API ${api.method} ${api.path}\n${api.explain}\nDefined in ${api.file}:${api.line}${life}`,
    });
  }

  for (const fn of analysis.functions || []) {
    push({
      id: `fn:${fn.id}`,
      type: "function",
      title: fn.name,
      path: fn.file,
      text: `Function/symbol ${fn.name} (${fn.kind})\n${fn.explain}\nDefined in ${fn.file}:${fn.line}`,
    });
  }

  for (const file of analysis.codeFiles || []) {
    push({
      id: `file:${file.path}`,
      type: "code-file",
      title: file.path,
      path: file.path,
      text: `Source file ${file.path} exposes ${file.apiCount} API(s) and ${file.functionCount} function(s).`,
    });
  }

  for (const edge of analysis.importEdges || []) {
    push({
      id: `import:${edge.from}->${edge.to}`,
      type: "import",
      title: `${edge.from} imports ${edge.to}`,
      path: edge.via || null,
      text: `Import graph: ${edge.from} → ${edge.to} (label: ${edge.label || "imports"})${edge.via ? ` via ${edge.via}` : ""}`,
    });
  }

  if (analysis.understanding?.summary) {
    push({
      id: "understanding",
      type: "understanding",
      title: "How Repo Lens understood this folder",
      text: [
        analysis.understanding.summary,
        `Mode: ${analysis.understanding.mode}; LLM: ${analysis.understanding.llm}`,
        ...(analysis.understanding.tools || []).map(
          (t) => `${t.name} [${t.status}/${t.kind}]: ${t.detail}`
        ),
      ].join("\n"),
    });
  }

  // Raw source excerpts captured during analyze
  for (const src of analysis._sourceExcerpts || []) {
    push({
      id: `src:${src.path}`,
      type: "source",
      title: src.path,
      path: src.path,
      text: `${src.path}\n${src.text}`,
    });
  }

  return chunks;
}

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "to", "of", "in", "on", "for", "with", "from", "by", "as",
  "is", "are", "was", "were", "be", "been", "it", "its", "this", "that", "these", "those",
  "how", "many", "much", "can", "could", "would", "should", "will", "at", "same", "time",
  "do", "does", "did", "what", "which", "who", "when", "where", "why", "about", "into",
  "your", "you", "we", "they", "them", "their", "our", "any", "all", "also", "just",
]);

function tokenize(q) {
  return String(q || "")
    .toLowerCase()
    .replace(/[^a-z0-9_./:+\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

function isNoiseChunk(c) {
  const path = String(c.path || c.title || "").toLowerCase();
  const text = String(c.text || "").toLowerCase();
  if (/\/fonts?\//.test(path) || /\.woff2?$|\.ttf$|\.otf$/.test(path)) return true;
  if (/ofl\.txt$|license|licence|copying$/.test(path) && /font|sil open font/.test(text)) return true;
  if (/sil open font license|reserved font name/.test(text) && text.length > 200) return true;
  if (/node_modules\//.test(path) || /package-lock\.json$/.test(path)) return true;
  return false;
}

export function retrieveChunks(chunks, question, limit = 8) {
  const terms = tokenize(question);
  const q = question.toLowerCase();
  if (!terms.length) return [];

  const scored = chunks
    .filter((c) => c && !isNoiseChunk(c))
    .map((c) => {
      const hay = `${c.title}\n${c.path || ""}\n${c.text}`.toLowerCase();
      let score = 0;
      let termHits = 0;
      for (const t of terms) {
        if (hay.includes(t)) {
          termHits += 1;
          score += t.length > 4 ? 3 : 2;
        }
        if (c.path && c.path.toLowerCase().includes(t)) score += 2;
        if (c.title && c.title.toLowerCase().includes(t)) score += 2;
      }
      if (termHits === 0) return { chunk: c, score: 0 };
      if (termHits === 1 && terms.length >= 3) score = Math.max(0, score - 4);

      if (c.type === "api" && /api|route|endpoint|http|get|post|url/.test(q)) score += 2;
      if (c.type === "function" && /function|method|class|symbol|export/.test(q)) score += 2;
      if (c.type === "overview" && /overview|purpose|project|about/.test(q)) score += 2;
      if (
        (c.type === "doc" || c.type === "doc-body" || c.type === "narrative") &&
        /install|setup|readme|getting|start/.test(q)
      ) {
        score += 1;
      }
      if (/parallel|concurrent|connection|throughput|rps|load|scale|capacity/.test(q)) {
        if (/parallel|concurrent|connection|limit|pool|cluster|worker|throughput|capacity|scale/.test(hay)) {
          score += 5;
        } else {
          score -= 3;
        }
      }
      return { chunk: c, score };
    });

  const ranked = scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);

  if (!ranked.length) return [];
  const top = ranked[0].score;
  const minAccept = Math.max(4, Math.ceil(top * 0.45));
  return ranked
    .filter((s) => s.score >= minAccept)
    .slice(0, limit)
    .map((s) => s.chunk);
}

function intentHints(question) {
  const q = question.toLowerCase();
  if (/parallel|concurrent|connection|throughput|rps|load|scale|capacity/.test(q)) return "capacity";
  if (/api|route|endpoint|http/.test(q)) return "api";
  if (/function|method|class|export|symbol/.test(q)) return "function";
  if (/install|setup|getting started|run|start/.test(q)) return "install";
  if (/structure|folder|directory|layout|architecture/.test(q)) return "structure";
  if (/what is|about|purpose|does this|overview/.test(q)) return "overview";
  return "general";
}

export function answerFromChunks({ analysis, chunks, question }) {
  const hits = retrieveChunks(chunks, question, 8);
  const intent = intentHints(question);
  const repoName = analysis.repo?.name || "this repository";
  const sources = [];

  const addSource = (h) => {
    if (!h) return;
    const label = h.path || h.title;
    if (label && !sources.includes(label)) sources.push(label);
  };
  hits.forEach(addSource);

  let answer = "";

  if (!hits.length) {
    if (intent === "capacity") {
      answer =
        `I don’t see any documented connection limits, concurrency settings, or load numbers in the indexed content of ${repoName}. ` +
        `If this is a static site (for example Astro/HTML), it typically doesn’t define app-level parallel connection limits — that would live in the host (Vercel/Nginx/etc.), not in this repo.`;
    } else {
      answer =
        `I indexed ${repoName}, but nothing in the scanned docs/APIs/functions clearly matched that question. ` +
        `Try asking about the overview, install steps, a file path, an HTTP route, or a function name.`;
    }
    return { answer, sources: [], hits: [], intent, mode: "retrieval" };
  }

  if (intent === "capacity") {
    answer =
      `Here’s what I found about capacity/connections in ${repoName}:\n\n` +
      hits
        .slice(0, 5)
        .map((h, i) => `${i + 1}. ${h.title} — ${h.text.replace(/\n+/g, " ").slice(0, 240)}`)
        .join("\n");
  } else if (intent === "overview") {
    answer = [
      `${analysis.repo?.title || repoName}: ${analysis.overview?.summary || "No summary available."}`,
      analysis.repo?.stack?.length ? `Detected stack: ${analysis.repo.stack.join(", ")}.` : null,
      `Indexed ${analysis.overview?.docCount || 0} docs, ${analysis.overview?.apiCount || 0} APIs, and ${analysis.overview?.functionCount || 0} functions.`,
    ]
      .filter(Boolean)
      .join(" ");
  } else if (intent === "api") {
    const apis = hits.filter((h) => h.type === "api");
    const list = (apis.length ? apis : hits).slice(0, 6);
    answer =
      `Here are the most relevant API findings for “${question}” in ${repoName}:\n\n` +
      list.map((h, i) => `${i + 1}. ${h.title} — ${h.text.split("\n")[1] || h.text}`).join("\n");
  } else if (intent === "function") {
    const fns = hits.filter((h) => h.type === "function");
    const list = (fns.length ? fns : hits).slice(0, 6);
    answer =
      `Relevant functions/symbols for “${question}”:\n\n` +
      list.map((h, i) => `${i + 1}. ${h.title} — ${(h.text.split("\n")[1] || h.text).slice(0, 220)}`).join("\n");
  } else if (intent === "install") {
    const installHit =
      hits.find((h) => /install|getting started|quick/i.test(h.title + h.text)) ||
      (analysis.narrative || []).find((n) => /install|getting started|quick/i.test(n.title));
    if (installHit?.body) {
      answer = installHit.body;
      addSource(installHit.source);
    } else if (installHit?.text) {
      answer = installHit.text.split("\n").slice(1).join(" ").slice(0, 600);
    } else {
      answer = hits.map((h) => h.text).join("\n\n").slice(0, 900);
    }
  } else if (intent === "structure") {
    const parts = (analysis.parts || []).slice(0, 10);
    answer =
      `Top-level layout for ${repoName}:\n\n` +
      parts.map((p) => `• ${p.name} — ${p.role}`).join("\n");
  } else {
    // General: synthesize from top hits
    const bullets = hits.slice(0, 5).map((h) => {
      const line = h.text.replace(/\n+/g, " ").slice(0, 280);
      return `• (${h.type}) ${line}`;
    });
    answer = `Based on the indexed content of ${repoName}:\n\n${bullets.join("\n")}`;
  }

  return {
    answer: answer.trim(),
    sources: sources.slice(0, 8),
    hits: hits.map((h) => ({ id: h.id, type: h.type, title: h.title, path: h.path })),
    intent,
    mode: "retrieval",
  };
}

/** Optional LLM polish when OPENAI_API_KEY / ANTHROPIC_API_KEY is set. */
export async function maybeLlmAnswer({ analysis, chunks, question }) {
  const hits = retrieveChunks(chunks, question, 10);
  const context = hits
    .map((h) => `### ${h.title}${h.path ? ` (${h.path})` : ""}\n${h.text}`)
    .join("\n\n")
    .slice(0, 12000);

  const system = `You are Repo Lens. Answer ONLY using the provided repository context. Be concrete. Cite file paths. If unknown from context, say so.`;
  const user = `Repository: ${analysis.repo?.name}\nQuestion: ${question}\n\nContext:\n${context}`;

  const openaiKey = process.env.OPENAI_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;

  try {
    if (openaiKey) {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openaiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || "gpt-4o-mini",
          temperature: 0.2,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const answer = data.choices?.[0]?.message?.content?.trim();
        if (answer) {
          return {
            answer,
            sources: [...new Set(hits.map((h) => h.path || h.title).filter(Boolean))].slice(0, 8),
            hits: hits.map((h) => ({ id: h.id, type: h.type, title: h.title, path: h.path })),
            intent: intentHints(question),
            mode: "llm-openai",
          };
        }
      }
    }

    if (anthropicKey) {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": anthropicKey,
          "anthropic-version": "2023-06-01",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: process.env.ANTHROPIC_MODEL || "claude-3-5-haiku-latest",
          max_tokens: 1000,
          system,
          messages: [{ role: "user", content: user }],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const answer = data.content?.map((c) => c.text).join("\n").trim();
        if (answer) {
          return {
            answer,
            sources: [...new Set(hits.map((h) => h.path || h.title).filter(Boolean))].slice(0, 8),
            hits: hits.map((h) => ({ id: h.id, type: h.type, title: h.title, path: h.path })),
            intent: intentHints(question),
            mode: "llm-anthropic",
          };
        }
      }
    }
  } catch {
    // fall through to retrieval
  }

  return answerFromChunks({ analysis, chunks, question });
}
