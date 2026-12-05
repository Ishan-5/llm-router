export type RouteTier = "cheap" | "mid" | "frontier";

export type ModelName = "emma" | "lisa" | "kate";

export type SupportMode = "generic" | "2tier" | "3tier";

// Friendly product names → backend support_mode. "emma" (generic) is the
// default; "lisa" is the 3-tier support policy; "kate" is the 2-tier policy.
export const MODEL_TO_SUPPORT_MODE: Record<ModelName, SupportMode> = {
  emma: "generic",
  lisa: "3tier",
  kate: "2tier",
};

export type JsonRecord = Record<string, unknown>;

export type RouteWiseErrorKind =
  | "validation"
  | "auth"
  | "rate_limit"
  | "all_failed"
  | "server"
  | "network";

export class RouteWiseError extends Error {
  readonly status: number;
  readonly kind: RouteWiseErrorKind;
  readonly detail: unknown;

  constructor(status: number, message: string, detail?: unknown, kind?: RouteWiseErrorKind) {
    super(message);
    this.name = "RouteWiseError";
    this.status = status;
    this.detail = detail;
    this.kind = kind ?? errorKindForStatus(status);
  }
}

export function errorKindForStatus(status: number): RouteWiseErrorKind {
  if (status === 0) {
    return "network";
  }
  if (status === 400) {
    return "validation";
  }
  if (status === 401 || status === 403) {
    return "auth";
  }
  if (status === 429) {
    return "rate_limit";
  }
  if (status === 503) {
    return "all_failed";
  }
  if (status >= 500) {
    return "server";
  }
  return "server";
}

export interface AskOptions {
  query: string;
  overrideTier?: RouteTier;
  threshold?: number;
  bypassCache?: boolean;
  userApiKeys?: Record<string, string>;
  byomConfig?: Record<string, unknown>;
  messages?: Array<{ role: string; content: string }>;
  timeoutMs?: number;
  model?: ModelName;
  supportMode?: SupportMode;
  team?: string;
  feature?: string;
}

export interface ChatOptions {
  messages: Array<{ role: string; content: string }>;
  model?: string;
  maxTokens?: number;
  temperature?: number;
  stream?: boolean;
  team?: string;
  feature?: string;
}

export interface LogFilters {
  limit?: number;
  team?: string;
  feature?: string;
  tier?: RouteTier;
  cacheHit?: boolean;
  budgetCapped?: boolean;
  query?: string;
}

export interface SimulateOptions {
  source?: "logs" | "queries";
  limit?: number;
  queries?: string[];
  policy?: SupportMode;
  threshold?: number;
  maxTier?: RouteTier;
}

export interface RouteWiseClientOptions {
  apiKey?: string | null;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  team?: string | null;
  feature?: string | null;
}

type SseEntry = { kind: "json"; value: JsonRecord } | { kind: "done" } | null;

export function parseSseBlock(block: string): SseEntry[] {
  const entries: SseEntry[] = [];
  for (const line of block.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) {
      continue;
    }
    const payload = trimmed.slice(5).trim();
    if (!payload) {
      continue;
    }
    if (payload === "[DONE]") {
      entries.push({ kind: "done" });
      continue;
    }
    try {
      entries.push({ kind: "json", value: JSON.parse(payload) as JsonRecord });
    } catch {
      entries.push(null);
    }
  }
  return entries;
}

export async function* readJsonSse(
  res: Response,
): AsyncGenerator<JsonRecord, void, unknown> {
  if (!res.body) {
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const blocks: string[] = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      if (buffer.length > 0) {
        blocks.push(buffer);
      }
      buffer = "";
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n\n")) !== -1) {
      blocks.push(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 2);
    }
    for (const block of blocks.splice(0, blocks.length)) {
      for (const entry of parseSseBlock(block)) {
        if (entry === null) {
          continue;
        }
        if (entry.kind === "done") {
          return;
        }
        yield entry.value;
      }
    }
  }

  for (const block of blocks.splice(0, blocks.length)) {
    for (const entry of parseSseBlock(block)) {
      if (entry === null) {
        continue;
      }
      if (entry.kind === "done") {
        return;
      }
      yield entry.value;
    }
  }
}

export class RouteWiseClient {
  readonly apiKey: string | null;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly team: string | null;
  readonly feature: string | null;
  private readonly _fetch: typeof fetch;

  constructor(options: RouteWiseClientOptions = {}) {
    this.apiKey = options.apiKey && options.apiKey.trim() ? options.apiKey.trim() : null;
    this.baseUrl = (options.baseUrl ?? "").trim().replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 120_000;
    this.team = options.team && options.team.trim() ? options.team.trim() : null;
    this.feature = options.feature && options.feature.trim() ? options.feature.trim() : null;
    this._fetch = options.fetchImpl ?? (globalThis.fetch ?? fetchBinding());
  }

  private headers(tags?: { team?: string; feature?: string }): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) {
      h["Authorization"] = `Bearer ${this.apiKey}`;
    }
    // Spend tags travel as headers so the JSON body stays exactly what the
    // endpoint expects. A per-call tag wins over the client-level default.
    const team = tags?.team ?? this.team;
    const feature = tags?.feature ?? this.feature;
    if (team) {
      h["X-RouteWise-Team"] = team;
    }
    if (feature) {
      h["X-RouteWise-Feature"] = feature;
    }
    return h;
  }

  private buildUrl(path: string, params?: Record<string, string | number | undefined>): string {
    const url = new URL(`${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }
    return url.toString();
  }

  private async request(
    method: string,
    path: string,
    body?: JsonRecord,
    params?: Record<string, string | number | undefined>,
    timeoutMs?: number,
    tags?: { team?: string; feature?: string },
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs ?? this.timeoutMs);
    try {
      const res = await this._fetch(this.buildUrl(path, params), {
        method,
        headers: this.headers(tags),
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      if (!res.ok) {
        await this.throwFor(res);
      }
      return res;
    } catch (err) {
      if (err instanceof RouteWiseError) {
        throw err;
      }
      if (err instanceof Error && err.name === "AbortError") {
        throw new RouteWiseError(0, `Request timed out after ${(timeoutMs ?? this.timeoutMs) / 1000}s`, undefined, "network");
      }
      throw new RouteWiseError(0, `Network error: ${(err as Error).message}`, undefined, "network");
    } finally {
      clearTimeout(timer);
    }
  }

  private async throwFor(res: Response): Promise<never> {
    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      raw = await res.text();
    }
    let message: string;
    if (raw && typeof raw === "object" && "detail" in (raw as object)) {
      const detail = (raw as { detail: unknown }).detail;
      message = typeof detail === "string" ? detail : JSON.stringify(detail);
    } else if (typeof raw === "string") {
      message = raw;
    } else {
      message = JSON.stringify(raw);
    }
    throw new RouteWiseError(res.status, `[${res.status}] ${message}`, raw);
  }

  private routeBody(options: AskOptions): JsonRecord {
    const body: JsonRecord = { query: options.query };
    if (options.overrideTier) {
      body["override_tier"] = options.overrideTier;
    }
    if (options.threshold !== undefined && options.threshold !== null) {
      body["threshold"] = options.threshold;
    }
    if (options.bypassCache) {
      body["bypass_cache"] = true;
    }
    if (options.userApiKeys && Object.keys(options.userApiKeys).length > 0) {
      body["user_api_keys"] = options.userApiKeys;
    }
    if (options.byomConfig && Object.keys(options.byomConfig).length > 0) {
      body["byom_config"] = options.byomConfig;
    }
    if (options.messages && options.messages.length > 0) {
      body["messages"] = options.messages;
    }
    const supportMode = options.supportMode ?? (options.model ? MODEL_TO_SUPPORT_MODE[options.model] : undefined);
    if (supportMode && supportMode !== "generic") {
      body["support_mode"] = supportMode;
    }
    return body;
  }

  async ask(options: AskOptions): Promise<JsonRecord> {
    const body = this.routeBody(options);
    const res = await this.request("POST", "/route", body, undefined, options.timeoutMs, options);
    return (await res.json()) as JsonRecord;
  }

  async explain(options: AskOptions): Promise<JsonRecord> {
    const body = this.routeBody(options);
    const res = await this.request("POST", "/route/explain", body, undefined, options.timeoutMs ?? 60_000, options);
    return (await res.json()) as JsonRecord;
  }

  async label(logId: number, expectedTier: RouteTier | null): Promise<JsonRecord> {
    const body: JsonRecord = { request_log_id: logId, expected_tier: expectedTier };
    const res = await this.request("POST", "/route/label", body);
    return (await res.json()) as JsonRecord;
  }

  async *askStream(
    options: AskOptions,
  ): AsyncGenerator<string | JsonRecord, void, unknown> {
    const body = this.routeBody(options);
    const res = await this.request("POST", "/route/stream", body, undefined, options.timeoutMs ?? 300_000, options);
    let meta: JsonRecord | null = null;
    for await (const event of readJsonSse(res)) {
      const type = event["type"];
      if (type === "chunk") {
        yield String(event["text"] ?? "");
      } else if (type === "done") {
        meta = event;
      } else if (type === "error") {
        throw new RouteWiseError(res.status, String(event["detail"] ?? "stream error"), event);
      }
    }
    if (meta) {
      yield meta;
    }
  }

  async chat(options: ChatOptions): Promise<JsonRecord> {
    const body: JsonRecord = {
      model: options.model ?? "auto",
      messages: options.messages,
    };
    if (options.maxTokens !== undefined) {
      body["max_tokens"] = options.maxTokens;
    }
    if (options.temperature !== undefined) {
      body["temperature"] = options.temperature;
    }
    const res = await this.request("POST", "/v1/chat/completions", body, undefined, undefined, options);
    return (await res.json()) as JsonRecord;
  }

  async *chatStream(options: ChatOptions): AsyncGenerator<JsonRecord, void, unknown> {
    const body: JsonRecord = {
      model: options.model ?? "auto",
      messages: options.messages,
      stream: true,
    };
    if (options.maxTokens !== undefined) {
      body["max_tokens"] = options.maxTokens;
    }
    if (options.temperature !== undefined) {
      body["temperature"] = options.temperature;
    }
    const res = await this.request("POST", "/v1/chat/completions", body, undefined, 300_000, options);
    for await (const event of readJsonSse(res)) {
      yield event;
    }
  }

  async stats(): Promise<JsonRecord> {
    const res = await this.request("GET", "/stats");
    return (await res.json()) as JsonRecord;
  }

  async health(): Promise<boolean> {
    try {
      const res = await this.request("GET", "/health", undefined, undefined, 10_000);
      return res.ok;
    } catch {
      return false;
    }
  }

  async evaluate(queries: string[]): Promise<JsonRecord> {
    const clean = queries.map((q) => q.trim()).filter((q) => q.length > 0);
    if (clean.length === 0) {
      throw new RouteWiseError(0, "evaluate needs at least one query");
    }
    const res = await this.request("POST", "/evaluate", { queries: clean }, undefined, 60_000);
    return (await res.json()) as JsonRecord;
  }

  private logParams(filters: LogFilters, maxLimit = 100): Record<string, string | number | undefined> {
    return {
      limit: Math.min(Math.max(1, filters.limit ?? 50), maxLimit),
      team_id: filters.team,
      feature_tag: filters.feature,
      tier: filters.tier,
      cache_hit: filters.cacheHit === undefined ? undefined : String(filters.cacheHit),
      budget_capped: filters.budgetCapped === undefined ? undefined : String(filters.budgetCapped),
      q: filters.query,
    };
  }

  async logs(filters: LogFilters = {}): Promise<Array<JsonRecord>> {
    const res = await this.request("GET", "/logs", undefined, this.logParams(filters));
    return (await res.json()) as Array<JsonRecord>;
  }

  async logDetail(logId: number): Promise<JsonRecord> {
    const res = await this.request("GET", `/logs/${logId}`);
    return (await res.json()) as JsonRecord;
  }

  async exportLogsCsv(filters: LogFilters = {}): Promise<string> {
    const params = this.logParams({ ...filters, limit: filters.limit ?? 1000 }, 5000);
    const res = await this.request("GET", "/export/logs.csv", undefined, params);
    return res.text();
  }

  async exportChargebackCsv(days = 30): Promise<string> {
    const res = await this.request("GET", "/export/chargeback.csv", undefined, {
      days: Math.min(Math.max(1, days), 365),
    });
    return res.text();
  }

  async labelingQueue(limit = 25): Promise<JsonRecord> {
    const res = await this.request("GET", "/labeling/queue", undefined, {
      limit: Math.min(Math.max(1, limit), 100),
    });
    return (await res.json()) as JsonRecord;
  }

  async analytics(): Promise<JsonRecord> {
    const res = await this.request("GET", "/analytics");
    return (await res.json()) as JsonRecord;
  }

  async savingsReport(days = 30): Promise<JsonRecord> {
    const res = await this.request("GET", "/report/savings", undefined, {
      days: Math.min(Math.max(1, days), 365),
    });
    return (await res.json()) as JsonRecord;
  }

  async spendInsights(windowHours = 24): Promise<JsonRecord> {
    const res = await this.request("GET", "/spend-insights", undefined, {
      window_hours: Math.min(Math.max(1, windowHours), 168),
    });
    return (await res.json()) as JsonRecord;
  }

  async tagAnalytics(days = 30): Promise<JsonRecord> {
    const res = await this.request("GET", "/analytics/tags", undefined, {
      days: Math.min(Math.max(1, days), 365),
    });
    return (await res.json()) as JsonRecord;
  }

  async policyAnalytics(): Promise<JsonRecord> {
    const res = await this.request("GET", "/policy-analytics");
    return (await res.json()) as JsonRecord;
  }

  async reliability(): Promise<JsonRecord> {
    const res = await this.request("GET", "/stats/reliability");
    return (await res.json()) as JsonRecord;
  }

  async simulate(options: SimulateOptions = {}): Promise<JsonRecord> {
    const body: JsonRecord = {
      source: options.source ?? "logs",
      limit: Math.min(Math.max(1, options.limit ?? 100), 500),
      policy: options.policy ?? "generic",
      threshold: Math.min(Math.max(0, options.threshold ?? 1), 2),
    };
    if (options.queries && options.queries.length > 0) {
      body["queries"] = options.queries.map((q) => q.trim()).filter((q) => q.length > 0).slice(0, 50);
    }
    if (options.maxTier) {
      body["max_tier"] = options.maxTier;
    }
    const res = await this.request("POST", "/simulate", body);
    return (await res.json()) as JsonRecord;
  }

  async compare(): Promise<JsonRecord> {
    const res = await this.request("GET", "/compare");
    return (await res.json()) as JsonRecord;
  }

  async calibrate(): Promise<JsonRecord> {
    const res = await this.request("GET", "/calibrate");
    return (await res.json()) as JsonRecord;
  }

  async providerHealth(): Promise<JsonRecord> {
    const res = await this.request("GET", "/providers/health");
    return (await res.json()) as JsonRecord;
  }

  async providerTimeline(limit = 50, hours = 24): Promise<JsonRecord> {
    const res = await this.request("GET", "/providers/timeline", undefined, {
      limit: Math.min(Math.max(1, limit), 200),
      hours: Math.min(Math.max(1, hours), 168),
    });
    return (await res.json()) as JsonRecord;
  }

  async pricing(): Promise<Array<JsonRecord>> {
    const res = await this.request("GET", "/pricing");
    return (await res.json()) as Array<JsonRecord>;
  }

  async providers(): Promise<JsonRecord> {
    const res = await this.request("GET", "/providers");
    return (await res.json()) as JsonRecord;
  }

  async models(): Promise<JsonRecord> {
    const res = await this.request("GET", "/route/policies");
    return (await res.json()) as JsonRecord;
  }

  async feedback(
    logId: number,
    feedback: "up" | "down",
    reason?: string,
    expectedTier?: RouteTier,
  ): Promise<JsonRecord> {
    const body: JsonRecord = { request_log_id: logId, feedback };
    if (reason !== undefined && reason.trim() !== "") {
      body["reason"] = reason;
    }
    if (expectedTier) {
      body["expected_tier"] = expectedTier;
    }
    const res = await this.request("POST", "/route/feedback", body);
    return (await res.json()) as JsonRecord;
  }
}

function fetchBinding(): typeof fetch {
  if (typeof globalThis.fetch !== "function") {
    throw new Error(
      "No global fetch available. Run this on Node.js >= 18 or pass fetchImpl to RouteWiseClient.",
    );
  }
  return globalThis.fetch;
}