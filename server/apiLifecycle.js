/**
 * Infer a request lifecycle for each detected HTTP API.
 * Combines app-level hops (router → handler) with transport/edge context
 * from stack / manifests (Vite proxy, Vercel, Express, ALB-shaped AWS hints).
 */

function hasAny(list, needles) {
  const lower = (list || []).map((s) => String(s).toLowerCase());
  return needles.some((n) => lower.some((s) => s.includes(n)));
}

function detectRuntime(stack, manifests, structureNames = []) {
  const present = new Set((manifests?.present || []).map((p) => p.toLowerCase()));
  const names = new Set((structureNames || []).map((n) => String(n).toLowerCase()));
  const pkg = manifests?.packageJson || {};
  const deps = {
    ...(pkg.dependencies || {}),
    ...(pkg.devDependencies || {}),
  };
  const depNames = Object.keys(deps).map((d) => d.toLowerCase());

  const isVercel = present.has("vercel.json") || names.has("api");
  const isVite = hasAny(stack, ["vite"]) || depNames.includes("vite");
  const isExpress =
    hasAny(stack, ["express", "http server"]) || depNames.includes("express");
  const isFastify = depNames.includes("fastify") || hasAny(stack, ["fastify"]);
  const isNext = depNames.includes("next") || hasAny(stack, ["next"]);
  const isFlask = hasAny(stack, ["flask"]) || present.has("requirements.txt");
  const isFastapi = hasAny(stack, ["fastapi"]);
  const isGo = hasAny(stack, ["go"]) || present.has("go.mod");
  const awsHint =
    depNames.some((d) => d.includes("aws-sdk") || d.includes("@aws-sdk")) ||
    names.has("terraform") ||
    names.has("cdk") ||
    names.has("infra");

  let framework = "HTTP server";
  if (isExpress) framework = "Express";
  else if (isFastify) framework = "Fastify";
  else if (isNext) framework = "Next.js";
  else if (isFlask) framework = "Flask";
  else if (isFastapi) framework = "FastAPI";
  else if (isGo) framework = "Go HTTP";

  return { isVercel, isVite, isExpress, isFastify, isNext, awsHint, framework };
}

function step(id, title, layer, detail) {
  return { id, title, layer, detail };
}

/**
 * @param {object} api
 * @param {{ stack?: string[], manifests?: object, structure?: {name:string}[], sourceType?: string }} ctx
 */
export function buildApiLifecycle(api, ctx = {}) {
  const stack = ctx.stack || [];
  const structureNames = (ctx.structure || []).map((s) => s.name);
  const rt = detectRuntime(stack, ctx.manifests, structureNames);
  const method = (api.method || "GET").toUpperCase();
  const path = api.path || "/";
  const file = api.file || "handler";
  const line = api.line ? `:${api.line}` : "";
  const steps = [];

  steps.push(
    step(
      "client",
      "Client",
      "L7",
      `Caller issues ${method} ${path} (browser, curl, or another service).`
    )
  );

  steps.push(
    step(
      "dns",
      "Resolve host",
      "L3",
      ctx.sourceType === "local-path" || ctx.sourceType === "local-upload"
        ? "Local / loopback host — no public DNS hop."
        : "DNS resolves the public hostname to an edge or load-balancer address."
    )
  );

  steps.push(
    step(
      "tcp",
      "TCP connect",
      "L4",
      "Client completes TCP handshake (and TLS if HTTPS) to the listener port."
    )
  );

  if (rt.awsHint) {
    steps.push(
      step(
        "alb",
        "Load balancer (ALB-shaped)",
        "L7",
        "If fronted by AWS ALB: listener rules match host/path, pick a healthy target, open ALB→app TCP."
      )
    );
  }

  const localish =
    ctx.sourceType === "local-path" ||
    ctx.sourceType === "local-upload" ||
    ctx.sourceType === "local";

  if (localish && rt.isVite && path.startsWith("/api")) {
    steps.push(
      step(
        "proxy",
        "Dev proxy",
        "L7",
        rt.isVercel
          ? "Vite proxies /api* to the backend in local dev (production may use Vercel serverless under api/)."
          : "Vite (or similar) proxies /api* to the backend process during local development."
      )
    );
  } else if (rt.isVercel && (file.startsWith("api/") || path.startsWith("/api"))) {
    steps.push(
      step(
        "edge",
        "Vercel edge / serverless",
        "L7",
        "Platform routes the request to the matching serverless function under api/."
      )
    );
  } else if (rt.isNext) {
    steps.push(
      step(
        "next",
        "Next.js router",
        "L7",
        "Next.js matches the route to an App Router / Pages / Route Handler entry."
      )
    );
  }

  steps.push(
    step(
      "server",
      rt.framework,
      "L7",
      `${rt.framework} accepts the HTTP request and runs shared middleware (JSON, CORS, auth, …).`
    )
  );

  steps.push(
    step(
      "match",
      "Route match",
      "L7",
      `Router selects ${method} ${path} from registered routes.`
    )
  );

  steps.push(
    step(
      "handler",
      "Handler runs",
      "App",
      `Application logic in ${file}${line} builds the response (and any side effects).`
    )
  );

  steps.push(
    step(
      "response",
      "Response",
      "L7",
      "Status + body travel back along the same path (handler → server → proxy/edge → client). TCP may stay open for keep-alive."
    )
  );

  return {
    method,
    path,
    summary: `${method} ${path} · ${steps.length} hops from client to handler and back`,
    runtime: rt.framework,
    steps,
  };
}

export function enrichApisWithLifecycle(apis, ctx) {
  return (apis || []).map((api) => ({
    ...api,
    lifecycle: buildApiLifecycle(api, ctx),
  }));
}
