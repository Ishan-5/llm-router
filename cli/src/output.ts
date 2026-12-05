import type { JsonRecord } from "./client.js";

export function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function str(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  return String(value);
}

export function money(value: unknown): string {
  const n = num(value);
  if (n === null) {
    return "-";
  }
  return `$${n.toFixed(5)}`;
}

export function metaTags(res: JsonRecord): string[] {
  const tags: string[] = [];
  if (res["cache_hit"]) {
    tags.push("cache");
  }
  if (res["routed_to"] === "web") {
    tags.push("web");
  }
  const intended = str(res["intended_tier"]);
  const routed = str(res["routed_to"]);
  if (res["fallback_used"]) {
    tags.push(`fallback:${intended || "-"}->${routed || "-"}`);
  }
  if (res["cross_provider_fallback"]) {
    tags.push("cross-provider");
  }
  const budget = res["budget"] as JsonRecord | undefined;
  const budgetScope = str(budget?.["scope"]);
  if (res["budget_capped"]) {
    tags.push(budgetScope ? `budget-capped:${budgetScope}` : "budget-capped");
  } else if (str(budget?.["state"]) === "warning") {
    tags.push(budgetScope ? `budget-warning:${budgetScope}` : "budget-warning");
  }
  if (res["override_used"]) {
    tags.push("override");
  }
  return tags;
}

export function metaLine(res: JsonRecord): string {
  const score = num(res["difficulty_score"]);
  const scorePart = score !== null ? ` score=${score.toFixed(2)}` : "";
  const latency = num(res["latency_ms"]);
  const latencyPart = latency !== null ? ` · ${latency}ms` : "";
  const tags = metaTags(res);
  const tagPart = tags.length > 0 ? ` ${tags.join(", ")}` : "";
  const policy = str(res["support_mode"]);
  const policyPart = policy && policy !== "generic" ? ` · ${policy}` : "";
  return `[${str(res["routed_to"]) || "-"}${scorePart} ${money(res["cost_usd"])}${latencyPart}${policyPart}${tagPart}]`;
}

export function printStats(res: JsonRecord): string[] {
  const tierCounts = (res["tier_counts"] as Record<string, number> | undefined) ?? {};
  const tierSplit = Object.entries(tierCounts)
    .map(([k, v]) => `${k} ${v}`)
    .join(" · ");
  const cacheRate = num(res["cache_hit_rate"]);
  const lines: string[] = [];
  lines.push(`Requests            ${num(res["total_requests"]) ?? 0}`);
  lines.push(`Total cost          ${money(res["total_actual_cost"])}`);
  lines.push(`Hypothetical cost   ${money(res["total_hypothetical_cost"])}`);
  lines.push(`Routing savings     ${money(res["routing_savings_usd"])}`);
  lines.push(`Cache savings       ${money(res["cache_savings_usd"])}`);
  lines.push(`Total savings       ${money(res["total_savings_usd"])}`);
  lines.push(`Cache hit rate      ${cacheRate !== null ? `${(cacheRate * 100).toFixed(1)}%` : "-"}`);
  lines.push(`Fallbacks           ${num(res["fallback_count"]) ?? 0}`);
  const feedback = (res["feedback_counts"] as Record<string, number> | undefined) ?? {};
  lines.push(`Feedback            ${num(feedback["up"]) ?? 0} up · ${num(feedback["down"]) ?? 0} down`);
  if (tierSplit) {
    lines.push(`Tier split          ${tierSplit}`);
  }
  const avgLatency = (res["avg_latency_by_tier"] as Record<string, number> | undefined) ?? {};
  const latParts = Object.entries(avgLatency)
    .map(([k, v]) => `${k} ${num(v)?.toFixed(0) ?? "?"}ms`)
    .join(" · ");
  if (latParts) {
    lines.push(`Latency by tier     ${latParts}`);
  }
  return lines;
}

export function printLogRow(row: JsonRecord): string {
  const id = String(row["id"] ?? "?").padEnd(5);
  const tier = str(row["tier"] ?? "").padEnd(8).slice(0, 8);
  const model = str(row["model_id"] ?? "-").padEnd(26).slice(0, 26);
  const cost = money(row["cost_usd"]).padEnd(11);
  const latency = str(row["latency_ms"] ?? "-").padEnd(8);
  const cache = row["cache_hit"] ? "yes" : "no";
  const query = str(row["query"] ?? "").slice(0, 60);
  return `${id} ${tier} ${model} ${cost} ${latency} ${cache.padEnd(4)} ${query}`;
}

export function printAnalytics(res: JsonRecord): string[] {
  const summary = (res["summary"] as JsonRecord | undefined) ?? {};
  const lines: string[] = [];
  lines.push(`Requests            ${num(summary["total_requests"]) ?? 0}`);
  lines.push(`Total cost          ${money(summary["total_cost"])}`);
  lines.push(`Hypothetical cost   ${money(summary["hypothetical_cost"])}`);
  lines.push(`Savings             ${money(summary["savings"])}`);
  lines.push(`Savings vs frontier ${num(summary["savings_pct"]) !== null ? `${num(summary["savings_pct"])?.toFixed(1)}%` : "-"}`);
  lines.push(`Cache hit rate      ${num(summary["cache_hit_rate"]) !== null ? `${num(summary["cache_hit_rate"])?.toFixed(1)}%` : "-"}`);
  lines.push(`Cache savings       ${money(summary["cache_savings"])}`);
  lines.push(`Fallback rate       ${num(summary["fallback_rate"]) !== null ? `${num(summary["fallback_rate"])?.toFixed(1)}%` : "-"}`);
  const budget = (res["budget"] as JsonRecord | undefined) ?? {};
  const budgetState = str(budget["state"]);
  if (budgetState) {
    if (budgetState === "unlimited") {
      lines.push("Budget              unlimited");
    } else {
      const scope = str(budget["scope"]);
      const percent = num(budget["percent_used"]);
      lines.push(
        `Budget              ${budgetState}${scope ? ` · ${scope}` : ""} · ${money(budget["spent_usd"])} of ${money(budget["budget_usd"])}${percent !== null ? ` (${percent.toFixed(1)}%)` : ""}`,
      );
    }
    const downgrades = num(res["budget_downgrades_this_month"]);
    if (downgrades !== null) {
      lines.push(`Budget downgrades   ${downgrades} this month`);
    }
  }
  const teams = res["teams"];
  if (Array.isArray(teams) && teams.length > 0) {
    lines.push("");
    lines.push("By team:");
    for (const t of teams as Array<JsonRecord>) {
      const label = (str(t["team_id"]) || "untagged").padEnd(16).slice(0, 16);
      const requests = num(t["requests"]) ?? 0;
      const pct = num(t["savings_pct"]);
      lines.push(
        `  ${label} ${String(requests).padStart(7)} req  ${money(t["cost_usd"])}  saved ${money(t["saved_usd"])}${pct !== null ? ` (${pct.toFixed(1)}%)` : ""}`,
      );
    }
  }
  const daily = res["daily"];
  if (Array.isArray(daily) && daily.length > 0) {
    lines.push("");
    lines.push("Daily:");
    for (const d of daily as Array<JsonRecord>) {
      lines.push(`  ${str(d["date"])}  ${money(d["cost"])}  ${num(d["requests"]) ?? 0} req  ${num(d["avg_latency"]) !== null ? `${num(d["avg_latency"])?.toFixed(0)}ms` : "-"}`);
    }
  }
  return lines;
}

export function printProviders(res: JsonRecord): string[] {
  const lines: string[] = [];
  for (const [provider, info] of Object.entries(res)) {
    const label = str((info as JsonRecord)["label"] ?? provider);
    const models = (info as JsonRecord)["models"];
    const modelList = Array.isArray(models) ? (models as unknown[]).join(", ") : "";
    lines.push(`${provider} (${label})`);
    if (modelList) {
      lines.push(`  ${modelList}`);
    }
  }
  return lines;
}

export function printPricing(rows: Array<JsonRecord>): string[] {
  const head = `${"PROVIDER".padEnd(12)} ${"MODEL".padEnd(30)} ${"IN".padEnd(9)} ${"OUT".padEnd(9)} ${"NOTES"}`;
  const body = rows.map((r) => {
    const provider = str(r["provider"]).padEnd(12).slice(0, 12);
    const model = str(r["model_id"]).padEnd(30).slice(0, 30);
    const inn = num(r["price_per_m_input"]);
    const out = num(r["price_per_m_output"]);
    return `${provider} ${model} ${inn !== null ? `$${inn.toFixed(4)}` : "-".padEnd(9)} ${out !== null ? `$${out.toFixed(4)}` : "-".padEnd(9)} ${str(r["notes"] ?? "")}`;
  });
  return [head, ...body];
}

function pctText(value: unknown): string {
  const n = num(value);
  return n === null ? "-" : `${n.toFixed(1)}%`;
}

export function printExplain(res: JsonRecord): string[] {
  const lines: string[] = [];
  lines.push(`Query:      ${str(res["query"])}`);
  lines.push(`Score:      ${str(res["difficulty_score"])} / 10`);
  lines.push(
    `Tier:       ${str(res["tier"]) || "-"} (policy ${str(res["policy"]) || "generic"} · threshold ${str(res["threshold"])})`,
  );
  const override = str(res["override"]);
  if (override) {
    lines.push(`Override:   ${override} (model would pick ${str(res["predicted_tier"]) || "-"})`);
  }
  lines.push(`Cuts:       cheap <= ${str(res["cheap_ceil"])} · frontier >= ${str(res["frontier_floor"])}`);
  const boundary = (res["boundary"] as JsonRecord | undefined) ?? {};
  if (boundary["decided_by"]) {
    lines.push(
      `Deciding:   ${str(boundary["decided_by"])} at ${str(boundary["value"])} (${str(boundary["distance"])} ${str(boundary["side"])})`,
    );
  }
  lines.push(`Why:        ${str(res["summary"])}`);
  const note = str(res["note"]);
  if (note) {
    lines.push(`Note:       ${note}`);
  }
  return lines;
}

export function printSavings(res: JsonRecord): string[] {
  const summary = (res["summary"] as JsonRecord | undefined) ?? {};
  const lines: string[] = [];
  lines.push(`Window:      ${num(res["window_days"]) ?? "-"} days`);
  lines.push(`Headline:    ${str(res["headline"])}`);
  lines.push(`Requests:    ${num(summary["requests"]) ?? 0}`);
  lines.push(`Spend:       ${money(summary["cost_usd"])}`);
  lines.push(`Frontier:    ${money(summary["hypothetical_frontier_usd"])}`);
  lines.push(`Savings:     ${money(summary["savings_usd"])} (${pctText(summary["savings_pct"])})`);
  lines.push(
    `Cache:       ${num(summary["cache_hits"]) ?? 0} hits (${pctText(summary["cache_hit_rate_pct"])}) · ${money(summary["cache_savings_usd"])} saved`,
  );
  lines.push(`Fallbacks:   ${pctText(summary["fallback_rate_pct"])}`);
  lines.push(
    `Downgrades:  ${num(res["downgraded_requests"]) ?? 0} (${pctText(res["downgrade_rate_pct"])})`,
  );
  const byTier = res["by_tier"];
  if (Array.isArray(byTier) && byTier.length > 0) {
    lines.push("");
    lines.push("By tier:");
    for (const row of byTier as Array<JsonRecord>) {
      lines.push(`  ${str(row["tier"]).padEnd(9)} ${money(row["cost_usd"])}  ${num(row["requests"]) ?? 0} req`);
    }
  }
  return lines;
}

export function printSpendInsights(res: JsonRecord): string[] {
  const current = (res["current"] as JsonRecord | undefined) ?? {};
  const previous = (res["previous"] as JsonRecord | undefined) ?? {};
  const deltas = (res["deltas"] as JsonRecord | undefined) ?? {};
  const lines: string[] = [];
  lines.push(`Window:      ${num(res["window_hours"]) ?? "-"}h vs previous ${num(res["window_hours"]) ?? "-"}h`);
  lines.push(
    `Current:     ${money(current["cost_usd"])} · ${num(current["requests"]) ?? 0} req · ${money(current["avg_cost_per_request_usd"])}/req · cache ${pctText(current["cache_hit_rate_pct"])}`,
  );
  lines.push(
    `Previous:    ${money(previous["cost_usd"])} · ${num(previous["requests"]) ?? 0} req · ${money(previous["avg_cost_per_request_usd"])}/req · cache ${pctText(previous["cache_hit_rate_pct"])}`,
  );
  lines.push(`Cost:        ${pctText(deltas["cost_pct"])}`);
  lines.push(`Requests:    ${pctText(deltas["requests_pct"])}`);
  lines.push(`Avg / req:   ${pctText(deltas["avg_cost_per_request_pct"])}`);
  lines.push(`Cache:       ${str(deltas["cache_hit_rate_pp"])} pp`);
  lines.push(`Budget caps: ${str(deltas["budget_capped_delta"])} requests`);
  const highlights = res["highlights"];
  if (Array.isArray(highlights) && highlights.length > 0) {
    lines.push("");
    lines.push("Highlights:");
    for (const h of highlights as string[]) {
      lines.push(`  - ${h}`);
    }
  }
  const recs = res["recommendations"];
  if (Array.isArray(recs) && recs.length > 0) {
    lines.push("");
    lines.push("Recommendations:");
    for (const r of recs as string[]) {
      lines.push(`  - ${r}`);
    }
  }
  return lines;
}

export function printTags(res: JsonRecord): string[] {
  const lines: string[] = [];
  lines.push(
    `Window:      ${num(res["window_days"]) ?? "-"} days · ${num(res["tag_count"]) ?? 0} tags · ${num(res["total_requests"]) ?? 0} requests`,
  );
  const tags = res["tags"];
  if (!Array.isArray(tags) || tags.length === 0) {
    lines.push("No tagged requests in this window.");
    return lines;
  }
  lines.push("");
  lines.push(`${"TAG".padEnd(20)} ${"REQ".padStart(6)} ${"COST".padStart(11)} ${"SAVED".padStart(11)} ${"CACHE".padStart(7)} ${"LAT".padStart(7)}`);
  for (const row of (tags as Array<JsonRecord>).slice(0, 20)) {
    lines.push(
      `${str(row["tag"]).padEnd(20).slice(0, 20)} ${String(num(row["requests"]) ?? 0).padStart(6)} ${money(row["cost_usd"]).padStart(11)} ${money(row["savings_usd"]).padStart(11)} ${pctText(row["cache_hit_rate_pct"]).padStart(7)} ${`${num(row["avg_latency_ms"])?.toFixed(0) ?? "-"}ms`.padStart(7)}`,
    );
  }
  return lines;
}

export function printPolicies(res: JsonRecord): string[] {
  const lines: string[] = [];
  lines.push(`Analyzed:    ${num(res["analyzed_requests"]) ?? 0} requests (replay estimate)`);
  const models = res["models"];
  if (!Array.isArray(models) || models.length === 0) {
    lines.push(str(res["message"] ?? "No policy data yet."));
    return lines;
  }
  for (const model of models as Array<JsonRecord>) {
    const name = str(model["id"]);
    if (model["available"] === false) {
      lines.push(`${name.padEnd(6)} unavailable`);
      continue;
    }
    const traffic = (model["traffic"] as Record<string, number> | undefined) ?? {};
    const mix = Object.entries(traffic)
      .map(([tier, share]) => `${tier} ${(share * 100).toFixed(0)}%`)
      .join(" · ");
    lines.push(
      `${name.padEnd(6)} ${str(model["support_mode"]).padEnd(8)} cost ${money(model["cost_usd"])}  saved ${pctText(model["savings_pct"])}  ${mix}`,
    );
  }
  const caveat = str(res["caveat"]);
  if (caveat) {
    lines.push("");
    lines.push(`Caveat: ${caveat}`);
  }
  return lines;
}

export function printReliability(res: JsonRecord): string[] {
  const sample = (res["sample"] as JsonRecord | undefined) ?? {};
  const lines: string[] = [];
  lines.push(
    `Sample:      ${num(sample["total"]) ?? 0} total · ${num(sample["scored"]) ?? 0} scored · ${num(sample["labeled"]) ?? 0} labeled · ${num(sample["judged"]) ?? 0} judged · ${num(sample["with_feedback"]) ?? 0} feedback`,
  );
  if (res["mae"] !== undefined) {
    const borderline = num(res["borderline_share"]);
    lines.push(
      `MAE:         ${str(res["mae"])}   ECE: ${str(res["ece"])}   Borderline: ${pctText(borderline === null ? null : borderline * 100)}`,
    );
  }
  const tiers = res["tiers"];
  if (Array.isArray(tiers) && tiers.length > 0) {
    lines.push("");
    lines.push(`${"TIER".padEnd(9)} ${"REQ".padStart(6)} ${"AVG COST".padStart(11)} ${"LAT".padStart(8)} ${"FALLBACK".padStart(9)} ${"QUALITY".padStart(8)} ${"UP/DOWN".padStart(9)}`);
    for (const t of (tiers as Array<JsonRecord>).slice(0, 10)) {
      const fallback = num(t["fallback_rate"]);
      lines.push(
        `${str(t["tier"]).padEnd(9)} ${String(num(t["requests"]) ?? 0).padStart(6)} ${money(t["avg_cost"]).padStart(11)} ${`${num(t["avg_latency_ms"])?.toFixed(0) ?? "-"}ms`.padStart(8)} ${pctText(fallback === null ? null : fallback * 100).padStart(9)} ${str(t["avg_quality"] ?? "-").padStart(8)} ${`${num(t["feedback_up"]) ?? 0}/${num(t["feedback_down"]) ?? 0}`.padStart(9)}`,
      );
    }
  }
  if (res["message"]) {
    lines.push(str(res["message"]));
  }
  return lines;
}

export function printSimulation(res: JsonRecord): string[] {
  const summary = (res["summary"] as JsonRecord | undefined) ?? {};
  const lines: string[] = [];
  if (!summary["requests"]) {
    lines.push(str(res["message"] ?? "No routable requests to replay."));
    return lines;
  }
  lines.push(
    `Source:      ${str(res["source"])} · policy ${str(summary["policy"])} · threshold ${str(summary["threshold"])} · max tier ${str(summary["max_tier"] ?? "-")}`,
  );
  lines.push(`Requests:    ${num(summary["requests"]) ?? 0}`);
  lines.push(`Projected:   ${money(summary["projected_cost_usd"])}`);
  lines.push(`Frontier:    ${money(summary["frontier_cost_usd"])}`);
  lines.push(`Saved:       ${money(summary["saved_vs_frontier_usd"])} (${pctText(summary["savings_vs_frontier_pct"])})`);
  const actual = summary["actual_cost_usd"];
  if (actual !== null && actual !== undefined) {
    lines.push(`Actual:      ${money(actual)} (delta ${money(summary["delta_vs_actual_usd"])})`);
  }
  lines.push(
    `Tier moves:  ${num(summary["tier_changes"]) ?? 0} changed · ${num(summary["escalations"]) ?? 0} up · ${num(summary["deescalations"]) ?? 0} down`,
  );
  const counts = (summary["projected_tier_counts"] as Record<string, number> | undefined) ?? {};
  const mix = Object.entries(counts)
    .map(([tier, count]) => `${tier} ${count}`)
    .join(" · ");
  if (mix) {
    lines.push(`Projected:   ${mix}`);
  }
  const note = str(res["note"]);
  if (note) {
    lines.push("");
    lines.push(`Note: ${note}`);
  }
  return lines;
}

export function printQueue(res: JsonRecord): string[] {
  const stats = (res["stats"] as JsonRecord | undefined) ?? {};
  const lines: string[] = [];
  lines.push(
    `Requests:    ${num(stats["requests_total"]) ?? 0} · labeled ${num(stats["labeled"]) ?? 0} · unlabeled ${num(stats["unlabeled"]) ?? 0} · agreement ${pctText(stats["agreement_pct"])}`,
  );
  const items = res["items"];
  if (!Array.isArray(items) || items.length === 0) {
    lines.push("Review queue is empty.");
    return lines;
  }
  lines.push("");
  for (const row of items as Array<JsonRecord>) {
    const feedback = str(row["feedback"]) || "-";
    const expected = str(row["expected_tier"]) || "-";
    lines.push(
      `${String(row["id"]).padEnd(5)} ${str(row["tier"]).padEnd(9)} expected ${expected.padEnd(9)} score ${str(row["difficulty_score"] ?? "-").padEnd(6)} ${feedback.padEnd(4)}  ${str(row["query"]).slice(0, 60)}`,
    );
  }
  return lines;
}

export function printProviderHealth(res: JsonRecord): string[] {
  const summary = (res["summary"] as JsonRecord | undefined) ?? {};
  const lines: string[] = [];
  lines.push(`Status:      ${str(res["status"])} (checked ${str(res["checked_at"])})`);
  lines.push(
    `Circuits:    ${num(summary["healthy"]) ?? 0} healthy · ${num(summary["half_open"]) ?? 0} half-open · ${num(summary["open"]) ?? 0} open`,
  );
  lines.push(`Keys:        ${num(summary["keys_available"]) ?? 0} available of ${num(summary["keys_total"]) ?? 0}`);
  const circuits = res["circuits"];
  if (Array.isArray(circuits) && circuits.length > 0) {
    lines.push("");
    for (const c of circuits as Array<JsonRecord>) {
      const pool = (c["pool"] as JsonRecord | undefined) ?? {};
      const hasKeys = num(pool["available_keys"]) !== null || num(pool["total_keys"]) !== null;
      const keys = hasKeys
        ? ` · keys ${num(pool["available_keys"]) ?? 0}/${num(pool["total_keys"]) ?? 0}`
        : "";
      lines.push(
        `  ${str(c["tier"]).padEnd(10)} ${str(c["state"]).padEnd(7)} failures ${num(c["failures"]) ?? 0}${keys}${c["simulated"] ? " (simulated)" : ""}`,
      );
    }
  }
  return lines;
}

export function printTimeline(res: JsonRecord): string[] {
  const lines: string[] = [];
  lines.push(`Window:      ${num(res["window_hours"]) ?? "-"}h · ${num(res["count"]) ?? 0} events`);
  const events = res["events"];
  if (!Array.isArray(events) || events.length === 0) {
    lines.push("No circuit transitions or failovers in this window.");
    return lines;
  }
  lines.push("");
  for (const e of events as Array<JsonRecord>) {
    const at = str(e["at"]).replace("T", " ").slice(0, 19);
    const detail = (e["detail"] as JsonRecord | undefined) ?? {};
    const what =
      e["kind"] === "request"
        ? `${str(e["event"])} ${str(detail["from"] ?? "-")} -> ${str(detail["to"] ?? "-")}${detail["reason"] ? ` · ${str(detail["reason"])}` : ""}`
        : `${str(e["event"])} ${str(e["tier"])}`;
    lines.push(`${at}  ${str(e["kind"]).padEnd(7)} ${what}`);
  }
  return lines;
}
