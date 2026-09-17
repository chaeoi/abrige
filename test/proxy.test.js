import assert from "node:assert/strict";
import test from "node:test";

import { __test, onRequest } from "../functions/[[path]].js";

test("accepts only a fixed HTTP(S) origin without extra URL parts", () => {
  assert.equal(__test.getTargetOrigin("https://api.example.com").origin, "https://api.example.com");

  for (const value of [
    "https://api.example.com/base",
    "https://api.example.com?q=1",
    "https://user:pass@api.example.com",
    "ftp://api.example.com",
    "not-a-url",
  ]) {
    assert.throws(() => __test.getTargetOrigin(value));
  }
});

test("forwards path, query, body and auth while removing client identity", async () => {
  const incoming = new Request("https://relay.example/v1/messages?stream=true", {
    method: "POST",
    headers: {
      Authorization: "Bearer test",
      "CF-Connecting-IP": "198.51.100.2",
      "Content-Type": "application/json",
      "X-Forwarded-For": "198.51.100.2",
    },
    body: '{"model":"test"}',
  });
  const target = __test.getTargetOrigin("https://api.example.com");
  const url = __test.buildUpstreamUrl(incoming, target);
  const outgoing = __test.buildUpstreamRequest(incoming, url);

  assert.equal(outgoing.url, "https://api.example.com/v1/messages?stream=true");
  assert.equal(outgoing.headers.get("authorization"), "Bearer test");
  assert.equal(outgoing.headers.get("x-real-ip"), "0.0.0.0");
  assert.equal(outgoing.headers.has("cf-connecting-ip"), false);
  assert.equal(outgoing.headers.has("x-forwarded-for"), false);
  assert.equal(await outgoing.text(), '{"model":"test"}');
});

test("handles CORS preflight without contacting the upstream", async () => {
  const response = await onRequest({
    request: new Request("https://relay.example/v1/messages", {
      method: "OPTIONS",
      headers: {
        Origin: "https://app.example",
        "Access-Control-Request-Headers": "authorization,content-type",
      },
    }),
    env: {},
  });

  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://app.example");
  assert.equal(
    response.headers.get("access-control-allow-headers"),
    "authorization,content-type",
  );
});

test("streams the upstream response and preserves status and response headers", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async (request) => {
    assert.equal(request.url, "https://api.example.com/v1/models");
    return new Response('{"ok":true}', {
      status: 201,
      headers: {
        "Content-Type": "application/json",
        "Set-Cookie": "session=test; Secure",
        Vary: "Accept-Encoding",
      },
    });
  };

  const response = await onRequest({
    request: new Request("https://relay.example/v1/models", {
      headers: { Origin: "https://app.example" },
    }),
    env: { TARGET_ORIGIN: "https://api.example.com" },
  });

  assert.equal(response.status, 201);
  assert.equal(response.headers.get("set-cookie"), "session=test; Secure");
  assert.equal(response.headers.get("vary"), "Accept-Encoding, Origin");
  assert.equal(await response.text(), '{"ok":true}');
});
