const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

// These headers can expose the visitor's address when copied to the upstream.
const CLIENT_IDENTITY_HEADERS = new Set([
  "client-ip",
  "fastly-client-ip",
  "fly-client-ip",
  "forwarded",
  "forwarded-for",
  "true-client-ip",
  "x-client-ip",
  "x-cluster-client-ip",
  "x-envoy-external-address",
  "x-original-forwarded-for",
  "x-real-ip",
  "via",
]);

function removeHopByHopHeaders(headers) {
  const connection = headers.get("connection");
  if (connection) {
    for (const name of connection.split(",")) headers.delete(name.trim());
  }
  for (const name of HOP_BY_HOP_HEADERS) headers.delete(name);
}

function isClientIdentityHeader(name) {
  const lower = name.toLowerCase();
  return (
    CLIENT_IDENTITY_HEADERS.has(lower) ||
    lower.startsWith("cf-") ||
    lower.startsWith("x-forwarded-")
  );
}

function getTargetOrigin(value) {
  if (!value) throw new Error("TARGET_ORIGIN is not configured");

  let origin;
  try {
    origin = new URL(value);
  } catch {
    throw new Error("TARGET_ORIGIN must be a valid URL");
  }

  if (origin.protocol !== "https:" && origin.protocol !== "http:") {
    throw new Error("TARGET_ORIGIN must use http or https");
  }
  if (
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  ) {
    throw new Error("TARGET_ORIGIN must contain only a scheme and host");
  }

  // A fixed origin is intentional: request paths and query strings are the
  // only parts controlled by the caller.
  return origin;
}

function buildUpstreamUrl(request, targetOrigin) {
  const incoming = new URL(request.url);
  const target = new URL(targetOrigin.origin);
  target.pathname = `${target.pathname.replace(/\/$/, "")}${incoming.pathname}`;
  target.search = incoming.search;
  return target;
}

function buildUpstreamRequest(request, upstreamUrl) {
  const headers = new Headers(request.headers);
  removeHopByHopHeaders(headers);
  for (const name of [...headers.keys()]) {
    if (isClientIdentityHeader(name)) headers.delete(name);
  }

  // Let the platform set Host for the fixed upstream URL. Explicitly removing
  // it also avoids forwarding the Pages deployment hostname.
  headers.delete("host");
  headers.delete("content-length");
  // Cloudflare permits Workers to override this header. For non-Cloudflare
  // upstreams, the platform may still add the real CF-Connecting-IP itself.
  headers.set("x-real-ip", "0.0.0.0");

  return new Request(upstreamUrl, {
    method: request.method,
    headers,
    body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
    duplex: "half",
    redirect: "manual",
  });
}

function corsHeaders(request) {
  const origin = request.headers.get("Origin");
  const headers = new Headers({
    "Access-Control-Allow-Methods": "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": request.headers.get("Access-Control-Request-Headers") || "*",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  });
  if (origin) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

function errorResponse(status, message, request) {
  const headers = corsHeaders(request);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify({ error: message }), { status, headers });
}

export async function onRequest(context) {
  const { request, env } = context;
  const cors = corsHeaders(request);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  let targetOrigin;
  try {
    targetOrigin = getTargetOrigin(env.TARGET_ORIGIN);
  } catch (error) {
    return errorResponse(500, error.message, request);
  }

  let upstream;
  try {
    const upstreamUrl = buildUpstreamUrl(request, targetOrigin);
    upstream = await fetch(buildUpstreamRequest(request, upstreamUrl));
  } catch (error) {
    return errorResponse(502, "Unable to reach the configured upstream", request);
  }

  const responseHeaders = new Headers(upstream.headers);
  removeHopByHopHeaders(responseHeaders);
  for (const [name, value] of cors) {
    if (name.toLowerCase() !== "vary") responseHeaders.set(name, value);
  }
  if (request.headers.has("Origin")) {
    const vary = responseHeaders.get("Vary");
    const values = vary ? vary.split(",").map((value) => value.trim()) : [];
    if (!values.some((value) => value.toLowerCase() === "origin")) values.push("Origin");
    responseHeaders.set("Vary", values.join(", "));
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export const __test = {
  getTargetOrigin,
  buildUpstreamUrl,
  buildUpstreamRequest,
  removeHopByHopHeaders,
};
