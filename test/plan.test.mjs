// % of the Claude plan: reading it, measuring what a run used and estimating the next one.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startDemoSite } from "./helpers.mjs";
import { describeEstimate, estimatePlan, formatRange, parsePlan, planSpent, readPlan } from "../src/plan.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reading = (five, week, o = {}) => ({ type: "max", five_hour: { pct: five, step: 0.1, resetsAt: "2030-01-01T05:00:00Z", ...o }, seven_day: { pct: week, step: 1, resetsAt: "2030-01-05T00:00:00Z" } });
const sample = (phase, costUsd, five, err = 0.1, type = "max") => ({ phase, costUsd, plan: { type, five_hour: { used: five, err } } });

test("reading: precise figure when there is one, and null without a plan or an answer", async () => {
  assert.deepEqual(parsePlan({ subscription_type: "pro", rate_limits: { five_hour: { utilization: 12, utilization_precise: 12.3, resets_at: "x" }, seven_day: { utilization: 4, resets_at: null } } }),
    { type: "pro", five_hour: { pct: 12.3, step: 0.1, resetsAt: "x" }, seven_day: { pct: 4, step: 1, resetsAt: null } });
  assert.equal(parsePlan({ subscription_type: null, rate_limits: null }), null);
  assert.equal(parsePlan({ rate_limits: { five_hour: { utilization: null } } }), null);
  assert.equal(await readPlan({ backend: "anthropic-api" }), null);
  const bin = process.env.CLAUDE_BIN;
  try {
    process.env.CLAUDE_BIN = "/nowhere/claude"; assert.equal(await readPlan({ backend: "claude-cli" }), null, "not installed");
    process.env.CLAUDE_BIN = "true"; assert.equal(await readPlan({ backend: "claude-cli" }), null, "a version that does not know the question");
  } finally { if (bin === undefined) delete process.env.CLAUDE_BIN; else process.env.CLAUDE_BIN = bin; }
});

test("measuring: a limit that was reset in between is not measured", () => {
  assert.deepEqual(planSpent(reading(10, 3), reading(12.5, 3)), { type: "max", five_hour: { used: 2.5, err: 0.1 }, seven_day: { used: 0, err: 1 } });
  assert.deepEqual(Object.keys(planSpent(reading(90, 3), reading(1, 4))), ["type", "seven_day"], "it went down");
  assert.equal(planSpent(reading(1, 3), reading(5, 4, { resetsAt: "2030-01-01T10:00:00Z" })).five_hour, undefined, "it went up, but it is another window");
  assert.equal(planSpent(reading(0, 3, { resetsAt: null }), reading(2, 3)).five_hour.used, 2, "a window that starts with the run counts");
  assert.equal(planSpent(null, reading(1, 1)), null);
});

test("estimating: each phase by its own measure, the largest one, and only of the same plan", () => {
  const samples = [sample("agents", 0.1, 1), sample("agents", 1, 5), sample("report", 2, 30), sample("agents", 50, 1, 0.1, "pro")];
  const est = estimatePlan(samples, "max", [{ phase: "agents", usd: [2, 2] }, { phase: "report", usd: [2, 4] }]);
  assert.deepEqual(est.five_hour.map((x) => +x.toFixed(2)), [39.7, 70.4]);
  assert.equal(est.seven_day, undefined, "never measured");
  assert.equal(estimatePlan(samples, "team", [{ phase: "agents", usd: [1, 1] }]), null);
});

test("wording: ranges, too small to measure, and warnings", () => {
  assert.deepEqual([[0, 0.31], [2.04, 2.96], [12.4, 18.2], [5, 5]].map(formatRange), ["less than 0.4 %", "2-3 %", "12-19 %", "about 5 %"]);
  const text = (lo, hi, used) => describeEstimate("Run", { five_hour: [lo, hi] }, reading(used, 0)).join("\n");
  assert.doesNotMatch(text(5, 10, 50), /WARNING/);
  assert.match(text(5, 60, 50), /may not fit/);
  assert.match(text(55, 60, 50), /will probably not fit/);
  assert.match(text(0, 90, 50), /too small to be more precise/);
  assert.doesNotMatch(text(0, 90, 50), /WARNING/, "ignorance is not an alarm");
});

test("pilot, run, report and history with a plan, end to end", async () => {
  const site = await startDemoSite();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "farm-plan-")), dir = path.join(base, "shop");
  const env = { ...process.env, FARM_BACKEND: "claude-cli", CLAUDE_BIN: path.join(root, "test/fake-claude.mjs"), FAKE_CLAUDE_STATE: path.join(base, "state"), FARM_RUNS_DIR: path.join(base, "runs") };
  const farm = (...args) => new Promise((resolve, reject) => execFile(process.execPath, [path.join(root, "bin/farm.mjs"), ...args], { env }, (e, out, err) => (e ? reject(new Error(out + err)) : resolve(out))));
  try {
    await farm("init", "shop", "--dir", base, "--url", site.url, "--lang", "es", "--audience", "teens");
    // 2 answers per agent = 0.02 USD and 0.8 % each. 2 agents in the pilot, 10 projected → 8 % (± rounding).
    const pilot = await farm("pilot", dir, "--n", "2", "--concurrency", "2", "--target", "10");
    assert.match(pilot, /plan \(max\) right now: 20 % of the 5-hour limit used/);
    assert.match(pilot, /10 agents: 7\.5-8\.5 % of your 5-hour limit/);
    assert.match(pilot, /10 agents \+ report \(rough\): 23-43 % of your 5-hour limit/);
    const run = await farm("run", dir, "--n", "2", "--concurrency", "2", "--run", "t1");
    assert.match(run, /These agents: 1\.5-1\.7 % of your 5-hour limit/);
    await farm("report", dir, "--run", "t1");
    const usage = JSON.parse(fs.readFileSync(path.join(base, "runs/shop/t1/usage.json"), "utf8"));
    assert.equal(usage[0].plan.five_hour.used, 1.6);
    assert.deepEqual(usage.map((u) => [u.phase, +(u.plan.five_hour.used / u.costUsd).toFixed(1)]), [["agents", 40], ["report", 40]]);
    assert.match(await farm("stats", dir), /Límite de 5 h/);
    const row = JSON.parse(await farm("stats", dir, "--json")).find((r) => r.run === "t1");
    assert.equal(row.plan.five_hour.used.toFixed(1), (usage[0].plan.five_hour.used + usage[1].plan.five_hour.used).toFixed(1));
  } finally { await site.close(); }
});
