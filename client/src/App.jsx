import { useEffect, useMemo, useRef, useState } from "react";
import RepoMap from "./RepoMap.jsx";
import CodeAtlas from "./CodeAtlas.jsx";
import AskPanel from "./AskPanel.jsx";
import UnderstandingStack from "./UnderstandingStack.jsx";
import { filesFromDirectoryInput } from "./folderUpload.js";

const EXAMPLES = [
  "https://github.com/sindresorhus/is-plain-obj",
  "https://github.com/expressjs/express",
  "https://github.com/tj/commander.js",
];

const LOAD_STEPS_GIT = [
  "Checking URL",
  "Shallow-cloning public repo",
  "Reading README and docs",
  "Mapping structure and manifests",
  "Indexing APIs and functions",
];

const LOAD_STEPS_LOCAL = [
  "Checking local folder",
  "Reading README and docs",
  "Mapping structure and manifests",
  "Indexing APIs and functions",
  "Preparing ask session",
];

export default function App() {
  const [sourceMode, setSourceMode] = useState("git"); // git | local
  const [url, setUrl] = useState("");
  const [localPath, setLocalPath] = useState("");
  const [pickedLabel, setPickedLabel] = useState("");
  const [status, setStatus] = useState("idle"); // idle | loading | ready | error
  const [error, setError] = useState("");
  const [data, setData] = useState(null);
  const [loadTick, setLoadTick] = useState(0);
  const [focusPart, setFocusPart] = useState(null);
  const fileInputRef = useRef(null);

  const loadSteps = sourceMode === "git" ? LOAD_STEPS_GIT : LOAD_STEPS_LOCAL;

  useEffect(() => {
    if (status !== "loading") return undefined;
    setLoadTick(0);
    const id = setInterval(() => {
      setLoadTick((t) => (t + 1) % loadSteps.length);
    }, 900);
    return () => clearInterval(id);
  }, [status, loadSteps.length]);

  async function runAnalyze(body) {
    setStatus("loading");
    setError("");
    setData(null);
    setFocusPart(null);
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.error || "Could not analyze that repository.");
      }
      setData(payload);
      setStatus("ready");
      setFocusPart(payload.parts?.[0]?.id || null);
    } catch (err) {
      setStatus("error");
      setError(err.message || "Something went wrong.");
    }
  }

  async function analyzeGit(nextUrl) {
    const value = (nextUrl ?? url).trim();
    if (!value) {
      setStatus("error");
      setError("Paste a public git repository URL.");
      setData(null);
      return;
    }
    setSourceMode("git");
    setUrl(value);
    await runAnalyze({ url: value });
  }

  async function analyzeLocalPath(nextPath) {
    const value = (nextPath ?? localPath).trim();
    if (!value) {
      setStatus("error");
      setError("Enter a local folder path, or choose a folder.");
      setData(null);
      return;
    }
    setSourceMode("local");
    setLocalPath(value);
    setPickedLabel("");
    await runAnalyze({ localPath: value });
  }

  async function onPickFolder(e) {
    const list = e.target.files;
    if (!list?.length) return;
    setSourceMode("local");
    setStatus("loading");
    setError("");
    setData(null);
    setFocusPart(null);
    try {
      const { folderName, files } = await filesFromDirectoryInput(list);
      if (!files.length) {
        throw new Error("No readable text/source files found in that folder.");
      }
      setPickedLabel(`${folderName} (${files.length} files)`);
      setLocalPath("");
      await runAnalyze({ folderName, files });
    } catch (err) {
      setStatus("error");
      setError(err.message || "Could not read that folder.");
    } finally {
      e.target.value = "";
    }
  }

  function onSubmit(e) {
    e.preventDefault();
    if (sourceMode === "git") analyzeGit();
    else analyzeLocalPath();
  }

  function reset() {
    setStatus("idle");
    setError("");
    setData(null);
    setFocusPart(null);
    setPickedLabel("");
  }

  const chapters = useMemo(() => data?.narrative || [], [data]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            Repo <span>Lens</span>
          </div>
          <div className="brand-tag">Guided map · git URL or local folder</div>
        </div>
        <div className="topbar-meta">docs + APIs + ask · not a raw file browser</div>
      </header>

      <main className="stage">
        {status !== "ready" && (
          <section className="entry" aria-label="Start">
            <h1 className="entry-brand">
              Repo <span>Lens</span>
            </h1>
            <p className="entry-lead">
              Point Lens at a public git URL or a local project folder. It reads
              docs and source, maps APIs and functions, then lets you ask
              anything about that repo.
            </p>

            <div className="source-tabs" role="tablist" aria-label="Source type">
              <button
                type="button"
                role="tab"
                aria-selected={sourceMode === "git"}
                className={`source-tab${sourceMode === "git" ? " on" : ""}`}
                disabled={status === "loading"}
                onClick={() => setSourceMode("git")}
              >
                Git URL
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sourceMode === "local"}
                className={`source-tab${sourceMode === "local" ? " on" : ""}`}
                disabled={status === "loading"}
                onClick={() => setSourceMode("local")}
              >
                Local folder
              </button>
            </div>

            <form className="lens-form" onSubmit={onSubmit}>
              {sourceMode === "git" ? (
                <>
                  <div className="lens-row">
                    <input
                      className="lens-input"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://github.com/owner/repo"
                      aria-label="Public git repository URL"
                      autoComplete="off"
                      spellCheck="false"
                      disabled={status === "loading"}
                    />
                    <button className="btn btn-primary" type="submit" disabled={status === "loading"}>
                      {status === "loading" ? "Reading…" : "Map repo"}
                    </button>
                  </div>
                  <div className="hint-row">
                    <span className="hint-label">Try</span>
                    {EXAMPLES.map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        className="chip"
                        disabled={status === "loading"}
                        onClick={() => analyzeGit(ex)}
                      >
                        {ex.replace("https://github.com/", "")}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className="lens-row">
                    <input
                      className="lens-input"
                      value={localPath}
                      onChange={(e) => setLocalPath(e.target.value)}
                      placeholder="/absolute/path/to/project"
                      aria-label="Local folder path on this machine"
                      autoComplete="off"
                      spellCheck="false"
                      disabled={status === "loading"}
                    />
                    <button className="btn btn-primary" type="submit" disabled={status === "loading"}>
                      {status === "loading" ? "Reading…" : "Map folder"}
                    </button>
                  </div>
                  <div className="local-actions">
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={status === "loading"}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Choose folder…
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="sr-only"
                      webkitdirectory=""
                      directory=""
                      multiple
                      onChange={onPickFolder}
                    />
                    <span className="hint-label">
                      Path uses the machine running Repo Lens. “Choose folder” uploads text/source
                      files from your browser.
                    </span>
                  </div>
                  {pickedLabel && (
                    <div className="picked-label">Selected: {pickedLabel}</div>
                  )}
                </>
              )}
            </form>

            {status === "error" && (
              <div className="error-banner" role="alert">
                <strong>Could not map that repo</strong>
                {error}
              </div>
            )}

            {status === "loading" && (
              <div className="loading-panel" aria-live="polite">
                <p className="loading-title">Building a map from the project…</p>
                <div className="progress-track">
                  <div className="progress-bar" />
                </div>
                <ul className="loading-steps">
                  {loadSteps.map((step, i) => (
                    <li key={step} data-on={i <= loadTick ? "true" : "false"}>
                      {i <= loadTick ? "▸" : "·"} {step}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {status === "ready" && data && (
          <section className="result" aria-label="Repository map">
            <div className="result-head">
              <p className="result-kicker">
                {data.repo.name}
                {data.sourceType && data.sourceType !== "git" ? ` · ${data.sourceType}` : ""}
              </p>
              <h1 className="result-title">{data.overview.title}</h1>
              <p className="result-summary">{data.overview.summary}</p>
              <div className="meta-strip">
                <span>
                  <b>{data.overview.docCount}</b> docs read
                </span>
                <span>
                  <b>{data.overview.apiCount || 0}</b> APIs
                </span>
                <span>
                  <b>{data.overview.functionCount || 0}</b> functions
                </span>
                <span>
                  <b>{data.overview.filesScanned || 0}</b> files scanned
                </span>
                <span>
                  <b>{data.overview.importEdges || data.importEdges?.length || 0}</b>{" "}
                  {(data.overview.importEdges || data.importEdges?.length || 0) === 1
                    ? "import edge"
                    : "import edges"}
                </span>
                {data.localPath && (
                  <span>
                    path: <b>{data.localPath}</b>
                  </span>
                )}
                <span>
                  manifests: <b>{(data.overview.manifests || []).slice(0, 5).join(", ") || "none"}</b>
                </span>
                {data.understanding?.mode && (
                  <span>
                    understanding: <b>{data.understanding.llm === "off" ? "deterministic" : "hybrid"}</b>
                  </span>
                )}
              </div>
              {data.repo.stack?.length > 0 && (
                <div className="stack-list">
                  {data.repo.stack.map((s) => (
                    <span className="stack-pill" key={s}>
                      {s}
                    </span>
                  ))}
                </div>
              )}
              <div className="actions">
                <button className="btn btn-ghost" type="button" onClick={reset}>
                  Map another repo
                </button>
              </div>
            </div>

            {data.understanding && (
              <div className="section">
                <div className="section-head section-head-stack">
                  <h2 className="section-title">How we understand this folder</h2>
                  <p className="section-note">
                    Every scanner and method used for this map — no closed LLM required
                  </p>
                </div>
                <UnderstandingStack understanding={data.understanding} />
              </div>
            )}

            <div className="section">
              <div className="section-head">
                <h2 className="section-title">Ask this repo</h2>
                <p className="section-note">
                  Chat against the indexed docs, APIs, functions, and source
                  {data.askMode ? ` · mode: ${data.askMode}` : ""}
                </p>
              </div>
              <AskPanel
                sessionId={data.sessionId}
                askBundle={data.askBundle}
                repoName={data.repo?.name}
                url={sourceMode === "git" ? url : undefined}
                localPath={data.localPath || localPath || undefined}
              />
            </div>

            <div className="section">
              <div className="section-head">
                <h2 className="section-title">How the parts connect</h2>
                <p className="section-note">Interactive map from layout + doc mentions</p>
              </div>
              <RepoMap
                parts={data.parts || []}
                connections={data.connections || []}
                activeId={focusPart}
                onSelect={setFocusPart}
              />
            </div>

            <div className="section">
              <div className="section-head">
                <h2 className="section-title">APIs &amp; functions</h2>
                <p className="section-note">Every detected route and symbol, with a plain-language note</p>
              </div>
              <CodeAtlas
                apis={data.apis || []}
                apiGroups={data.apiGroups || []}
                functions={data.functions || []}
              />
            </div>

            <div className="section">
              <div className="section-head">
                <h2 className="section-title">Doc-driven walkthrough</h2>
                <p className="section-note">Plain-language stops grounded in README and docs</p>
              </div>
              <div className="walkthrough">
                {chapters.map((ch, i) => (
                  <article className="chapter" key={ch.id} style={{ animationDelay: `${i * 40}ms` }}>
                    <div className="chapter-index">{String(i + 1).padStart(2, "0")}</div>
                    <div className="chapter-body">
                      <h3>{ch.title}</h3>
                      <p>{ch.body}</p>
                      {ch.source && <div className="chapter-source">Source: {ch.source}</div>}
                      {ch.headings?.length > 0 && (
                        <ul className="chapter-headings">
                          {ch.headings.map((h) => (
                            <li key={h}>{h}</li>
                          ))}
                        </ul>
                      )}
                      {ch.stops?.length > 0 && (
                        <div className="stops">
                          {ch.stops.map((stop) => (
                            <button
                              type="button"
                              className={`stop${focusPart === stop.id ? " active" : ""}`}
                              key={stop.id}
                              onClick={() => setFocusPart(stop.id)}
                            >
                              <strong>{stop.title}</strong>
                              <span>{stop.detail}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </div>

            <div className="section">
              <div className="section-head">
                <h2 className="section-title">Top-level structure</h2>
                <p className="section-note">Used to place the map nodes</p>
              </div>
              <div className="structure-rail">
                {(data.structure || []).slice(0, 18).map((item) => (
                  <div className="struct-item" key={item.name}>
                    <div className="struct-name" data-kind={item.kind}>
                      {item.name}
                    </div>
                    {item.children?.length > 0 && (
                      <div className="struct-kids">
                        {item.children
                          .slice(0, 5)
                          .map((c) => c.name)
                          .join(" · ")}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="section">
              <div className="section-head">
                <h2 className="section-title">Documents in the lens</h2>
                <p className="section-note">Primary evidence for the narrative</p>
              </div>
              <div className="doc-list">
                {(data.documents || []).slice(0, 12).map((doc) => (
                  <div className="doc-row" key={doc.path}>
                    <div className="doc-path">{doc.path}</div>
                    {doc.excerpt && <p className="doc-excerpt">{doc.excerpt}</p>}
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
