#!/usr/bin/env node
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

import {
  clearConfig,
  configFilePath,
  loadConfig,
  maskKey,
  resolveApiKey,
  resolveBaseUrl,
  resolveFeature,
  resolveTeam,
  saveConfig,
  byomOverrides,
  setByom,
  removeByom,
  type TierName,
  type ByomTierConfig,
} from "./config.js";
import { RouteWiseClient, RouteWiseError, type AskOptions, type JsonRecord } from "./client.js";
import { flagBool, flagValue, parseArgs, validTier, validModel, validSupportMode, type ParsedArgs } from "./parse.js";
import {
  metaLine,
  money,
  num,
  printAnalytics,
  printExplain,
  printLogRow,
  printPolicies,
  printPricing,
  printProviderHealth,
  printProviders,
  printQueue,
  printReliability,
  printSavings,
  printSimulation,
  printSpendInsights,
  printStats,
  printTags,
  printTimeline,
  str,
} from "./output.js";
import { startRepl } from "./repl.js";
import { promptHidden } from "./prompt.js";
import {
  createStreamState,
  flushStream,
  formatMarkdown,
  formatStreamChunk,
  type FormatOptions,
  type StreamFormatState,
} from "./markdown.js";

const require = createRequire(import.meta.url);
const pkg = require("../../package.json") as { version: string };
const VERSION = pkg.version;

const DASHBOARD_URL = "https://llm-router-nine-eta.vercel.app/get-started";

const HELP = `routewise v${VERSION} — cost-aware LLM request router, from your terminal.

Every query is scored for difficulty, then routed to the cheapest model tier
(cheap/mid/frontier) that can handle it — with web search, semantic caching,
and cross-provider failover handled automatically.

Usage:
  routewise ask "<query>"            route one query (answer on stdout, metadata on stderr)
  routewise stream "<query>"         stream tokens as they arrive
  routewise chat                     interactive multi-turn REPL
  echo "…" | routewise ask           pipe a query via stdin
  routewise models                   list available routing models + policies
  routewise stats                    usage, cost and savings summary
  routewise logs [--limit N]         recent request log lines
  routewise log <id>                 full detail (incl. response) for one log entry
  routewise analytics                cost analytics + daily breakdown
  routewise savings [--days N]       shareable savings snapshot (default 30)
  routewise insights                 why spend moved vs the previous window
  routewise tags [--days N]          spend and routing mix by feature tag
  routewise reliability              calibration, MAE/ECE and per-tier reliability
  routewise policy-analytics         replay traffic through emma/lisa/kate
  routewise simulate "<q>"           replay queries through a policy (no LLM call)
  routewise explain "<query>"        score + chosen tier with no provider call
  routewise compare | calibrate      threshold-vs-cost recommendations (JSON)
  routewise feedback <log_id> <up|down> [reason] [--expected-tier T]  submit thumbs up/down
  routewise label <log_id> <tier|none>   record the tier a person expected
  routewise queue [--limit N]        requests worth reviewing (labels/feedback)
  routewise health                   live circuit-breaker + key-pool state
  routewise timeline [--hours N]     recent circuit transitions and failovers
  routewise export logs [--out f]    filtered request logs as CSV
  routewise export chargeback [--days N] [--out f]   spend by team/tag/key as CSV
  routewise pricing                  model price list
  routewise providers                supported providers + models
  routewise config                   show current config
  routewise config set <key>         save an API key
  routewise config set-base <url>    save a base URL
  routewise config set-team <name>   tag every request with a team
  routewise config set-feature <name>  tag every request with a feature
  routewise config unset [key|base|team|feature]  clear saved config
  routewise config path              print the config file path
  routewise login                    open the dashboard, save your API key (paste is hidden)
  routewise whoami                   show your identity + account usage snapshot
  routewise doctor                   run a full self-check (config, network, live ask)
  routewise evaluate "<q>"           difficulty score + which tier each routing mode picks (no key needed)
  routewise version                  print version
  routewise help                     show this help

Flags (on ask/stream/chat):
  --model emma|lisa|kate       difficulty policy: emma=generic (default),
                               lisa=3-tier support, kate=2-tier support
  --support-mode generic|2tier|3tier   raw policy id (overrides --model)
  --tier cheap|mid|frontier   force a tier instead of auto-routing
  --threshold <0..2>          routing sensitivity: 0=economy, 1=balanced, 2=quality
  --bypass-cache              skip the semantic cache
  --no-byom                  ignore saved bring-your-own-model settings
  --stream                    stream tokens (equivalent to "routewise stream")
  --json                      print raw JSON response
  --quiet                     suppress the metadata line on stderr
  --base-url <url>            override the API base URL for this call
  --key <key>                 use an API key for this call only
  --team <name>               spend tag: who is paying (saved via config set-team)
  --feature <name>            spend tag: which feature (saved via config set-feature)

Log and export filters:
  --limit N                   rows to return (server caps apply)
  --team <name>               filter by team tag
  --feature <name>            filter by feature tag
  --tier cheap|mid|frontier   filter by routed tier
  --cache-hit | --no-cache-hit    filter cache hits
  --budget-capped | --no-budget-capped   filter budget downgrades
  --query <text>              substring search on the query
  --out <file>                write CSV to a file instead of stdout

Bring your own model (saved once locally, auto-applied to every ask/stream).
Add one, two, or all three tiers — tiers you don't configure use the defaults:
  routewise byom set <cheap|mid|frontier> --provider <p> --model <m> [--key <k>]
  routewise byom list
  routewise byom remove <tier> | routewise byom remove --all

Config:
  Settings are read from ROUTEWISE_API_KEY / ROUTEWISE_BASE_URL env vars, then
  from ${configFilePath()}. Default base URL: https://llm-router-d2b2.onrender.com
`;

function printHelp(): void {
  process.stdout.write(HELP + "\n");
}

function requireKey(client: RouteWiseClient): RouteWiseClient {
  if (!client.apiKey) {
    throw new Error(
      "No API key set. Create one via the dashboard, then run:\n  routewise config set <key>\n(or export ROUTEWISE_API_KEY=<key>)",
    );
  }
  return client;
}

function queryFrom(positionals: string[]): string {
  const joined = positionals.join(" ").trim();
  if (joined) {
    return joined;
  }
  if (process.stdin.isTTY) {
    return "";
  }
  try {
    return readFileSync(0, "utf8").trim();
  } catch {
    return "";
  }
}

function limitFrom(flags: ParsedArgs["flags"], fallback: number): number {
  const raw = flagValue(flags, "limit");
  if (!raw) {
    return fallback;
  }
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100) : fallback;
}

function formatOptionsFor(flags: ParsedArgs["flags"]): FormatOptions {
  const disabled = flagBool(flags, "no-color") || Boolean(process.env.NO_COLOR);
  return { color: !disabled && process.stdout.isTTY === true };
}

function printJson(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, 2) + "\n");
}

async function askOptionsFrom(
  flags: ParsedArgs["flags"],
  positionals: string[],
  byom: Partial<Record<TierName, ByomTierConfig>> = {},
): Promise<AskOptions> {
  const query = queryFrom(positionals);
  if (!query) {
    throw new Error('Missing query. Usage: routewise ask "<query>" (or pipe via stdin).');
  }
  const tierRaw = flagValue(flags, "tier");
  const tier = validTier(tierRaw);
  if (tierRaw && !tier) {
    throw new Error("--tier must be cheap, mid, or frontier");
  }
  const modelRaw = flagValue(flags, "model");
  const model = validModel(modelRaw);
  if (modelRaw && !model) {
    throw new Error("--model must be emma, lisa, or kate");
  }
  const supportModeRaw = flagValue(flags, "support-mode");
  const supportMode = validSupportMode(supportModeRaw);
  if (supportModeRaw && !supportMode) {
    throw new Error("--support-mode must be generic, 2tier, or 3tier");
  }
  let threshold: number | undefined;
  const thresholdRaw = flagValue(flags, "threshold");
  if (thresholdRaw) {
    const n = Number(thresholdRaw);
    if (!Number.isFinite(n) || n < 0 || n > 2) {
      throw new Error("--threshold must be a number between 0 and 2");
    }
    threshold = n;
  }
  const options: AskOptions = {
    query,
    overrideTier: tier ?? undefined,
    threshold,
    bypassCache: flagBool(flags, "bypass-cache"),
    model: model ?? undefined,
    supportMode: supportMode ?? undefined,
  };
  if (!flagBool(flags, "no-byom")) {
    const byomConfig: Record<string, unknown> = {};
    const userApiKeys: Record<string, string> = {};
    for (const [t, cfg] of Object.entries(byom)) {
      byomConfig[t] = { provider: cfg.provider, model_id: cfg.model_id };
      if (cfg.api_key) {
        userApiKeys[t] = cfg.api_key;
      }
    }
    if (Object.keys(byomConfig).length > 0) {
      options.byomConfig = byomConfig;
    }
    if (Object.keys(userApiKeys).length > 0) {
      options.userApiKeys = userApiKeys;
    }
  }
  return options;
}

async function cmdAsk(
  client: RouteWiseClient,
  flags: ParsedArgs["flags"],
  positionals: string[],
  forceStream = false,
  byom: Partial<Record<TierName, ByomTierConfig>> = {},
): Promise<void> {
  requireKey(client);
  const options = await askOptionsFrom(flags, positionals, byom);
  const json = flagBool(flags, "json");
  const quiet = flagBool(flags, "quiet");
  const stream = forceStream || flagBool(flags, "stream");
  const fmt = formatOptionsFor(flags);

  if (!stream) {
    const res = await client.ask(options);
    if (json) {
      printJson(res);
      return;
    }
    process.stdout.write(formatMarkdown(str(res["response"]), fmt));
    if (!quiet) {
      process.stderr.write(metaLine(res) + "\n");
    }
    return;
  }

  let meta: JsonRecord | null = null;
  let wrote = false;
  const fmtState: StreamFormatState = createStreamState();
  for await (const item of client.askStream(options)) {
    if (typeof item === "string") {
      const rendered = formatStreamChunk(item, fmtState, fmt);
      if (rendered.length > 0) {
        process.stdout.write(rendered);
        wrote = true;
      }
    } else {
      meta = item;
    }
  }
  const flushed = flushStream(fmtState, fmt);
  if (flushed.length > 0) {
    process.stdout.write(flushed);
    wrote = true;
  }
  if (wrote) {
    process.stdout.write("\n");
  }
  if (!quiet && meta) {
    process.stderr.write(metaLine(meta) + "\n");
  }
}

async function cmdChat(
  client: RouteWiseClient,
  flags: ParsedArgs["flags"],
  positionals: string[],
): Promise<number> {
  requireKey(client);
  const tierRaw = flagValue(flags, "tier");
  const tier = validTier(tierRaw);
  if (tierRaw && !tier) {
    throw new Error("--tier must be cheap, mid, or frontier");
  }
  const modelRaw = flagValue(flags, "model");
  const model = validModel(modelRaw);
  if (modelRaw && !model) {
    throw new Error("--model must be emma, lisa, or kate");
  }
  const initialQuery = queryFrom(positionals);
  return startRepl({
    client,
    model: model ?? tier ?? "auto",
    json: flagBool(flags, "json"),
    color: formatOptionsFor(flags).color,
    initialQuery: initialQuery || undefined,
  });
}

function validTierName(value: string | null): TierName | null {
  return value === "cheap" || value === "mid" || value === "frontier" ? value : null;
}

function cmdByom(
  positionals: string[],
  flags: ParsedArgs["flags"],
): void {
  const file = loadConfig();
  const sub = positionals[0] ?? "list";
  const json = flagBool(flags, "json");
  const byom = byomOverrides(file);

  const current: JsonRecord = {};
  for (const [t, cfg] of Object.entries(byom)) {
    current[t] = {
      provider: String(cfg.provider),
      model_id: String(cfg.model_id),
      api_key: cfg.api_key ? maskKey(cfg.api_key) : undefined,
    };
  }

  if (sub === "list" || sub === "show") {
    if (json) {
      printJson(current);
      return;
    }
    const keys = Object.keys(current);
    if (keys.length === 0) {
      console.log("No BYOM overrides saved. Add one with:");
      console.log('  routewise byom set <cheap|mid|frontier> --provider <p> --model <m> [--key <k>]');
      return;
    }
    for (const t of keys) {
      const cfg = current[t] as JsonRecord;
      console.log(`[${t}] ${str(cfg["provider"])} / ${str(cfg["model_id"])}${cfg["api_key"] ? `  key=${str(cfg["api_key"])}` : "  (uses server keys)"}`);
    }
    console.log("\nApplied automatically to every ask/stream. Remove with:");
    console.log("  routewise byom remove <tier>   (or: routewise byom remove --all)");
    return;
  }

  if (sub === "set") {
    const tier = validTierName(positionals[1] ?? null);
    if (!tier) {
      throw new Error("Usage: routewise byom set <cheap|mid|frontier> --provider <p> --model <m> [--key <k>]");
    }
    const provider = flagValue(flags, "provider");
    const model = flagValue(flags, "model");
    if (!provider || !model) {
      throw new Error("byom set requires --provider and --model");
    }
    const key = flagValue(flags, "key") ?? undefined;
    setByom(tier, { provider, model_id: model, api_key: key });
    console.log(`Saved [${tier}] → ${provider} / ${model}${key ? " (with your key)" : " (server keys)"}.`);
    return;
  }

  if (sub === "remove" || sub === "rm") {
    if (flagBool(flags, "all") || positionals.length < 2) {
      removeByom();
      console.log("Removed all BYOM overrides.");
    } else {
      const tier = validTierName(positionals[1] ?? null);
      if (!tier) {
        throw new Error("Usage: routewise byom remove <cheap|mid|frontier> | routewise byom remove --all");
      }
      removeByom(tier);
      console.log(`Removed [${tier}] BYOM override.`);
    }
    return;
  }

  throw new Error(`Unknown byom subcommand: ${sub}. Try "routewise byom list".`);
}

function cmdConfig(
  positionals: string[],
  flags: ParsedArgs["flags"],
): void {
  const sub = positionals[0];
  const file = loadConfig();
  const json = flagBool(flags, "json");

  if (sub === "set") {
    let key = positionals[1];
    if (!key && !process.stdin.isTTY) {
      key = queryFrom([]);
    }
    if (!key) {
      throw new Error("Usage: routewise config set <key>");
    }
    saveConfig({ api_key: key.trim() });
    console.log(`Saved API key to ${configFilePath()}`);
    return;
  }

  if (sub === "set-base") {
    const url = positionals[1];
    if (!url) {
      throw new Error("Usage: routewise config set-base <url>");
    }
    saveConfig({ base_url: url.trim() });
    console.log(`Saved base URL to ${configFilePath()}`);
    return;
  }

  if (sub === "set-team") {
    const team = positionals[1];
    if (!team) {
      throw new Error("Usage: routewise config set-team <name>");
    }
    saveConfig({ team: team.trim() });
    console.log(`Saved team tag "${team.trim()}" to ${configFilePath()}`);
    return;
  }

  if (sub === "set-feature") {
    const feature = positionals[1];
    if (!feature) {
      throw new Error("Usage: routewise config set-feature <name>");
    }
    saveConfig({ feature: feature.trim() });
    console.log(`Saved feature tag "${feature.trim()}" to ${configFilePath()}`);
    return;
  }

  if (sub === "unset") {
    const target = positionals[1] ?? "all";
    if (target === "base" || target === "base-url") {
      saveConfig({ base_url: "" });
    } else if (target === "key" || target === "api") {
      saveConfig({ api_key: "" });
    } else if (target === "team") {
      saveConfig({ team: "" });
    } else if (target === "feature") {
      saveConfig({ feature: "" });
    } else {
      saveConfig({ api_key: "", base_url: "", team: "", feature: "" });
    }
    console.log("Config updated.");
    return;
  }

  if (sub === "clear") {
    clearConfig();
    console.log(`Removed ${configFilePath()}`);
    return;
  }

  if (sub === "path") {
    console.log(configFilePath());
    return;
  }

  const byom = byomOverrides(file);
  const byomSummary = (Object.keys(byom).length > 0)
    ? Object.entries(byom)
        .map(([t, c]) => `${t} → ${c.provider}/${c.model_id}`)
        .join(", ")
    : "none";

  const envKey = process.env.ROUTEWISE_API_KEY?.trim() || "";
  const savedKey = file.api_key?.trim() || "";
  const key = envKey || savedKey || "";
  const envBase =
    process.env.ROUTEWISE_BASE_URL?.trim() ||
    process.env.ROUTEWISE_API_BASE?.trim() ||
    "";
  const base = envBase || file.base_url?.trim() || resolveBaseUrl(file);
  const cfg: JsonRecord = {
    base_url: base,
    api_key: key ? maskKey(key) : "(unset)",
    api_key_source: envKey ? "environment" : savedKey ? "config file" : "not set",
    team: resolveTeam(file) ?? "(unset)",
    feature: resolveFeature(file) ?? "(unset)",
    config_file: configFilePath(),
  };
  if (json) {
    printJson(cfg);
    return;
  }
  console.log(`Base URL:    ${base}`);
  console.log(`API key:     ${key ? maskKey(key) : "(unset)"}`);
  console.log(`Key source:  ${envKey ? "environment" : savedKey ? "config file" : "not set"}`);
  console.log(`Team tag:    ${resolveTeam(file) ?? "(unset)"}`);
  console.log(`Feature tag: ${resolveFeature(file) ?? "(unset)"}`);
  console.log(`BYOM:        ${byomSummary}`);
  console.log(`Config file: ${configFilePath()}`);
  if (!key) {
    console.log("Hint: save a key with: routewise config set <key>");
  }
}

function openBrowser(url: string): void {
  try {
    if (process.platform === "win32") {
      execFile("cmd", ["/c", "start", "", url], { windowsHide: true }, () => {});
    } else if (process.platform === "darwin") {
      execFile("open", [url], () => {});
    } else {
      execFile("xdg-open", [url], () => {});
    }
  } catch {
    // browser launch is best-effort; the URL is printed regardless
  }
}

function byomSummaryLine(byomFrom: Partial<Record<TierName, ByomTierConfig>>): string {
  const entries = Object.entries(byomFrom);
  if (entries.length === 0) {
    return "none";
  }
  return entries.map(([t, c]) => `${t} → ${c.provider}/${c.model_id}`).join(", ");
}

async function cmdWhoami(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<number> {
  const file = loadConfig();
  const envKey = process.env.ROUTEWISE_API_KEY?.trim() || "";
  const savedKey = file.api_key?.trim() || "";
  const key = client.apiKey ?? "";
  const json = flagBool(flags, "json");
  const byom = byomOverrides(file);
  const base = resolveBaseUrl(file);
  const byomEntries: JsonRecord = {};
  for (const [t, c] of Object.entries(byom)) {
    byomEntries[t] = {
      provider: c.provider,
      model_id: c.model_id,
      api_key: c.api_key ? maskKey(c.api_key) : undefined,
    };
  }

  if (!key) {
    if (json) {
      printJson({ api_key: "(unset)", key_source: "not set", base_url: base, byom: byomEntries, valid: false });
      return 1;
    }
    console.log(`API key:    (unset)`);
    console.log(`Base URL:   ${base}`);
    console.log(`BYOM:       ${byomSummaryLine(byom)}`);
    console.log("");
    console.log("No API key configured. Get one and save it locally:");
    console.log("  routewise login");
    return 1;
  }

  const identity: JsonRecord = {
    api_key: maskKey(key),
    key_source: envKey ? "environment" : "config file",
    base_url: base,
    byom: byomEntries,
  };

  let stats: JsonRecord;
  try {
    stats = await client.stats();
  } catch (err) {
    if (json) {
      printJson({ ...identity, valid: false, error: (err as Error).message });
      return 1;
    }
    console.log(`API key:    ${maskKey(key)} (${envKey ? "environment" : "config file"})`);
    console.log(`Base URL:   ${base}`);
    console.log(`BYOM:       ${byomSummaryLine(byom)}`);
    console.log("");
    console.log(`Key status: NOT VALID — the server rejected it.`);
    console.log(`  ${(err as Error).message}`);
    console.log("Fix it with: routewise login  (or: routewise config set <key>)");
    return 1;
  }

  const tierCounts = (stats["tier_counts"] as Record<string, number> | null) ?? {};
  const total = num(stats["total_requests"]) ?? 0;
  const tierLines =
    total > 0
      ? Object.entries(tierCounts)
          .map(([t, c]) => `${t} ${Math.round(((c as number) / total) * 100)}%`)
          .join(" · ")
      : "—";
  const cacheRate = (num(stats["cache_hit_rate"]) ?? 0) * 100;

  if (json) {
    printJson({
      ...identity,
      valid: true,
      requests: total,
      spend_usd: num(stats["total_actual_cost"]) ?? 0,
      savings_usd: num(stats["total_savings_usd"]) ?? 0,
      cache_hit_pct: Math.round(cacheRate * 10) / 10,
      tiers: tierCounts,
      feedback_updown: stats["feedback_counts"] ?? null,
    });
    return 0;
  }

  console.log(`API key:    ${maskKey(key)} (${envKey ? "environment" : "config file"})`);
  console.log(`Base URL:   ${base}`);
  console.log(`BYOM:       ${byomSummaryLine(byom)}`);
  console.log(`Key status: valid`);
  console.log(`Requests:   ${total}`);
  console.log(
    `Spend:      ${money(num(stats["total_actual_cost"]))}  (savings ${money(num(stats["total_savings_usd"]))} · cache ${Math.round(cacheRate * 10) / 10}%)`,
  );
  console.log(`Tiers:      ${tierLines}`);
  return 0;
}

async function cmdLogin(positionals: string[], flags: ParsedArgs["flags"]): Promise<void> {
  let key = positionals[0]?.trim() ?? flagValue(flags, "key") ?? "";
  const file = loadConfig();
  if (!key && !process.stdin.isTTY) {
    key = queryFrom([]);
  }
  if (!key) {
    openBrowser(DASHBOARD_URL);
    console.log("Opening the dashboard in your browser…");
    console.log("Sign in and create an API key, then paste it here:");
    console.log(`  (or open ${DASHBOARD_URL} yourself)`);
    console.log("");
    key = await promptHidden("Paste your API key: ");
  }
  if (!key) {
    console.log("No key entered. Existing config left untouched.");
    return;
  }
  saveConfig({ api_key: key.trim() });
  console.log(`Saved API key to ${configFilePath()}`);
  if (!file.base_url) {
    console.log("Next: routewise ask \"what is the capital of france\"");
  }
}

async function cmdEvaluate(client: RouteWiseClient, flags: ParsedArgs["flags"], positionals: string[]): Promise<void> {
  let queries = positionals.map((q) => q.trim()).filter(Boolean);
  if (queries.length === 0 && !process.stdin.isTTY) {
    queries = readFileSync(0, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  }
  if (queries.length === 0) {
    throw new Error('Usage: routewise evaluate "<query>" [more queries…]');
  }
  const res = await client.evaluate(queries);
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  const results = (res["results"] as Array<JsonRecord> | null) ?? [];
  for (const r of results) {
    console.log(`Query:  ${str(r["query"])}`);
    console.log(`  difficulty score: ${str(r["difficulty_score"])}`);
    for (const mode of ["economy", "balanced", "quality"]) {
      console.log(`  ${mode.padEnd(9)}→ ${str(r[`tier_${mode}`])}`);
    }
    for (const [modelName, mode] of [["emma", "generic"], ["lisa", "3tier"], ["kate", "2tier"]] as const) {
      const tier = str(r[`mode_${mode}`]);
      console.log(`  ${modelName.padEnd(6)} ${mode.padEnd(7)}→ ${tier || "-"}`);
    }
    console.log("");
  }
  const thresholds = (res["thresholds"] as Array<JsonRecord> | null) ?? [];
  if (thresholds.length > 0) {
    console.log("Routing thresholds (difficulty score):");
    for (const t of thresholds) {
      console.log(`  ${str(t["mode"]).padEnd(9)} cheap below ${str(t["cheap_below"])} · frontier above ${str(t["frontier_above"])}`);
    }
  }
}

async function cmdDoctor(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<number> {
  const json = flagBool(flags, "json");
  const file = loadConfig();
  const key = client.apiKey ?? "";
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

  checks.push({
    name: "config",
    ok: true,
    detail: key
      ? `key ${maskKey(key)} from ${process.env.ROUTEWISE_API_KEY ? "environment" : "config file"} · ${configFilePath()}`
      : `no API key · ${configFilePath()}`,
  });

  const healthStart = Date.now();
  const healthy = await client.health();
  checks.push({
    name: "backend",
    ok: healthy,
    detail: healthy
      ? `${client.baseUrl}/health — ok (${Date.now() - healthStart}ms)`
      : `${client.baseUrl}/health unreachable`,
  });

  let providerCount = 0;
  try {
    const providers = await client.providers();
    providerCount = Object.keys(providers).length;
    checks.push({ name: "providers", ok: providerCount > 0, detail: `${providerCount} providers loaded` });
  } catch (err) {
    checks.push({ name: "providers", ok: false, detail: (err as Error).message });
  }

  if (!key) {
    checks.push({ name: "ask", ok: false, detail: "skipping — no API key" });
  } else {
    try {
      const t0 = Date.now();
      const res = await client.ask({ query: "Reply with exactly: OK" });
      checks.push({
        name: "ask",
        ok: true,
        detail: `routed to ${str(res["routed_to"])} via ${str(res["model_id"])} in ${Date.now() - t0}ms · ${money(num(res["cost_usd"]))}`,
      });
    } catch (err) {
      checks.push({ name: "ask", ok: false, detail: (err as Error).message });
    }
  }

  const okCount = checks.filter((c) => c.ok).length;
  if (json) {
    printJson({ all_ok: okCount === checks.length, checks });
    return okCount === checks.length ? 0 : 1;
  }

  console.log("RouteWise doctor");
  for (const c of checks) {
    console.log(`  [${c.ok ? "ok" : "FAIL"}] ${c.name.padEnd(9)} ${c.detail}`);
  }
  console.log(`\n${okCount}/${checks.length} checks passed.`);
  if (okCount < checks.length) {
    console.log("Fix the failing checks, then re-run: routewise doctor");
  }
  return okCount === checks.length ? 0 : 1;
}

async function cmdStats(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  requireKey(client);
  const res = await client.stats();
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printStats(res).join("\n"));
}

function positiveInt(raw: string | null, fallback: number, max: number): number {
  if (!raw) {
    return fallback;
  }
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
}

function daysFrom(flags: ParsedArgs["flags"], fallback = 30): number {
  const raw = flagValue(flags, "days");
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), 365) : fallback;
}

function hoursFrom(flags: ParsedArgs["flags"], fallback = 24): number {
  const raw = flagValue(flags, "hours");
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), 168) : fallback;
}

function logFiltersFrom(flags: ParsedArgs["flags"]): {
  team?: string;
  feature?: string;
  tier?: "cheap" | "mid" | "frontier";
  cacheHit?: boolean;
  budgetCapped?: boolean;
  query?: string;
} {
  const tierRaw = flagValue(flags, "tier");
  const tier = validTier(tierRaw);
  if (tierRaw && !tier) {
    throw new Error("--tier must be cheap, mid, or frontier");
  }
  const filters: ReturnType<typeof logFiltersFrom> = {};
  const team = flagValue(flags, "team");
  const feature = flagValue(flags, "feature");
  const query = flagValue(flags, "query");
  if (team) filters.team = team;
  if (feature) filters.feature = feature;
  if (tier) filters.tier = tier;
  if (flagBool(flags, "cache-hit")) filters.cacheHit = true;
  if (flagBool(flags, "no-cache-hit")) filters.cacheHit = false;
  if (flagBool(flags, "budget-capped")) filters.budgetCapped = true;
  if (flagBool(flags, "no-budget-capped")) filters.budgetCapped = false;
  if (query) filters.query = query;
  return filters;
}

async function cmdLogs(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  requireKey(client);
  const rows = await client.logs({ ...logFiltersFrom(flags), limit: limitFrom(flags, 50) });
  if (flagBool(flags, "json")) {
    printJson(rows);
    return;
  }
  if (rows.length === 0) {
    console.log("No requests logged yet.");
    return;
  }
  for (const row of rows) {
    console.log(printLogRow(row));
  }
}

async function cmdLog(client: RouteWiseClient, flags: ParsedArgs["flags"], positionals: string[]): Promise<void> {
  const id = Number(positionals[0]);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error("Usage: routewise log <id>");
  }
  const row = await client.logDetail(id);
  if (flagBool(flags, "json")) {
    printJson(row);
    return;
  }
  const score = num(row["difficulty_score"]);
  console.log(`id:        ${str(row["id"])}`);
  console.log(`query:     ${str(row["query"] ?? "")}`);
  console.log(`tier:      ${str(row["tier"] ?? "-")} (intended ${str(row["intended_tier"] ?? "-")})`);
  console.log(`model:     ${str(row["model_id"] ?? "-")}`);
  console.log(`score:     ${score !== null ? score.toFixed(2) : "-"}`);
  console.log(`cost:      ${money(row["cost_usd"])}`);
  console.log(`latency:   ${str(row["latency_ms"] ?? "-")}ms`);
  console.log(`cache:     ${row["cache_hit"] ? `yes (sim ${num(row["cache_similarity"]) ?? "-"})` : "no"}`);
  console.log(`tokens:    ${num(row["input_tokens"]) ?? 0} in / ${num(row["output_tokens"]) ?? 0} out`);
  console.log(`created:   ${str(row["created_at"] ?? "-")}`);
  console.log("");
  console.log(str(row["response"] ?? "(no response stored)"));
}

async function cmdAnalytics(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  requireKey(client);
  const res = await client.analytics();
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printAnalytics(res).join("\n"));
}

async function cmdPricing(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  const rows = await client.pricing();
  if (flagBool(flags, "json")) {
    printJson(rows);
    return;
  }
  console.log(printPricing(rows).join("\n"));
}

async function cmdProviders(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  const res = await client.providers();
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printProviders(res).join("\n"));
}

const MODEL_META: Array<{ name: string; mode: string; tagline: string }> = [
  { name: "emma", mode: "generic", tagline: "general-purpose routing (default)" },
  { name: "lisa", mode: "3tier", tagline: "customer support · cheap/mid/frontier" },
  { name: "kate", mode: "2tier", tagline: "customer support · cheap/frontier only" },
];

async function cmdModels(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  const res = await client.models();
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  const policies = (res["policies"] as Array<JsonRecord> | null) ?? [];
  for (const meta of MODEL_META) {
    const pol = policies.find((p) => str(p["id"]) === meta.mode);
    const cuts = pol
      ? meta.mode === "2tier"
        ? `cut at ${str(pol["cheap_ceil"])}`
        : `cuts at ${str(pol["cheap_ceil"])} and ${str(pol["frontier_floor"])}`
      : "—";
    console.log(`${meta.name.padEnd(6)} ${meta.mode.padEnd(8)} ${meta.tagline}`);
    console.log(`        tiers:  ${pol ? str(pol["tiers"]) : "cheap, mid, frontier"}`);
    console.log(`        cuts:   ${cuts}`);
    if (pol) {
      const parts: string[] = [];
      if (pol["mae_mean"] !== null && pol["mae_mean"] !== undefined) parts.push(`MAE ${str(pol["mae_mean"])}`);
      if (pol["recall_frontier"] !== null && pol["recall_frontier"] !== undefined) parts.push(`frontier recall ${str(pol["recall_frontier"])}`);
      if (pol["traffic"] !== null && pol["traffic"] !== undefined) parts.push(`traffic ${str(pol["traffic"])}`);
      if (parts.length > 0) console.log(`        evals:   ${parts.join(" · ")}`);
    }
    console.log("");
  }
  const modes = res["available_modes"] as string[] | null;
  if (modes) {
    console.log(`Policies available: ${modes.join(", ")}`);
  }
}

async function cmdFeedback(client: RouteWiseClient, flags: ParsedArgs["flags"], positionals: string[]): Promise<void> {
  requireKey(client);
  const id = Number(positionals[0]);
  const fb = positionals[1];
  if (!Number.isInteger(id) || id <= 0 || (fb !== "up" && fb !== "down")) {
    throw new Error("Usage: routewise feedback <log_id> <up|down> [reason] [--expected-tier T]");
  }
  const reason = positionals.slice(2).join(" ") || undefined;
  const expectedRaw = flagValue(flags, "expected-tier");
  const expectedTier = validTier(expectedRaw);
  if (expectedRaw && !expectedTier) {
    throw new Error("--expected-tier must be cheap, mid, or frontier");
  }
  const res = await client.feedback(id, fb, reason, expectedTier ?? undefined);
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  const label = expectedTier ? ` (expected ${expectedTier})` : "";
  console.log(`Saved ${fb} feedback for log ${id}${label}.`);
}

async function cmdLabel(client: RouteWiseClient, flags: ParsedArgs["flags"], positionals: string[]): Promise<void> {
  requireKey(client);
  const id = Number(positionals[0]);
  const raw = (positionals[1] ?? "").toLowerCase();
  if (!Number.isInteger(id) || id <= 0 || !raw) {
    throw new Error("Usage: routewise label <log_id> <cheap|mid|frontier|none>");
  }
  let expectedTier: "cheap" | "mid" | "frontier" | null = null;
  if (raw !== "none" && raw !== "clear") {
    expectedTier = validTier(raw);
    if (!expectedTier) {
      throw new Error("Tier must be cheap, mid, frontier, or none");
    }
  }
  const res = await client.label(id, expectedTier);
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(
    expectedTier
      ? `Labeled log ${id} as expected ${expectedTier}.`
      : `Cleared the expected tier for log ${id}.`,
  );
}

async function cmdQueue(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  requireKey(client);
  const res = await client.labelingQueue(limitFrom(flags, 25));
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printQueue(res).join("\n"));
}

async function cmdExplain(client: RouteWiseClient, flags: ParsedArgs["flags"], positionals: string[]): Promise<void> {
  requireKey(client);
  const options = await askOptionsFrom(flags, positionals);
  const res = await client.explain(options);
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printExplain(res).join("\n"));
}

async function cmdSavings(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  requireKey(client);
  const res = await client.savingsReport(daysFrom(flags));
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printSavings(res).join("\n"));
}

async function cmdInsights(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  requireKey(client);
  const res = await client.spendInsights(hoursFrom(flags));
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printSpendInsights(res).join("\n"));
}

async function cmdTags(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  requireKey(client);
  const res = await client.tagAnalytics(daysFrom(flags));
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printTags(res).join("\n"));
}

async function cmdReliability(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  requireKey(client);
  const res = await client.reliability();
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printReliability(res).join("\n"));
}

async function cmdPolicyAnalytics(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  requireKey(client);
  const res = await client.policyAnalytics();
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printPolicies(res).join("\n"));
}

async function cmdSimulate(client: RouteWiseClient, flags: ParsedArgs["flags"], positionals: string[]): Promise<void> {
  requireKey(client);
  let queries = positionals.map((q) => q.trim()).filter(Boolean);
  if (queries.length === 0 && !process.stdin.isTTY) {
    queries = readFileSync(0, "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }
  const sourceRaw = flagValue(flags, "source");
  if (sourceRaw && sourceRaw !== "logs" && sourceRaw !== "queries") {
    throw new Error("--source must be logs or queries");
  }
  const source =
    sourceRaw === "logs" ? "logs" : sourceRaw === "queries" ? "queries" : queries.length > 0 ? "queries" : "logs";
  const policyRaw = flagValue(flags, "policy");
  const policy = validSupportMode(policyRaw);
  if (policyRaw && !policy) {
    throw new Error("--policy must be generic, 2tier, or 3tier");
  }
  const maxTierRaw = flagValue(flags, "max-tier");
  const maxTier = validTier(maxTierRaw);
  if (maxTierRaw && !maxTier) {
    throw new Error("--max-tier must be cheap, mid, or frontier");
  }
  const thresholdRaw = flagValue(flags, "threshold");
  let threshold = 1;
  if (thresholdRaw) {
    threshold = Number(thresholdRaw);
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 2) {
      throw new Error("--threshold must be a number between 0 and 2");
    }
  }
  if (source === "queries" && queries.length === 0) {
    throw new Error('Usage: routewise simulate "<query>" [more queries…] (or --source logs)');
  }
  const res = await client.simulate({
    source,
    limit: limitFrom(flags, 100),
    queries: source === "queries" ? queries : undefined,
    policy: policy ?? "generic",
    threshold,
    maxTier: maxTier ?? undefined,
  });
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printSimulation(res).join("\n"));
}

async function cmdHealth(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  requireKey(client);
  const res = await client.providerHealth();
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printProviderHealth(res).join("\n"));
}

async function cmdTimeline(client: RouteWiseClient, flags: ParsedArgs["flags"]): Promise<void> {
  requireKey(client);
  const res = await client.providerTimeline(limitFrom(flags, 50), hoursFrom(flags));
  if (flagBool(flags, "json")) {
    printJson(res);
    return;
  }
  console.log(printTimeline(res).join("\n"));
}

async function cmdExport(client: RouteWiseClient, flags: ParsedArgs["flags"], positionals: string[]): Promise<void> {
  requireKey(client);
  const what = positionals[0];
  let body: string;
  if (what === "logs") {
    const limit = positiveInt(flagValue(flags, "limit"), 1000, 5000);
    body = await client.exportLogsCsv({ ...logFiltersFrom(flags), limit });
  } else if (what === "chargeback") {
    body = await client.exportChargebackCsv(daysFrom(flags));
  } else {
    throw new Error("Usage: routewise export <logs|chargeback> [--out file]");
  }
  const out = flagValue(flags, "out")?.trim();
  if (out) {
    writeFileSync(out, body, "utf8");
    console.log(`Wrote ${body.length} bytes to ${out}`);
    return;
  }
  process.stdout.write(body.endsWith("\n") ? body : `${body}\n`);
}

export async function run(argv: string[]): Promise<number> {
  let parsed: ParsedArgs;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`routewise: ${(err as Error).message}\n`);
    return 1;
  }

  const { command, positionals, flags } = parsed;

  if (flagBool(flags, "version") || command === "version") {
    console.log(VERSION);
    return 0;
  }
  if (flagBool(flags, "help") || command === "help") {
    printHelp();
    return 0;
  }

  const file = loadConfig();
  const apiKey = flagValue(flags, "key") ?? resolveApiKey(file);
  const baseUrl = flagValue(flags, "base-url") ?? resolveBaseUrl(file);
  const team = flagValue(flags, "team") ?? resolveTeam(file);
  const feature = flagValue(flags, "feature") ?? resolveFeature(file);
  const byom = byomOverrides(file);
  const client = new RouteWiseClient({ apiKey, baseUrl, team, feature });

  try {
    switch (command) {
      case "ask":
        await cmdAsk(client, flags, positionals, false, byom);
        break;
      case "stream":
        await cmdAsk(client, flags, positionals, true, byom);
        break;
      case "chat":
        return await cmdChat(client, flags, positionals);
      case "config":
        cmdConfig(positionals, flags);
        break;
      case "byom":
        cmdByom(positionals, flags);
        break;
      case "stats":
        await cmdStats(client, flags);
        break;
      case "logs":
        await cmdLogs(client, flags);
        break;
      case "log":
        await cmdLog(client, flags, positionals);
        break;
      case "analytics":
        await cmdAnalytics(client, flags);
        break;
      case "savings":
        await cmdSavings(client, flags);
        break;
      case "insights":
        await cmdInsights(client, flags);
        break;
      case "tags":
        await cmdTags(client, flags);
        break;
      case "reliability":
        await cmdReliability(client, flags);
        break;
      case "policy-analytics":
      case "policies":
        await cmdPolicyAnalytics(client, flags);
        break;
      case "simulate":
        await cmdSimulate(client, flags, positionals);
        break;
      case "explain":
        await cmdExplain(client, flags, positionals);
        break;
      case "health":
        await cmdHealth(client, flags);
        break;
      case "timeline":
        await cmdTimeline(client, flags);
        break;
      case "export":
        await cmdExport(client, flags, positionals);
        break;
      case "pricing":
        await cmdPricing(client, flags);
        break;
      case "providers":
        await cmdProviders(client, flags);
        break;
      case "models":
        await cmdModels(client, flags);
        break;
      case "compare":
      case "calibrate":
        requireKey(client);
        printJson(await (command === "compare" ? client.compare() : client.calibrate()));
        break;
      case "feedback":
        await cmdFeedback(client, flags, positionals);
        break;
      case "label":
        await cmdLabel(client, flags, positionals);
        break;
      case "queue":
        await cmdQueue(client, flags);
        break;
      case "whoami":
        return await cmdWhoami(client, flags);
      case "login":
        await cmdLogin(positionals, flags);
        break;
      case "doctor":
        return await cmdDoctor(client, flags);
      case "evaluate":
        await cmdEvaluate(client, flags, positionals);
        break;
      default:
        throw new Error(`Unknown command: ${command}. Run "routewise help".`);
    }
  } catch (err) {
    process.stderr.write(`routewise: ${(err as Error).message}\n`);
    if (err instanceof RouteWiseError) {
      process.stderr.write(`(HTTP ${err.status})\n`);
    }
    return 1;
  }

  return 0;
}

const exitCode = await run(process.argv.slice(2));
process.exitCode = exitCode;