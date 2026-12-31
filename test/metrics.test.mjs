// Usage metrics: history of runs and before/after comparison, from run folders written by hand.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "./helpers.mjs";
import { compareRuns, history, recordUsage, renderComparison, renderHistory, summarizeRun } from "../src/metrics.mjs";

const totals = (costUsd) => ({ calls: 2, inputTokens: 100, outputTokens: 10, cacheRead: 5, cacheWrite: 5, costUsd, errors: 0 });
const axe = (...ids) => ids.map((id) => ({ id, impact: "serious", help: "h", nodes: 1 }));
const agent = (id, name, o = {}) => ({
  id, status: "ok", persona: { name, age: 20, archetype: "teens", device: o.device ?? "mobile" }, startedAt: o.at ?? "2026-01-01T10:00:00Z", durationMs: 10_000, usage: { calls: 2, input: 100, output: 10, cost: 0.01, ...(o.llmMs === undefined ? { llmMs: 8000 } : o.llmMs ? { llmMs: o.llmMs } : {}) },
  steps: o.steps ?? [{ path: "/", axe: axe("image-alt"), findings: [{ tipo: "fallo", gravedad: 3 }, { tipo: "positivo", gravedad: 4 }] }], finalFindings: [],
  verdict: o.verdict === null ? null : { volveria: 5, recomendaria: 5, entendio_que_es: "si", abandono: "no", ...o.verdict },
});
function runDir(base, name, agents) {
  const dir = path.join(base, name);
  for (const a of agents) { fs.mkdirSync(path.join(dir, "agents", a.id), { recursive: true }); fs.writeFileSync(path.join(dir, "agents", a.id, "result.json"), JSON.stringify(a)); }
  return dir;
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "farm-metrics-"));

test("a run's cost adds up every resume and every report", () => {
  const dir = runDir(tmp(), "r", [agent("a001", "Ana"), agent("a002", "Eva")]);
  recordUsage(dir, { phase: "agents", backend: "claude-cli", model: "m", seconds: 60, concurrency: 2, agents: 1, totals: totals(0.02) });
  recordUsage(dir, { phase: "agents", backend: "claude-cli", model: "m", seconds: 30, concurrency: 2, agents: 1, totals: totals(0.03) });
  recordUsage(dir, { phase: "report", backend: "claude-cli", model: "big", seconds: 30, totals: totals(0.2) });
  recordUsage(dir, { phase: "report", backend: "claude-cli", model: "big", seconds: 30, totals: totals(0.3) });
  const s = summarizeRun(dir);
  assert.deepEqual([s.agentsCost, s.reportCost, s.totalCost, s.minutes].map((x) => +x.toFixed(4)), [0.05, 0.5, 0.55, 1.5]);
  assert.deepEqual([s.findings, s.severe, s.thinkingShare, s.ok], [2, 2, 0.8, 2], "praise is not a problem");
});

test("old runs without usage.json still show up, and what they did not save is unknown, not zero", () => {
  const base = tmp();
  const dir = runDir(base, "old", [agent("a001", "Ana", { llmMs: 0, verdict: null })]);
  fs.writeFileSync(path.join(dir, "run-summary.json"), JSON.stringify({ wallSeconds: 120, concurrency: 3, llm: { costUsd: 0.04 } }));
  runDir(base, "newer", [agent("a001", "Ana", { at: "2026-02-01T10:00:00Z" })]);
  fs.mkdirSync(path.join(base, "empty"));
  const runs = history(base);
  assert.deepEqual(runs.map((r) => r.run), ["old", "newer"]);
  assert.deepEqual([runs[0].agentsCost, runs[0].minutes, runs[0].reportCost, runs[0].thinkingShare, runs[0].volveria], [0.04, 2, null, null, null]);
  assert.equal(runs[1].minutes, null);
  for (const lang of ["en", "es"]) assert.doesNotMatch(renderHistory("X", runs, lang), /undefined|NaN|null/);
  assert.deepEqual(history(path.join(base, "nothing")), []);
});

test("mock runs are marked and stay out of the totals", () => {
  const base = tmp();
  for (const [name, backend] of [["real", "claude-cli"], ["fake", "mock"]]) recordUsage(runDir(base, name, [agent("a001", "Ana")]), { phase: "agents", backend, model: "m", seconds: 60, concurrency: 1, agents: 1, totals: totals(0.02) });
  const md = renderHistory("X", history(base), "es");
  assert.match(md, /fake \(simulada\)/);
  assert.match(md, /\*\*1\*\* ejecuciones, \*\*1\*\* agentes, \*\*0,02 USD\*\*/);
});

test("compare: opinions only between the same people, measurements only on pages seen in both runs", () => {
  const base = tmp();
  const before = runDir(base, "b", [
    agent("a001", "Ana", { verdict: { volveria: 3, abandono: "demasiado seria" }, steps: [{ path: "/", axe: axe("image-alt", "label"), findings: [{ tipo: "fallo", gravedad: 4 }] }, { path: "/precios", axe: axe("color-contrast"), findings: [] }] }),
    agent("a002", "Eva", { verdict: { volveria: 8 } }), agent("a003", "Solo antes", { verdict: { volveria: 0 } })]);
  // Same people in another position, one newcomer, and nobody opened /precios this time.
  const after = runDir(base, "a", [agent("a001", "Eva", { verdict: { volveria: 7 } , steps: [{ path: "/", axe: axe("label", "region"), console: ["boom"], findings: [] }] }),
    agent("a002", "Ana", { verdict: { volveria: 6 }, steps: [{ path: "/", findings: [] }] }), agent("a003", "Nueva", { verdict: { volveria: 10 }, steps: [] })]);
  const c = compareRuns(before, after);
  assert.deepEqual([c.pairs, c.onlyBefore, c.onlyAfter], [2, 1, 1]);
  assert.deepEqual(c.people.volveria, { before: 5.5, after: 6.5, better: 1, worse: 1, same: 0 });
  assert.deepEqual([c.people.abandona.before, c.people.abandona.after, c.people.abandona.better], [0.5, 0, 1], "leaving less is better");
  assert.deepEqual(c.fixed.map((p) => p.text), ["image-alt: h"], "/precios is not counted as fixed");
  assert.deepEqual(c.appeared.map((p) => p.text).sort(), ["boom", "region: h"]);
  assert.deepEqual(c.notCompared, ["/precios"]);
  for (const lang of ["en", "es"]) assert.doesNotMatch(renderComparison("X", c, lang), /undefined|NaN|null/);
  assert.match(renderComparison("X", c, "es"), /solo 2 personas/);
});

test("compare: a problem seen only on phones is not fixed because only computers opened the page", () => {
  const base = tmp(), dir = (n, device, ...ids) => runDir(base, n, [agent("a001", "Ana", { device, steps: [{ path: "/", axe: axe(...ids), findings: [] }] })]);
  const phone = dir("phone", "mobile", "image-alt");
  assert.equal(compareRuns(phone, dir("computer", "desktop")).fixed.length, 0);
  assert.equal(compareRuns(phone, dir("phone2", "mobile")).fixed.length, 1);
});

test("compare: no people in common is said, not averaged, and a missing run is an error", () => {
  const base = tmp();
  const c = compareRuns(runDir(base, "b", [agent("a001", "Ana")]), runDir(base, "a", [agent("a001", "Eva")]));
  assert.match(renderComparison("X", c, "en"), /Nobody is in both runs/);
  assert.throws(() => compareRuns(path.join(base, "b"), path.join(base, "zzz")), /No results/);
});
