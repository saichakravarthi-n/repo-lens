/**
 * Declares every technique Repo Lens uses to understand a folder/repo.
 * No closed LLM required for the core pipeline.
 */
export function buildUnderstandingPipeline({ meta, code, imports, docs, manifests, stack }) {
  const onVercel = Boolean(process.env.VERCEL);
  const hasLlm = Boolean(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY);

  const tools = [
    {
      id: "ingest",
      name: onVercel || meta?.source === "git" ? "Public archive / git fetch" : "Local folder ingest",
      kind: "open-source",
      status: "used",
      detail:
        meta?.source === "local-upload"
          ? "Browser folder upload (text/source files)"
          : meta?.source === "local-path"
            ? "Direct filesystem read on the host running Repo Lens"
            : onVercel
              ? "GitHub/GitLab tar.gz archive download (no git binary required)"
              : "Shallow git clone (--depth 1), with archive fallback",
    },
    {
      id: "markdown",
      name: "Markdown / docs reader",
      kind: "deterministic",
      status: "used",
      detail: `Parsed ${docs?.length || 0} README/docs files for titles, headings, and prose`,
    },
    {
      id: "manifests",
      name: "Manifest & stack inference",
      kind: "deterministic",
      status: "used",
      detail: manifests?.present?.length
        ? `Read ${(manifests.present || []).slice(0, 8).join(", ")} → stack: ${(stack || []).join(", ") || "unknown"}`
        : "No package manifests detected at repo root",
    },
    {
      id: "structure",
      name: "Directory layout map",
      kind: "deterministic",
      status: "used",
      detail: "Top-level folders/files labeled by conventional roles (src, docs, api, …)",
    },
    {
      id: "routes",
      name: "HTTP route scanners",
      kind: "heuristic",
      status: "used",
      detail: `Pattern scanners for Express/Fastify/Flask/FastAPI/Go mux-style routes → ${code?.stats?.apiCount || 0} APIs`,
    },
    {
      id: "symbols",
      name: "Function / class scanners",
      kind: "heuristic",
      status: "used",
      detail: `Language heuristics for JS/TS/Python/Go/Rust/Java/Ruby/PHP → ${code?.stats?.functionCount || 0} symbols`,
    },
    {
      id: "imports",
      name: "Import graph",
      kind: "open-source-style",
      status: "used",
      detail: (() => {
        const edges = imports?.stats?.graphEdges || 0;
        const files = imports?.stats?.filesWithImports || 0;
        return `Cross-folder import edges from source (${edges} ${edges === 1 ? "edge" : "edges"} across ${files} ${files === 1 ? "file" : "files"})`;
      })(),
    },
    {
      id: "lifecycle",
      name: "API request lifecycle",
      kind: "deterministic",
      status: "used",
      detail: `Per-route hop map (client → TCP/TLS → edge/proxy → ${code?.stats?.apiCount || 0} handler(s) → response), including L3/L4/L7 labels`,
    },
    {
      id: "ask",
      name: hasLlm ? "Ask = retrieval + LLM polish" : "Ask = grounded retrieval",
      kind: hasLlm ? "hybrid" : "deterministic",
      status: "used",
      detail: hasLlm
        ? "Answers use indexed chunks; OpenAI/Anthropic polishes when keys are set"
        : "Keyword retrieval over docs/APIs/functions/import facts — no LLM required",
    },
    {
      id: "tree-sitter",
      name: "tree-sitter AST",
      kind: "open-source",
      status: "planned",
      detail: "Not wired yet — next OSS upgrade for exact ASTs across languages",
    },
    {
      id: "embeddings",
      name: "Local embeddings (Ollama / bge)",
      kind: "open-source",
      status: "planned",
      detail: "Not wired yet — would improve Ask relevance without closed APIs",
    },
  ];

  return {
    mode: "deterministic + heuristics (no LLM required)",
    llm: hasLlm ? "optional-keys-present" : "off",
    summary:
      "Repo Lens understands a folder by ingesting files, reading docs/manifests, scanning routes & symbols, and building an import graph — then answers from that index.",
    tools,
  };
}
