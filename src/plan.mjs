// How much of a Claude plan (Pro, Max, Ultra…) the farm uses, in % of its 5-hour and weekly limits. Only for the claude-cli backend.
//
// Nobody publishes how many dollars or tokens 1 % is, and it can change, so it is measured: Claude Code is asked for the plan's usage
// before and after the agents (or the report), and that ratio is applied to the cost of what comes next. Asking spends no tokens.
// The request (`get_usage`) is the one the Claude Agent SDK uses and is marked as experimental there: if it is missing or changes,
// readPlan() returns null and the farm goes on showing dollars only.
//
// Two limits of the measure, both shown to the user: the percentages come rounded, so a tiny run only gives a "less than"; and anything
// else done with the same Claude account meanwhile is counted too.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

export const WINDOWS = ["five_hour", "seven_day"];
const NAMES = { five_hour: "5-hour limit", seven_day: "weekly limit" };

/** { type: "max", five_hour: { pct, step, resetsAt }, seven_day: … }, or null when there is no plan (API key, mock…) or no answer. */
export function readPlan({ backend = process.env.FARM_BACKEND || "claude-cli", timeoutMs = 20_000 } = {}) {
  if (backend !== "claude-cli") return Promise.resolve(null);
  return new Promise((resolve) => {
    const child = spawn(process.env.CLAUDE_BIN || "claude", ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--no-session-persistence"], { cwd: os.tmpdir(), stdio: ["pipe", "pipe", "ignore"] });
    let buf = "";
    const done = (v) => { clearTimeout(timer); resolve(v); child.kill(); };
    const timer = setTimeout(() => done(null), timeoutMs);
    child.on("error", () => done(null));
    child.on("close", () => done(null));
    child.stdin.on("error", () => {});
    child.stdout.on("data", (d) => {
      buf += d;
      const lines = buf.split("\n"); buf = lines.pop();
      for (const line of lines) { let m; try { m = JSON.parse(line); } catch { continue; } if (m.type === "control_response") return done(parsePlan(m.response?.response)); }
    });
    child.stdin.write(JSON.stringify({ type: "control_request", request_id: "farm-usage", request: { subtype: "get_usage", skip_behaviors: true } }) + "\n");
  });
}

export function parsePlan(r) {
  if (!r?.rate_limits) return null;
  const out = { type: r.subscription_type ?? null };
  for (const w of WINDOWS) {
    const x = r.rate_limits[w], precise = Number.isFinite(x?.utilization_precise);
    if (precise || Number.isFinite(x?.utilization)) out[w] = { pct: precise ? x.utilization_precise : x.utilization, step: precise ? 0.1 : 1, resetsAt: x.resets_at ?? null };
  }
  return WINDOWS.some((w) => out[w]) ? out : null;
}

/** What was used between two readings: { type, five_hour: { used, err }, … }. A window that was reset in between cannot be measured. */
export function planSpent(before, after) {
  if (!before || !after || before.type !== after.type) return null;
  const out = { type: after.type };
  for (const w of WINDOWS) {
    const a = before[w], b = after[w];
    if (!a || !b || b.pct < a.pct) continue;
    if (a.resetsAt && Math.abs(new Date(b.resetsAt) - new Date(a.resetsAt)) > 5 * 60_000) continue;
    out[w] = { used: +(b.pct - a.pct).toFixed(1), err: Math.max(a.step, b.step) }; // each reading is rounded by up to half a step
  }
  return WINDOWS.some((w) => out[w]) ? out : null;
}

/** Every measure saved by the runs of a project (usage.json). */
export function planSamples(runsDir) {
  if (!fs.existsSync(runsDir)) return [];
  return fs.readdirSync(runsDir).flatMap((d) => { try { return JSON.parse(fs.readFileSync(path.join(runsDir, d, "usage.json"), "utf8")); } catch { return []; } }).filter((u) => u.plan && u.costUsd > 0);
}

/**
 * Expected use as { five_hour: [low, high], seven_day: [low, high] }, or null without measures of this plan.
 * `parts` = [{ phase, usd: [low, high] }]. The most expensive run of each phase is the one that suffers least from rounding.
 */
export function estimatePlan(samples, type, parts) {
  const out = {};
  for (const w of WINDOWS) {
    const usable = samples.filter((s) => s.plan.type === type && s.plan[w]);
    if (!usable.length) continue;
    const best = (list) => list.reduce((a, b) => (b.costUsd > a.costUsd ? b : a));
    out[w] = [0, 0];
    for (const { phase, usd } of parts) {
      const same = usable.filter((s) => s.phase === phase), s = best(same.length ? same : usable), { used, err } = s.plan[w];
      out[w][0] += (Math.max(0, used - err) / s.costUsd) * usd[0];
      out[w][1] += ((used + err) / s.costUsd) * usd[1];
    }
  }
  return Object.keys(out).length ? out : null;
}

const pct = (x) => (x >= 10 ? Math.round(x) : +x.toFixed(1));
const up = (x) => (x >= 10 ? Math.ceil(x) : Math.max(0.1, Math.ceil(x * 10 - 1e-9) / 10));
export const formatRange = ([lo, hi]) => (pct(lo) <= 0 ? `less than ${up(hi)} %` : pct(lo) === up(hi) ? `about ${pct(lo)} %` : `${pct(lo)}-${up(hi)} %`);

export function describePlan(plan) {
  return `Your Claude plan${plan.type ? ` (${plan.type})` : ""} right now: ${WINDOWS.filter((w) => plan[w]).map((w) => `${plan[w].pct} % of the ${NAMES[w]} used${plan[w].resetsAt ? ` (resets ${new Date(plan[w].resetsAt).toLocaleString("sv-SE").slice(0, 16)})` : ""}`).join(", ")}.`;
}

/** Lines for the terminal: the estimate, and a warning when it does not fit in what is left. */
export function describeEstimate(what, est, plan) {
  if (!est) return [];
  const windows = WINDOWS.filter((w) => est[w]);
  const lines = [`${what}: ${windows.map((w) => `${formatRange(est[w])} of your ${NAMES[w]}`).join(", ")}.`];
  if (windows.some((w) => pct(est[w][0]) <= 0 && est[w][1] > 20)) lines.push("  (What was measured so far is too small to be more precise: the real figure may be much lower.)");
  for (const w of windows) {
    const [lo, hi] = est[w], left = plan?.[w] ? 100 - plan[w].pct : null;
    if (left !== null && pct(lo) > 0 && hi > left) lines.push(`WARNING: it ${lo > left ? "will probably" : "may"} not fit in your ${NAMES[w]}: ${pct(left)} % left. Use fewer agents or wait for the reset.`);
  }
  return lines;
}
