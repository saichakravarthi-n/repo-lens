# Repo Lens

Map a **public git URL** or a **local project folder**. Repo Lens reads README / docs / manifests / layout, indexes HTTP APIs and functions from source, renders a guided visual map, and lets you **ask anything** about that project in a grounded Q&A panel.

Answers use the indexed session (docs, APIs, functions, source excerpts). If `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` is set in the environment, answers are LLM-polished from that context; otherwise a retrieval synthesizer answers from the same index.

### Useful workflows

- **Focus a part** on the map (or structure rail) to filter APIs, functions, and docs under that folder.
- **API lifecycle** — select a route to see client → TCP/TLS → proxy/edge → server → handler → response (with L3/L4/L7 labels).
- **Export markdown** / copy a brief of overview, APIs, functions, and walkthrough.
- **Recent** git URLs and local paths reopen from the start screen.
- **Ask starters** are generated from the APIs/functions found in this map.

## Requirements

- Node.js 20+
- `git` on your `PATH` (only needed for remote git URLs)

## Run

```bash
cd repo-lens
npm install
npm run dev
```

Then open **http://127.0.0.1:5173**

- UI (Vite): `http://127.0.0.1:5173`
- API: `http://127.0.0.1:8787`

### Sources

1. **Git URL** — public HTTPS/SSH-style remote (shallow clone).
2. **Local folder path** — absolute path on the machine running Repo Lens (server reads disk directly).
3. **Choose folder…** — browser directory picker; uploads text/source files to a temp workspace (size-capped).

## Production-style run

```bash
npm install
npm run build
npm start
```

Serves the built UI from the API on `http://127.0.0.1:8787`.

## Deploy on Vercel

This repo includes `vercel.json`:

- **Build Command:** `npm run build`
- **Output Directory:** `client/dist` (not root `dist`)
- **API:** serverless routes under `/api/*`

In the Vercel project settings, either leave Framework Preset empty / Other, or ensure Output Directory is **`client/dist`**. Do not set it to `dist`.

```bash
# from repo root
npx vercel --prod
```

On Vercel, public **git URLs** and **folder upload** work. Local absolute paths do not (serverless has no access to your laptop disk).

## Limits

- Remote git: **public repos only**; shallow clone (~45s timeout).
- Local path: readable directories on the host; sensitive system paths blocked.
- Folder upload: text/source files only, capped (~350 files / ~2.5MB text).
- Docs/code scan caps keep responses fast (APIs/functions/files truncated on huge trees).
- Ask sessions are in-memory (~1 hour).

## What it is not

Not a raw file browser and not an ungrounded chatbot — the UI is an interactive map, API/function atlas, and repo-grounded Q&A.
