// Usage metrics: what each run cost, how long it took and what it found (`farm stats`), and whether a change to the site
// made things better (`farm compare`). Everything is read from the run folders: no model calls, no browser.
//
// usage.json (in the run folder) has one entry per process that spent something: the agents, each resume, and each report.
import fs from "node:fs";
import path from "node:path";
import { loadResults } from "./runner.mjs";
import { getText } from "./i18n/index.mjs";
import { WINDOWS } from "./plan.mjs";

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const sum = (list, f) => list.reduce((s, x) => s + (f(x) || 0), 0);
const avg = (list) => (list.length ? sum(list, (x) => x) / list.length : null);
const score = (r, k) => { const v = r.verdict?.[k]; return v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v); };
const scores = (list, k) => list.map((r) => score(r, k)).filter((x) => x !== null);

export const abandoned = (r) => !!r.verdict?.abandono && !/^no\b/i.test(String(r.verdict.abandono));
export const isProblem = (f) => f.tipo !== "positivo" && f.tipo !== "idea";
const allFindings = (r) => [...(r.steps ?? []).flatMap((s) => s.findings ?? []), ...(r.finalFindings ?? [])];
const severe = (r) => allFindings(r).filter((f) => isProblem(f) && f.gravedad >= 3).length;

/** Adds what a process spent to the run's usage.json. `totals` comes from src/llm.mjs. */
export function recordUsage(runDir, { phase, backend = process.env.FARM_BACKEND || "claude-cli", model, seconds, concurrency, agents, totals, plan }) {
  const file = path.join(runDir, "usage.json");
  const list = readJson(file) ?? [];
  list.push({ phase, at: new Date().toISOString(), backend, model, seconds: Math.round(seconds), concurrency, agents, calls: totals.calls, input: totals.inputTokens + totals.cacheRead + totals.cacheWrite, output: totals.outputTokens, costUsd: totals.costUsd, errors: totals.errors, ...(plan ? { plan } : {}) });
  fs.writeFileSync(file, JSON.stringify(list, null, 1));
}

/** The numbers of one run, or null if it has no finished agents. Values that an old run did not save are null, never 0. */
export function summarizeRun(runDir) {
  const results = loadResults(runDir);
  if (!results.length) return null;
  const usage = readJson(path.join(runDir, "usage.json"));
  const of = (phase) => (usage ?? []).filter((u) => u.phase === phase);
  const agents = of("agents"), reports = of("report");
  const old = usage ? null : readJson(path.join(runDir, "run-summary.json"));
  const oldReport = usage ? null : readJson(path.join(runDir, "informe", "datos.json"))?.usage;
  const n = results.length;
  // usage.json also counts failed answers; the agents' own files survive a run that was killed. The larger one is the truth.
  const agentsCost = Math.max(sum(results, (r) => r.usage?.cost), sum(agents, (u) => u.costUsd), old?.llm?.costUsd ?? 0);
  const reportCost = reports.length ? sum(reports, (u) => u.costUsd) : oldReport?.costUsd ?? null;
  // % of the Claude plan: only if every part of the run was measured, otherwise the sum would look smaller than it was.
  const plan = Object.fromEntries(WINDOWS.map((w) => [w, usage?.length && usage.every((u) => u.plan?.[w]) ? { used: sum(usage, (u) => u.plan[w].used), err: sum(usage, (u) => u.plan[w].err) } : null]));
  const findings = results.flatMap(allFindings).filter(isProblem);
  const busy = sum(results, (r) => r.durationMs), thinking = results.every((r) => Number.isFinite(r.usage?.llmMs)) ? sum(results, (r) => r.usage.llmMs) : null;
  const verdicts = results.filter((r) => r.verdict);
  return {
    run: path.basename(runDir), date: results.map((r) => r.startedAt).filter(Boolean).sort()[0] ?? null,
    backend: agents.at(-1)?.backend ?? null, model: agents.at(-1)?.model ?? null, analysisModel: reports.at(-1)?.model ?? null,
    agents: n, ok: results.filter((r) => r.status === "ok" && r.verdict).length,
    minutes: agents.length ? sum(agents, (u) => u.seconds) / 60 : old ? old.wallSeconds / 60 : null,
    concurrency: agents.at(-1)?.concurrency ?? old?.concurrency ?? null,
    secondsPerAgent: busy / n / 1000, stepsPerAgent: sum(results, (r) => r.steps?.length) / n,
    thinkingShare: thinking === null || !busy ? null : thinking / busy,
    calls: sum(results, (r) => r.usage?.calls), tokens: sum(results, (r) => (r.usage?.input ?? 0) + (r.usage?.output ?? 0)),
    agentsCost, reportCost, totalCost: agentsCost + (reportCost ?? 0), plan,
    findings: findings.length, severe: findings.filter((f) => f.gravedad >= 3).length,
    volveria: avg(scores(results, "volveria")), recomendaria: avg(scores(results, "recomendaria")),
    entiende: verdicts.length ? verdicts.filter((r) => r.verdict.entendio_que_es === "si").length / verdicts.length : null,
    abandona: verdicts.length ? verdicts.filter(abandoned).length / verdicts.length : null,
  };
}

/** Every run of a project, oldest first. */
export function history(runsDir) {
  if (!fs.existsSync(runsDir)) return [];
  return fs.readdirSync(runsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => summarizeRun(path.join(runsDir, d.name))).filter(Boolean)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

// What the browser measured by itself, page by page: "path · problem". No opinion involved, so it is the most reliable part of a comparison.
// Each problem remembers on which kind of screen it was seen: something that only happens on phones is not fixed because this time only
// people on a computer opened that page.
function measured(results) {
  const pages = new Set(), checked = new Set(), problems = new Map();
  for (const r of results) {
    const screen = `${r.persona.device}${r.persona.a11y?.zoom > 1 ? `x${r.persona.a11y.zoom}` : ""}`;
    for (const s of r.steps ?? []) {
      pages.add(s.path);
      const seen = (kind) => checked.add(`${kind}|${s.path}|${screen}`);
      const add = (kind, id, text) => { const k = `${kind}|${s.path}|${id}`; if (!problems.has(k)) problems.set(k, { kind, path: s.path, text, screens: new Set() }); problems.get(k).screens.add(screen); };
      seen("browser");
      if (s.axe && !s.axe.some((v) => v.id === "axe-error")) { seen("axe"); for (const v of s.axe) add("axe", v.id, `${v.id}: ${v.help}`); }
      for (const c of [...(s.console ?? []), ...(s.pageErrors ?? [])]) add("browser", c.slice(0, 160), c.slice(0, 160));
      for (const c of s.failed ?? []) add("browser", c, c);
    }
  }
  return { pages, checked, problems };
}

/**
 * Before / after. Opinions are compared only between the SAME people in both runs (same name, age and group: that is what a fixed seed is
 * for), and measurements only on pages that both runs visited with the same kind of screen: otherwise a page nobody opened would look "fixed".
 */
export function compareRuns(beforeDir, afterDir) {
  const [a, b] = [beforeDir, afterDir].map((d) => { const r = loadResults(d); if (!r.length) throw new Error(`No results in ${d}`); return r; });
  const key = (r) => [r.persona.name, r.persona.age, r.persona.archetype].join("|");
  const later = new Map(b.filter((r) => r.verdict).map((r) => [key(r), r]));
  const pairs = a.filter((r) => r.verdict && later.has(key(r))).map((r) => [r, later.get(key(r))]);
  const numeric = (f, higherIsBetter = true) => {
    const vals = pairs.map(([x, y]) => [f(x), f(y)]).filter(([x, y]) => x !== null && y !== null);
    const up = vals.filter(([x, y]) => (higherIsBetter ? y > x : y < x)).length, down = vals.filter(([x, y]) => (higherIsBetter ? y < x : y > x)).length;
    return { before: avg(vals.map((v) => v[0])), after: avg(vals.map((v) => v[1])), better: up, worse: down, same: vals.length - up - down };
  };
  const people = {
    volveria: numeric((r) => score(r, "volveria")), recomendaria: numeric((r) => score(r, "recomendaria")),
    entiende: numeric((r) => (r.verdict.entendio_que_es === "si" ? 1 : 0)), abandona: numeric((r) => (abandoned(r) ? 1 : 0), false), graves: numeric(severe, false),
  };
  const ma = measured(a), mb = measured(b);
  const only = (x, y) => [...x.problems].filter(([k, p]) => !y.problems.has(k) && [...p.screens].some((scr) => y.checked.has(`${p.kind}|${p.path}|${scr}`))).map(([, { kind, path, text }]) => ({ kind, path, text }));
  const sa = summarizeRun(beforeDir), sb = summarizeRun(afterDir);
  return {
    before: sa, after: sb, pairs: pairs.length, onlyBefore: a.length - pairs.length, onlyAfter: b.length - pairs.length, people,
    fixed: only(ma, mb), appeared: only(mb, ma), remaining: [...ma.problems].filter(([k]) => mb.problems.has(k)).length,
    notCompared: [...new Set([...ma.pages, ...mb.pages])].filter((p) => !(ma.pages.has(p) && mb.pages.has(p))),
    changedSetup: ["backend", "model"].filter((k) => sa[k] && sb[k] && sa[k] !== sb[k]),
  };
}

// ───────────────────────── Markdown
const table = (head, rows) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.map((c) => String(c).replace(/\|/g, "/").replace(/\s+/g, " ")).join(" | ")} |`)].join("\n");
const formats = (lang) => {
  const M = getText(lang).metrics, dec = getText(lang).report.decimal;
  const num = (x, d = 1) => (x === null || x === undefined ? "–" : x.toFixed(d).replace(".", dec));
  return { M, num, pct: (x) => (x === null || x === undefined ? "–" : `${Math.round(x * 100)} %`) };
};

export function renderHistory(name, runs, lang) {
  const { M, num, pct } = formats(lang), H = M.history;
  if (!runs.length) return H.empty;
  const used = (p) => (!p ? "–" : p.used > p.err ? `${num(p.used)} %` : `< ${num(p.used + p.err)} %`);
  const real = runs.filter((r) => r.backend !== "mock");
  const rows = runs.map((r) => [r.run + (r.backend === "mock" ? ` (${H.mock})` : ""), r.date?.slice(0, 10) ?? "–", `${r.ok}/${r.agents}`, num(r.minutes), num(r.secondsPerAgent, 0), pct(r.thinkingShare), num(r.agentsCost, 2), num(r.reportCost, 2), num(r.totalCost, 2), used(r.plan.five_hour), used(r.plan.seven_day), r.findings, r.severe, num(r.volveria), num(r.recomendaria), pct(r.entiende), pct(r.abandona)]);
  const L = [`# ${H.title(name)}`, "", table(H.cols, rows), ""];
  if (real.length) {
    const total = sum(real, (r) => r.totalCost), withReport = real.filter((r) => r.reportCost !== null);
    L.push(H.total({ runs: real.length, agents: sum(real, (r) => r.agents), cost: num(total, 2), minutes: num(sum(real, (r) => r.minutes), 0) }));
    const c = sum(withReport, (r) => r.totalCost);
    if (c > 0) L.push(H.reportShare(pct(sum(withReport, (r) => r.reportCost) / c)));
    L.push("");
  }
  L.push(...H.notes.map((x) => `- ${x}`));
  return L.join("\n");
}

export function renderComparison(name, c, lang) {
  const { M, num, pct } = formats(lang), C = M.compare;
  const row = (label, k, f) => { const m = c.people[k]; return [label, f(m.before), f(m.after), m.better, m.worse, m.same]; };
  const list = (title, items) => [`### ${title} (${items.length})`, "", ...(items.length ? items.slice(0, 30).map((p) => `- \`${p.path}\` ${p.text}`) : [C.none]), ...(items.length > 30 ? [C.more(items.length - 30)] : []), ""];
  const L = [`# ${C.title(name, c.before.run, c.after.run)}`, ""];
  if (c.changedSetup.length) L.push(`> ${C.changedSetup}`, "");
  L.push(`## ${C.measured}`, "", C.measuredNote(c.remaining), "", ...list(C.fixed, c.fixed), ...list(C.appeared, c.appeared));
  if (c.notCompared.length) L.push(C.notCompared(c.notCompared.slice(0, 10).map((p) => `\`${p}\``).join(", ")), "");
  L.push(`## ${C.people(c.pairs)}`, "");
  if (!c.pairs) L.push(C.noPairs, "");
  else {
    L.push(table(C.cols, [row(C.rows.back, "volveria", num), row(C.rows.reco, "recomendaria", num), row(C.rows.gets, "entiende", pct), row(C.rows.leave, "abandona", pct), row(C.rows.severe, "graves", num)]), "");
    if (c.pairs < 10) L.push(C.few(c.pairs), "");
    if (c.onlyBefore || c.onlyAfter) L.push(C.unpaired(c.onlyBefore, c.onlyAfter), "");
  }
  L.push(C.noise);
  return L.join("\n");
}
