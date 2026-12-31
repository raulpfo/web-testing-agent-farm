#!/usr/bin/env node
// Usage:  node bin/farm.mjs <command> <project> [options]      (see README.md)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { generateProfiles, pilotSample, distribution } from "../src/profiles.mjs";
import { preflight } from "../src/preflight.mjs";
import { runFarm, loadResults } from "../src/runner.mjs";
import { totals, setPricing } from "../src/llm.mjs";
import { loadProject, initProject, listProjects } from "../src/project.mjs";
import { loadCatalog, shareGroup, userLibraryFile } from "../src/audience.mjs";
import { getText } from "../src/i18n/index.mjs";
import { describeEstimate, describePlan, estimatePlan, planSamples, readPlan } from "../src/plan.mjs";
import { compareRuns, history, renderComparison, renderHistory } from "../src/metrics.mjs";
import { assignAccounts, authenticate, hasAuth } from "../src/auth.mjs";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [cmd, projectRef, ...rest] = process.argv.slice(2);
const opt = (name, def) => { const i = rest.indexOf(`--${name}`); if (i < 0) return def; const v = rest[i + 1]; return !v || v.startsWith("--") ? true : v; };
const fail = (msg, code = 1) => { console.error(msg); process.exit(code); };

const HELP = `Agent farm — simulated people browse your website with Playwright and produce a joint UX analysis.

  init     <name> [--dir <folder>] [--url <url>] [--lang es] [--audience teens:4,parents:2:secundario]
                                                 create <folder>/<name> (default ./projects/<name>); --template demo copies the example
  catalog  [<project>] [--lang es]               population groups and personalities to choose from (built-in + your library)
  share    <project> --group <id> [--force]      save a group of this project in your library, to use it in any project
  list                                           show the available projects
  check    <project>                             safety pre-flight (server up, right database, brain available)
  profiles <project> [--n 10]                    generate and show the personas (no browser, no cost)
  pilot    <project> [--n 6] [--concurrency 3]   small run + time and cost estimate for the full run
  run      <project> [--n 100] [--concurrency 6] [--budget 5] [--run <id>] [--only a001,a002] [--steps 14]
  report   <project> --run <id> [--no-llm]       joint analysis: HTML + Markdown + CSV + screenshots
  stats    <project> [--json]                    every run so far: cost, minutes, findings and scores (free)
  compare  <project> --before <id> --after <id> [--json]   what changed between two runs, with the same people (free)

<project> is a name (looked up in ./projects, then ./examples) or a path to a project folder.
Env: FARM_BACKEND=claude-cli (default) | anthropic-api | mock   ·   FARM_RUNS_DIR=<where runs are saved>   ·   FARM_LIBRARY=<your library.json>   ·   FARM_EFFORT=low|medium|high`;

if (!cmd || cmd === "help" || cmd === "--help") { console.log(HELP); process.exit(0); }
if (cmd === "list") { console.log(listProjects(root).join("\n") || "(no projects yet: node bin/farm.mjs init my-site)"); process.exit(0); }
if (cmd === "init") {
  if (!projectRef) fail("Usage: node bin/farm.mjs init <name>");
  const text = (name) => { const v = opt(name, null); return typeof v === "string" ? v : null; };
  try { const dir = initProject(root, projectRef, { dir: text("dir"), url: text("url"), language: text("lang"), audience: text("audience"), template: text("template") });
    console.log(`Created ${dir}\nNext: edit project.json (baseUrl, name, visitorIntro, audience…; see the groups with: node bin/farm.mjs catalog), then:\n  node bin/farm.mjs profiles ${dir}\n  node bin/farm.mjs check ${dir}\n  node bin/farm.mjs pilot ${dir} --n 6`); }
  catch (e) { fail(e.message); }
  process.exit(0);
}
if (cmd === "catalog") {
  try {
    const own = projectRef && !projectRef.startsWith("--") ? await loadProject(root, projectRef) : null;
    const args = process.argv.slice(3), asked = args.includes("--lang") ? args[args.indexOf("--lang") + 1] : null;
    const cat = own?.catalog ?? loadCatalog();
    const T = getText(asked ?? own?.project.language ?? cat.defaults.language), tr = (v) => (v && typeof v === "object" ? v[T.code] ?? v.en ?? Object.values(v)[0] : v);
    const from = (kind, id) => (cat.source[`${kind}/${id}`] === "built-in" ? "" : `  (${cat.source[`${kind}/${id}`]})`);
    console.log("Population groups (audience):");
    for (const [id, g] of Object.entries(cat.population)) console.log(`  ${id.padEnd(16)} ${tr(g.label) ?? id}${g.age ? ` · ${g.age.join("-")}` : ""}${from("population", id)}`);
    console.log("\nPersonalities (personality):");
    for (const [id, t] of Object.entries(cat.personalities)) console.log(`  ${id.padEnd(16)} ${tr(t.label) ?? id}: ${tr(t.note) ?? ""}${from("personalities", id)}`);
    console.log(`\nYour library: ${userLibraryFile()}${fs.existsSync(userLibraryFile()) ? "" : " (not created yet)"}`);
  } catch (e) { fail(e.message); }
  process.exit(0);
}
if (!projectRef) fail(HELP);

let loaded;
try { loaded = await loadProject(root, projectRef); } catch (e) { fail(e.message); }
const { project, projectDir, archetypes, a11yProfiles, people, tweaks, catalog } = loaded;
if (cmd === "share") {
  const id = opt("group", null);
  if (typeof id !== "string") fail("Usage: node bin/farm.mjs share <project> --group <id>");
  try { console.log(`Saved "${id}" in ${shareGroup({ project, cat: catalog, id, force: opt("force", false) === true })}\nUse it in any project: "audience": [{ "group": "${id}" }]`); } catch (e) { fail(e.message); }
  process.exit(0);
}
setPricing(project.pricing);
const seed = Number(opt("seed", project.seed ?? 20261220));
// With "audience" the farm has as many people as you ask for; with archetypes.mjs, as many as its counts add up to.
const total = Number(cmd === "pilot" ? opt("target", project.defaults.n) : opt("n", project.defaults.n));
let allProfiles;
try { allProfiles = assignAccounts(generateProfiles({ archetypes, a11yProfiles, seed, testData: project.testData, total, cast: people, tweaks, a11yCatalog: getText(project.language).a11yProfiles }), project, archetypes); } catch (e) { fail(e.message); }
const lost = Object.keys(tweaks).filter((name) => !allProfiles.some((p) => p.name === name && !p.handmade));
if (lost.length) console.error(`Warning: "tweaks" for ${lost.join(", ")} not applied: nobody has that name among these ${allProfiles.length} people (see their names with the "profiles" command).`);
const runsBase = process.env.FARM_RUNS_DIR ? path.resolve(process.env.FARM_RUNS_DIR) : path.join(root, "runs");
const runsDir = path.join(runsBase, project.id);
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").slice(0, 13);
const backend = process.env.FARM_BACKEND || "claude-cli";

/** The "brain" must be usable BEFORE launching anything, otherwise every agent would fail one by one. */
function checkBrain() {
  if (backend === "mock") return [{ ok: true, text: "brain: mock backend (no tokens, canned answers: for testing only)" }];
  if (backend === "anthropic-api") {
    const hasKey = !!process.env.FARM_ANTHROPIC_API_KEY;
    const missing = [project.model, project.analysisModel].filter((m) => !project.pricing?.[m] && !process.env.FARM_PRICES?.includes(m));
    return [
      { ok: hasKey, text: `brain: anthropic-api · FARM_ANTHROPIC_API_KEY ${hasKey ? "is set" : "is NOT set"}` },
      { ok: !missing.length, text: missing.length ? `brain: no price for ${missing.join(", ")} (set project.json "pricing" or FARM_PRICES so budgets work)` : "brain: prices known for the configured models" },
    ];
  }
  const r = spawnSync(process.env.CLAUDE_BIN || "claude", ["--version"], { encoding: "utf8" });
  return [{ ok: r.status === 0, text: r.status === 0 ? `brain: claude-cli (${r.stdout.trim()})` : "brain: `claude` not found. Install Claude Code, or set FARM_BACKEND=anthropic-api (needs a key) or FARM_BACKEND=mock (free, for testing)." }];
}

/** Really signs in once with each account (no agents, no model calls) so a wrong password is found before spending anything. */
async function checkLogins() {
  if (!hasAuth(project)) return [];
  const out = [];
  const browser = await chromium.launch();
  try {
    for (const acc of project.auth.accounts) {
      try { await authenticate(browser, project, projectDir, { only: new Set([acc.id]) }); out.push({ ok: true, text: `login: account "${acc.id}" signs in` }); }
      catch (e) { out.push({ ok: false, text: String(e.message ?? e) }); }
    }
  } finally { await browser.close(); }
  return out;
}

async function requireSafe() {
  const res = [...(await preflight(project)), ...(cmd === "check" ? await checkLogins() : []), ...checkBrain()];
  for (const r of res) console.log(`${r.ok ? "✔" : "✘"} ${r.text}`);
  if (res.some((r) => !r.ok)) fail("\nPre-flight checks failed: nothing was launched.", 2);
}

/** The Claude plan before spending (null with an API key, the mock brain or an older Claude Code). */
async function showPlan() { const plan = await readPlan({ backend }); if (plan) console.log(describePlan(plan)); return plan; }
// Measured: the report costs 2-4x what the agents cost (Cost section of the README).
const studyParts = (usd) => ({ agents: [{ phase: "agents", usd: [usd, usd] }], report: [{ phase: "report", usd: [usd * 2, usd * 4] }] });

if (cmd === "check") { await requireSafe(); await showPlan(); console.log(`All set. ${allProfiles.length} personas, language "${project.language}", writes: ${project.writes}.`); }

else if (cmd === "profiles") {
  fs.mkdirSync(runsDir, { recursive: true });
  fs.writeFileSync(path.join(runsDir, "profiles.json"), JSON.stringify(allProfiles, null, 1));
  console.log(JSON.stringify(distribution(allProfiles), null, 1));
  const shown = allProfiles.slice(0, 20);
  for (const p of shown) console.log(`\n${p.id} ${p.name} (${p.age}) ${p.archetypeLabel} · ${p.lang} · ${p.device}${p.handmade ? " · written by hand" : ""}${p.a11y ? " · " + p.a11y.label : ""}${p.account ? " · account: " + p.account : ""}\n  goal: ${p.goal}\n  worries: ${p.concerns.join("; ")}${p.personality?.length ? `\n  personality: ${p.personality.map((t) => t.label).join(" + ")}` : ""}`);
  if (allProfiles.length > shown.length) console.log(`\n… and ${allProfiles.length - shown.length} more in ${path.join(runsDir, "profiles.json")}`);
}

else if (cmd === "pilot") {
  await requireSafe();
  const n = Number(opt("n", 6)), concurrency = Number(opt("concurrency", 3));
  const sample = pilotSample(allProfiles, n);
  const runDir = path.join(runsDir, `pilot-${stamp()}`);
  const plan = await showPlan();
  console.log(`Pilot: ${sample.length} agents (${sample.map((p) => p.id).join(", ")}), ${concurrency} at a time → ${runDir}`);
  const t0 = Date.now();
  try { await runFarm({ project, projectDir, profiles: sample, runDir, concurrency, maxSteps: Number(opt("steps", project.maxSteps)), model: project.model, budgetUsd: 2, plan }); } catch (e) { fail(String(e.message ?? e), 2); }
  const results = loadResults(runDir);
  const wall = (Date.now() - t0) / 1000;
  const sum = (f) => results.reduce((s, r) => s + f(r), 0);
  const avgDur = sum((r) => r.durationMs ?? 0) / results.length / 1000;
  const avgCost = sum((r) => r.usage?.cost ?? 0) / results.length;
  const avgIn = sum((r) => r.usage?.input ?? 0) / results.length, avgOut = sum((r) => r.usage?.output ?? 0) / results.length;
  const avgCalls = sum((r) => r.usage?.calls ?? 0) / results.length, avgSteps = sum((r) => r.steps?.length ?? 0) / results.length;
  const target = Number(opt("target", project.defaults.n));
  const minutes = (c) => Math.ceil((target * avgDur * 1.15) / c / 60);
  const est = {
    pilot: { agents: results.length, wall_seconds: Math.round(wall), avg_agent_seconds: Math.round(avgDur), avg_steps: +avgSteps.toFixed(1), avg_llm_calls: +avgCalls.toFixed(1), avg_input_tokens: Math.round(avgIn), avg_output_tokens: Math.round(avgOut), avg_cost_usd: +avgCost.toFixed(4), errors: results.filter((r) => /error|fail|fallo/.test(r.status)).map((r) => `${r.id}:${r.status}`) },
    projection_for: target, agents_cost_usd: +(avgCost * target).toFixed(2), input_tokens: Math.round(avgIn * target), output_tokens: Math.round(avgOut * target), llm_calls: Math.round(avgCalls * target),
    minutes: Object.fromEntries([4, 6, 8, 10].map((c) => [`${c} in parallel`, minutes(c)])),
    note: "NOT included: the final report (~11 calls to analysisModel). In measured runs it cost 2-4x what the agents cost (see the Cost section of the README). `report --no-llm` skips it.",
  };
  const parts = studyParts(avgCost * target), samples = plan ? planSamples(runsDir) : [];
  const share = { agents: estimatePlan(samples, plan?.type, parts.agents), agents_and_report: estimatePlan(samples, plan?.type, [...parts.agents, ...parts.report]) };
  if (share.agents) est.claude_plan = { type: plan.type, percent_low_high: share };
  fs.writeFileSync(path.join(runDir, "estimate.json"), JSON.stringify(est, null, 1));
  console.log(JSON.stringify(est, null, 1));
  if (share.agents) {
    const now = await readPlan({ backend }) ?? plan;
    console.log(["", ...describeEstimate(`${target} agents`, share.agents, now), ...describeEstimate(`${target} agents + report (rough)`, share.agents_and_report, now)].join("\n"));
  }
  console.log(`\nPilot saved in ${runDir}. Try the report on it:  node bin/farm.mjs report ${projectRef} --run ${path.basename(runDir)}`);
}

else if (cmd === "run") {
  await requireSafe();
  const n = Number(opt("n", project.defaults.n)), concurrency = Number(opt("concurrency", project.defaults.concurrency));
  const budget = Number(opt("budget", project.defaults.budgetUsd));
  const only = opt("only", null);
  let profiles = allProfiles.slice(0, n);
  if (typeof only === "string") profiles = allProfiles.filter((p) => only.split(",").includes(p.id));
  const runId = typeof opt("run", null) === "string" ? opt("run") : `run-${stamp()}`;
  const runDir = path.join(runsDir, runId);
  const plan = await showPlan();
  // Remind the user of the pilot's projection (if there is one) before spending anything.
  const pilots = fs.existsSync(runsDir) ? fs.readdirSync(runsDir).filter((d) => fs.existsSync(path.join(runsDir, d, "estimate.json"))).sort() : [];
  if (pilots.length && backend !== "mock") { const e = JSON.parse(fs.readFileSync(path.join(runsDir, pilots.at(-1), "estimate.json"), "utf8")); console.log(`Last pilot projected ~${(e.agents_cost_usd * profiles.length / e.projection_for).toFixed(2)} USD and ~${e.minutes["6 in parallel"] * profiles.length / e.projection_for | 0} min (6 in parallel) for ${profiles.length} agents.`);
    const parts = studyParts(e.agents_cost_usd * profiles.length / e.projection_for), samples = plan ? planSamples(runsDir) : [];
    for (const l of [...describeEstimate("These agents", estimatePlan(samples, plan?.type, parts.agents), plan), ...describeEstimate("Agents + report (rough)", estimatePlan(samples, plan?.type, [...parts.agents, ...parts.report]), plan)]) console.log(l); }
  else if (backend !== "mock") console.log("Tip: run a pilot first (node bin/farm.mjs pilot …) to get a cost and time estimate.");
  console.log(`Run ${runId}: ${profiles.length} agents, ${concurrency} at a time, budget ${budget} USD → ${runDir}`);
  let summary;
  try { summary = await runFarm({ project, projectDir, profiles, runDir, concurrency, maxSteps: Number(opt("steps", project.maxSteps)), model: project.model, budgetUsd: budget, plan }); } catch (e) { fail(String(e.message ?? e), 2); }
  console.log(JSON.stringify(summary, null, 1));
  console.log(`Next: node bin/farm.mjs report ${projectRef} --run ${runId}`);
}

else if (cmd === "report") {
  const { buildReport } = await import("../src/report.mjs");
  const runId = String(opt("run", ""));
  if (!runId) fail("Missing --run <id>");
  const runDir = path.join(runsDir, runId);
  const noLlm = opt("no-llm", false) === true;
  if (!noLlm) await requireBrain();
  const out = await buildReport({ project, projectDir, runDir, model: project.analysisModel, skipLlm: noLlm, plan: noLlm ? null : await showPlan() });
  console.log(`Report ready:\n  ${out.html}\n  ${out.md}\nAnalysis usage: ${totals.calls} calls, ${totals.costUsd.toFixed(3)} USD`);
}

else if (cmd === "stats") {
  const runs = history(runsDir);
  if (opt("json", false) === true) console.log(JSON.stringify(runs, null, 1));
  else {
    const md = renderHistory(project.name, runs, project.language);
    console.log(md);
    if (runs.length) { const f = path.join(runsDir, "historial.md"); fs.writeFileSync(f, md + "\n"); console.error(`\nSaved in ${f}`); }
  }
}

else if (cmd === "compare") {
  const [before, after] = ["before", "after"].map((k) => opt(k, null));
  if (typeof before !== "string" || typeof after !== "string") fail("Usage: node bin/farm.mjs compare <project> --before <run> --after <run>   (see the runs with: stats)");
  let c;
  try { c = compareRuns(path.join(runsDir, before), path.join(runsDir, after)); } catch (e) { fail(e.message); }
  if (opt("json", false) === true) console.log(JSON.stringify(c, null, 1));
  else {
    const md = renderComparison(project.name, c, project.language), f = path.join(runsDir, after, `comparacion-${before}.md`);
    fs.writeFileSync(f, md + "\n");
    console.log(md); console.error(`\nSaved in ${f}`);
  }
}
else fail(`Unknown command: ${cmd}\n\n${HELP}`);

async function requireBrain() {
  const res = checkBrain();
  for (const r of res) if (!r.ok) fail(`✘ ${r.text}`, 2);
}
