// End-to-end with the free "mock" brain: real browsers, real guard, real report, no tokens.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startDemoSite } from "./helpers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Async on purpose: the demo site runs in this same process and must keep answering while the farm runs.
const farm = (args, env) => new Promise((resolve) => execFile(process.execPath, [path.join(root, "bin/farm.mjs"), ...args], { encoding: "utf8", env: { ...process.env, FARM_BACKEND: "mock", ...env } }, (err, stdout, stderr) => resolve({ status: err ? err.code : 0, stdout, stderr })));

for (const language of ["en", "es"]) {
  test(`pilot + report end to end (${language})`, async () => {
    const site = await startDemoSite();
    const runs = fs.mkdtempSync(path.join(os.tmpdir(), "farm-runs-"));
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), "farm-demo-"));
    fs.cpSync(path.join(root, "examples/demo"), proj, { recursive: true });
    const cfgFile = path.join(proj, "project.json");
    fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, "utf8")), language, ownershipConfirmed: true }));
    const env = { FARM_BASE_URL: site.url, FARM_RUNS_DIR: runs };
    try {
      const check = await farm(["check", proj], env);
      assert.equal(check.status, 0, check.stdout + check.stderr);
      const run = await farm(["run", proj, "--n", "4", "--concurrency", "2", "--run", "t1"], env);
      assert.equal(run.status, 0, run.stdout + run.stderr);
      const rep = await farm(["report", proj, "--run", "t1"], env);
      assert.equal(rep.status, 0, rep.stdout + rep.stderr);
      const dir = path.join(runs, path.basename(proj), "t1", "informe");
      for (const f of ["informe.html", "informe.md", "hallazgos.csv", "agentes.csv", "datos.json"]) assert.ok(fs.existsSync(path.join(dir, f)), f);
      const md = fs.readFileSync(path.join(dir, "informe.md"), "utf8");
      assert.match(md, language === "en" ? /Usability analysis with 4 simulated people/ : /Análisis de usabilidad con 4 personas simuladas/);
      const data = JSON.parse(fs.readFileSync(path.join(dir, "datos.json"), "utf8"));
      assert.equal(data.agents, 4);
      assert.ok(data.mechanical.axe.some((v) => v.id === "image-alt"), "axe finds the planted missing alt");
      assert.equal((await site.stats()).writes, 0);
    } finally { await site.close(); }
  });
}

test("a new project with its own audience runs end to end, hand-written character first", async () => {
  const site = await startDemoSite();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "farm-new-"));
  const env = { FARM_RUNS_DIR: path.join(base, "runs") };
  try {
    const init = await farm(["init", "shop", "--dir", base, "--url", site.url, "--lang", "es", "--audience", "teens:2,seniors:1:fuera"], env);
    assert.equal(init.status, 0, init.stdout + init.stderr);
    const file = path.join(base, "shop", "project.json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), people: [{ name: "Marta", group: "teens", personality: ["impatient", "solo le interesan los videojuegos"] }] }));
    const run = await farm(["run", path.join(base, "shop"), "--n", "3", "--concurrency", "3", "--run", "t1"], env);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const rep = await farm(["report", path.join(base, "shop"), "--run", "t1"], env);
    assert.equal(rep.status, 0, rep.stdout + rep.stderr);
    const dir = path.join(base, "runs", "shop", "t1");
    const people = JSON.parse(fs.readFileSync(path.join(dir, "profiles.json"), "utf8"));
    assert.deepEqual([people.length, people[0].name], [3, "Marta"]);
    const md = fs.readFileSync(path.join(dir, "informe", "informe.md"), "utf8");
    assert.match(md, /### Personalidad/);
    assert.match(md, /Adolescentes/);
    const stats = JSON.parse((await farm(["stats", path.join(base, "shop"), "--json"], env)).stdout);
    assert.deepEqual([stats.length, stats[0].run, stats[0].agents, stats[0].backend], [1, "t1", 3, "mock"]);
    assert.ok(stats[0].minutes > 0 && stats[0].reportCost === 0 && stats[0].thinkingShare !== null);
    const cmp = await farm(["compare", path.join(base, "shop"), "--before", "t1", "--after", "t1"], env);
    assert.match(cmp.stdout, /Ya no aparecen \(0\)[\s\S]*las mismas 3 personas/, cmp.stderr);
  } finally { await site.close(); }
});

test("check refuses to start when the site is down", async () => {
  const r = await farm(["check", "demo"], { FARM_BASE_URL: "http://127.0.0.1:1" });
  assert.equal(r.status, 2);
  assert.match(r.stdout + r.stderr, /Pre-flight checks failed/);
});
