import { test } from "node:test";
import assert from "node:assert/strict";
import { RouteWiseClient, RouteWiseError, parseSseBlock, readJsonSse } from "../src/client.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function sseResponse(body: string): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

test("ask sends query and auth header", async () => {
  let capturedUrl = "";
  let capturedHeaders: Headers | Record<string, string> = {};
  let capturedBody = "";
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedHeaders = init?.headers ? Object.fromEntries(new Headers(init.headers).entries()) : {};
      capturedBody = String(init?.body ?? "");
      return jsonResponse({ response: "hi", routed_to: "cheap" });
    }) as typeof fetch,
  });
  const res = await client.ask({ query: "hello" });
  assert.equal(res["routed_to"], "cheap");
  assert.equal(capturedUrl, "https://example.com/route");
  assert.match(capturedBody, /hello/);
  assert.match(String(capturedHeaders["authorization"]), /Bearer rw_test/);
});

test("ask passes override tier, threshold and bypass cache", async () => {
  let capturedBody = "";
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = String(init?.body ?? "");
      return jsonResponse({ response: "x", routed_to: "frontier" });
    }) as typeof fetch,
  });
  await client.ask({ query: "q", overrideTier: "frontier", threshold: 2, bypassCache: true });
  const body = JSON.parse(capturedBody) as Record<string, unknown>;
  assert.equal(body["override_tier"], "frontier");
  assert.equal(body["threshold"], 2);
  assert.equal(body["bypass_cache"], true);
});

test("ask maps model names to support_mode", async () => {
  const capture = async (model?: "emma" | "lisa" | "kate", supportMode?: "generic" | "2tier" | "3tier" | undefined) => {
    let capturedBody = "";
    const client = new RouteWiseClient({
      apiKey: "rw_test",
      baseUrl: "https://example.com",
      fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        capturedBody = String(init?.body ?? "");
        return jsonResponse({ response: "x", routed_to: "frontier" });
      }) as typeof fetch,
    });
    await client.ask({ query: "q", model, supportMode });
    return JSON.parse(capturedBody);
  };

  // named models map to their backend policies
  assert.equal((await capture("lisa"))["support_mode"], "3tier");
  assert.equal((await capture("kate"))["support_mode"], "2tier");
  // emma is the default, so nothing is sent
  assert.equal((await capture("emma"))["support_mode"], undefined);
  assert.equal((await capture(undefined))["support_mode"], undefined);
  // explicit raw support mode wins over the model map
  assert.equal((await capture("lisa", "generic"))["support_mode"], undefined);
  assert.equal((await capture(undefined, "2tier"))["support_mode"], "2tier");
});

test("ask forwards byom config and user api keys", async () => {
  let capturedBody = "";
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = String(init?.body ?? "");
      return jsonResponse({ response: "x", routed_to: "mid" });
    }) as typeof fetch,
  });
  await client.ask({
    query: "q",
    byomConfig: { mid: { provider: "openai", model_id: "gpt-5" } },
    userApiKeys: { mid: "sk_userkey" },
  });
  const body = JSON.parse(capturedBody) as Record<string, unknown>;
  assert.deepEqual(body["byom_config"], { mid: { provider: "openai", model_id: "gpt-5" } });
  assert.deepEqual(body["user_api_keys"], { mid: "sk_userkey" });
});

test("maps error statuses to kinds", async () => {
  const respond = (status: number) =>
    new RouteWiseClient({
      apiKey: "rw_test",
      baseUrl: "https://example.com",
      fetchImpl: (async (_url: RequestInfo | URL) =>
        jsonResponse({ detail: "nope" }, status)) as typeof fetch,
    });

  await assert.rejects(() => respond(400).ask({ query: "q" }), (e: RouteWiseError) => e.kind === "validation");
  await assert.rejects(() => respond(401).ask({ query: "q" }), (e: RouteWiseError) => e.kind === "auth");
  await assert.rejects(() => respond(429).ask({ query: "q" }), (e: RouteWiseError) => e.kind === "rate_limit");
  await assert.rejects(() => respond(503).ask({ query: "q" }), (e: RouteWiseError) => e.kind === "all_failed");
});

test("no key means no auth header", async () => {
  let auth = "";
  const client = new RouteWiseClient({
    baseUrl: "https://example.com",
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      auth = String(init?.headers ? (init.headers as Record<string, string>)["Authorization"] ?? "" : "");
      return jsonResponse({ ok: true });
    }) as typeof fetch,
  });
  await client.ask({ query: "q" });
  assert.equal(auth, "");
});

test("parseSseBlock handles json and [DONE]", () => {
  const entries = parseSseBlock('data: {"type":"chunk","text":"a"}\ndata: [DONE]');
  assert.equal(entries.length, 2);
  assert.equal((entries[0] as { kind: "json"; value: Record<string, unknown> }).value["text"], "a");
  assert.equal((entries[1] as { kind: "done" }).kind, "done");
});

test("readJsonSse streams multi-block SSE", async () => {
  const body =
    'data: {"type":"chunk","text":"A"}\n\n' +
    'data: {"type":"chunk","text":"B"}\n' +
    'data: {"type":"meta","x":1}\n\n' +
    'data: {"type":"done","routed_to":"mid","cost_usd":0}\n\n';
  const res = sseResponse(body);
  const got: Array<Record<string, unknown>> = [];
  for await (const ev of readJsonSse(res)) {
    got.push(ev);
  }
  assert.equal(got.length, 4);
  assert.equal(got[0]["text"], "A");
  assert.equal(got[1]["text"], "B");
  assert.equal(got[2]["type"], "meta");
  assert.equal(got[3]["routed_to"], "mid");
});

test("askStream yields text then meta", async () => {
  const body =
    'data: {"type":"chunk","text":"Hello,"}\n\n' +
    'data: {"type":"chunk","text":" world"}\n\n' +
    'data: {"type":"done","routed_to":"cheap","cost_usd":0.0001,"latency_ms":50,"difficulty_score":3.25}\n\n';
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (_url: RequestInfo | URL) => sseResponse(body)) as typeof fetch,
  });
  const parts = [];
  for await (const item of client.askStream({ query: "q" })) {
    parts.push(item);
  }
  assert.equal(parts[0], "Hello,");
  assert.equal(parts[1], " world");
  const meta = parts[2] as Record<string, unknown>;
  assert.equal(meta["routed_to"], "cheap");
});

test("chat returns non-stream JSON", async () => {
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (_url: RequestInfo | URL) =>
      jsonResponse({ choices: [{ message: { content: "hi" } }] })) as typeof fetch,
  });
  const res = await client.chat({ messages: [{ role: "user", content: "q" }] });
  const choices = res["choices"] as Array<Record<string, unknown>>;
  assert.equal((choices[0]["message"] as Record<string, unknown>)["content"], "hi");
});

test("evaluate posts queries without auth", async () => {
  let capturedUrl = "";
  let capturedHeaders: Headers | Record<string, string> = {};
  let capturedBody = "";
  const client = new RouteWiseClient({
    baseUrl: "https://example.com",
    fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedHeaders = init?.headers ? Object.fromEntries(new Headers(init.headers).entries()) : {};
      capturedBody = String(init?.body ?? "");
      return jsonResponse({
        results: [{ query: "q", difficulty_score: 4.2, tier_economy: "mid" }],
        thresholds: [],
      });
    }) as typeof fetch,
  });
  const res = await client.evaluate(["q"]);
  assert.equal(capturedUrl, "https://example.com/evaluate");
  assert.deepEqual(JSON.parse(capturedBody), { queries: ["q"] });
  assert.equal(capturedHeaders["authorization"], undefined);
  assert.equal((res["results"] as Array<{ difficulty_score: number }>)[0]["difficulty_score"], 4.2);
});

test("evaluate rejects empty query list", async () => {
  const client = new RouteWiseClient({
    baseUrl: "https://example.com",
    fetchImpl: (async () => jsonResponse({})) as typeof fetch,
  });
  await assert.rejects(() => client.evaluate(["  "]), /needs at least one query/);
});

test("models fetches /route/policies", async () => {
  let capturedUrl = "";
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (url: RequestInfo | URL) => {
      capturedUrl = String(url);
      return jsonResponse({ default: "generic", available_modes: ["generic", "2tier", "3tier"], policies: [] });
    }) as typeof fetch,
  });
  const res = await client.models();
  assert.equal(capturedUrl, "https://example.com/route/policies");
  assert.deepEqual(res["available_modes"], ["generic", "2tier", "3tier"]);
});

test("health resolves true on 200 and false on failure", async () => {
  const okClient = new RouteWiseClient({
    baseUrl: "https://example.com",
    fetchImpl: (async () => jsonResponse({ ok: true })) as typeof fetch,
  });
  assert.equal(await okClient.health(), true);

  const downClient = new RouteWiseClient({
    baseUrl: "https://example.com",
    fetchImpl: (async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch,
  });
  assert.equal(await downClient.health(), false);
});

test("client-level spend tags ride along as headers", async () => {
  let headers: Record<string, string> = {};
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    team: "growth",
    feature: "onboarding-copy",
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      headers = init?.headers ? Object.fromEntries(new Headers(init.headers).entries()) : {};
      return jsonResponse({ response: "x", routed_to: "cheap" });
    }) as typeof fetch,
  });

  await client.ask({ query: "q" });
  assert.equal(headers["x-routewise-team"], "growth");
  assert.equal(headers["x-routewise-feature"], "onboarding-copy");
});

test("a per-call tag beats the client default", async () => {
  let headers: Record<string, string> = {};
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    team: "growth",
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      headers = init?.headers ? Object.fromEntries(new Headers(init.headers).entries()) : {};
      return jsonResponse({ response: "x", routed_to: "cheap" });
    }) as typeof fetch,
  });

  await client.ask({ query: "q", team: "support" });
  assert.equal(headers["x-routewise-team"], "support");
  assert.equal(headers["x-routewise-feature"], undefined);
});

test("no tags means no tag headers at all", async () => {
  let headers: Record<string, string> = {};
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      headers = init?.headers ? Object.fromEntries(new Headers(init.headers).entries()) : {};
      return jsonResponse({ choices: [] });
    }) as typeof fetch,
  });

  await client.chat({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(headers["x-routewise-team"], undefined);
  assert.equal(headers["x-routewise-feature"], undefined);
});
test("explain posts the same route body to /route/explain", async () => {
  let capturedUrl = "";
  let capturedBody = "";
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedBody = String(init?.body ?? "");
      return jsonResponse({ query: "q", difficulty_score: 4, tier: "mid" });
    }) as typeof fetch,
  });
  const res = await client.explain({ query: "q", model: "lisa", threshold: 2, overrideTier: "frontier" });
  assert.equal(capturedUrl, "https://example.com/route/explain");
  assert.deepEqual(JSON.parse(capturedBody), {
    query: "q",
    override_tier: "frontier",
    threshold: 2,
    support_mode: "3tier",
  });
  assert.equal(res["tier"], "mid");
});

test("label posts the expected tier and can clear it", async () => {
  const bodies: unknown[] = [];
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? "{}")));
      return jsonResponse({ ok: true });
    }) as typeof fetch,
  });
  await client.label(7, "frontier");
  await client.label(7, null);
  assert.deepEqual(bodies, [
    { request_log_id: 7, expected_tier: "frontier" },
    { request_log_id: 7, expected_tier: null },
  ]);
});

test("feedback carries an optional expected tier", async () => {
  let capturedBody = "";
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = String(init?.body ?? "");
      return jsonResponse({ ok: true });
    }) as typeof fetch,
  });
  await client.feedback(9, "down", "wrong tier", "mid");
  assert.deepEqual(JSON.parse(capturedBody), {
    request_log_id: 9,
    feedback: "down",
    reason: "wrong tier",
    expected_tier: "mid",
  });
});

test("logs forwards filters and clamps the limit", async () => {
  let capturedUrl = "";
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (url: RequestInfo | URL) => {
      capturedUrl = String(url);
      return jsonResponse([]);
    }) as typeof fetch,
  });
  await client.logs({
    limit: 500,
    team: "growth",
    feature: "onboarding",
    tier: "cheap",
    cacheHit: false,
    budgetCapped: true,
    query: "refund",
  });
  const url = new URL(capturedUrl);
  assert.equal(url.pathname, "/logs");
  assert.equal(url.searchParams.get("limit"), "100");
  assert.equal(url.searchParams.get("team_id"), "growth");
  assert.equal(url.searchParams.get("feature_tag"), "onboarding");
  assert.equal(url.searchParams.get("tier"), "cheap");
  assert.equal(url.searchParams.get("cache_hit"), "false");
  assert.equal(url.searchParams.get("budget_capped"), "true");
  assert.equal(url.searchParams.get("q"), "refund");
});

test("export endpoints return CSV text and clamp their window", async () => {
  const urls: string[] = [];
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (url: RequestInfo | URL) => {
      urls.push(String(url));
      return new Response("id,tier\n1,cheap\n", { status: 200 });
    }) as typeof fetch,
  });
  const logs = await client.exportLogsCsv({ limit: 9999, team: "growth" });
  assert.match(logs, /id,tier/);
  assert.equal(new URL(urls[0]).searchParams.get("limit"), "5000");
  assert.equal(new URL(urls[0]).searchParams.get("team_id"), "growth");

  const chargeback = await client.exportChargebackCsv(999);
  assert.match(chargeback, /id,tier/);
  assert.equal(new URL(urls[1]).pathname, "/export/chargeback.csv");
  assert.equal(new URL(urls[1]).searchParams.get("days"), "365");
});

test("reporting endpoints hit their paths with clamped windows", async () => {
  const urls: string[] = [];
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (url: RequestInfo | URL) => {
      urls.push(String(url));
      return jsonResponse({});
    }) as typeof fetch,
  });
  await client.savingsReport(7);
  await client.spendInsights(999);
  await client.tagAnalytics(0);
  await client.policyAnalytics();
  await client.reliability();
  const paths = urls.map((u) => new URL(u).pathname);
  assert.deepEqual(paths, [
    "/report/savings",
    "/spend-insights",
    "/analytics/tags",
    "/policy-analytics",
    "/stats/reliability",
  ]);
  assert.equal(new URL(urls[0]).searchParams.get("days"), "7");
  assert.equal(new URL(urls[1]).searchParams.get("window_hours"), "168");
  assert.equal(new URL(urls[2]).searchParams.get("days"), "1");
});

test("simulate posts a clamped estimate request", async () => {
  let capturedBody = "";
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = String(init?.body ?? "");
      return jsonResponse({ is_estimate: true });
    }) as typeof fetch,
  });
  await client.simulate({
    source: "queries",
    queries: ["  a ", "", "b"],
    policy: "3tier",
    threshold: 5,
    maxTier: "mid",
    limit: 9999,
  });
  assert.deepEqual(JSON.parse(capturedBody), {
    source: "queries",
    limit: 500,
    policy: "3tier",
    threshold: 2,
    queries: ["a", "b"],
    max_tier: "mid",
  });
});

test("provider health and timeline hit their paths", async () => {
  const urls: string[] = [];
  const client = new RouteWiseClient({
    apiKey: "rw_test",
    baseUrl: "https://example.com",
    fetchImpl: (async (url: RequestInfo | URL) => {
      urls.push(String(url));
      return jsonResponse({});
    }) as typeof fetch,
  });
  await client.providerHealth();
  await client.providerTimeline(999, 0);
  assert.equal(new URL(urls[0]).pathname, "/providers/health");
  assert.equal(new URL(urls[1]).pathname, "/providers/timeline");
  assert.equal(new URL(urls[1]).searchParams.get("limit"), "200");
  assert.equal(new URL(urls[1]).searchParams.get("hours"), "1");
});
