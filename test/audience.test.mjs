// Audience as data: groups by share, personalities, hand-written characters, tweaks and the library shared between projects.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "./helpers.mjs";
import { loadCatalog, resolveAudience, shareGroup } from "../src/audience.mjs";
import { generateProfiles, pilotSample } from "../src/profiles.mjs";
import { assignAccounts } from "../src/auth.mjs";
import { loadProject } from "../src/project.mjs";
import { TEXTS, getText } from "../src/i18n/index.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cat = loadCatalog();
const make = (cfg, total = 10, opts = {}) => {
  const project = { language: "es", ...cfg };
  const { archetypes, people, tweaks } = resolveAudience(project, cat);
  return generateProfiles({ archetypes, cast: people, tweaks, total, seed: 7, a11yCatalog: getText(project.language).a11yProfiles, ...opts });
};
const count = (list, f) => list.reduce((m, x) => ({ ...m, [f(x)]: (m[f(x)] ?? 0) + 1 }), {});
const tmpLib = (lib) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "farm-lib-")), "library.json"); if (lib) fs.writeFileSync(f, JSON.stringify(lib)); return f; };

test("every built-in group works on its own in every language", () => {
  for (const language of Object.keys(TEXTS)) for (const group of Object.keys(cat.population)) {
    const people = make({ language, audience: [group] }, 12);
    assert.equal(people.length, 12);
    for (const p of people) {
      const card = getText(language).agent.personaCard(p, {});
      assert.doesNotMatch(card, /undefined|\[object/, `${group}/${language}`);
      assert.ok(card.includes(p.personality[0].note));
    }
  }
});

test("shares are respected at any size, and asking for more people keeps the ones there were", () => {
  const cfg = { audience: [{ group: "teens", share: 4 }, { group: "parents", share: 2 }, { group: "seniors", share: 1, fit: "fuera" }] };
  assert.deepEqual(count(make(cfg, 7), (p) => p.group), { teens: 4, parents: 2, seniors: 1 });
  assert.deepEqual(count(make(cfg, 70), (p) => p.group), { teens: 40, parents: 20, seniors: 10 });
  assert.equal(new Set(make(cfg, 3).map((p) => p.group)).size >= 2, true, "even a tiny run is mixed");
  assert.deepEqual(make(cfg, 30).slice(0, 7), make(cfg, 7));
});

test("a group larger than its pool of names does not hang and names stay unique", () => {
  const people = make({ audience: [{ group: "teens", langs: { de: 1 } }] }, 400);
  assert.equal(new Set(people.map((p) => p.name)).size, 400);
});

test("personality: pool per group, ids or free text, and the numbers follow it", () => {
  const people = make({ audience: [{ group: "teens", patience: [5, 5], personality: ["impatient", "habla con muchas bromas"] }] }, 6);
  assert.deepEqual(count(people, (p) => p.personality[0].label), { Impaciente: 3, "habla con muchas bromas": 3 });
  assert.ok(people.every((p) => (p.personality[0].id === "impatient" ? p.patience <= 2 : p.patience === 5)));
  assert.ok(make({ personality: "blunt", audience: ["teens"] }, 4).every((p) => p.personality[0].id === "blunt"), "one for the whole project");
  assert.ok(make({ audience: [{ group: "teens", personality: [] }] }, 4).every((p) => !p.personality), "[] turns it off");
  assert.throws(() => make({ audience: [{ group: "teens", personality: "impatiant" }] }), /unknown personality "impatiant"/);
});

test("characters written by hand keep what was written, come first and are in the pilot", () => {
  const cfg = { audience: [{ group: "teens", share: 1 }], people: [
    { name: "Marta", group: "teens", age: 16, device: "mobile", tech: 4, personality: ["blunt", "odia los formularios"], goal: "encontrar un regalo", concerns: ["que tarde"], account: "customer" },
    { name: "Paco", age: 70, a11y: "screenreader" }] };
  const people = make(cfg, 8);
  const [marta, paco] = people;
  assert.equal(people.length, 8, "they count towards the total");
  assert.deepEqual([marta.name, marta.age, marta.device, marta.tech, marta.goal, marta.concerns, marta.personality.length, marta.group], ["Marta", 16, "mobile", 4, "encontrar un regalo", ["que tarde"], 2, "teens"]);
  assert.deepEqual([paco.age, paco.a11y.mode, paco.device, paco.archetypeLabel], [70, "screenreader", "desktop", "Personaje propio"]);
  assert.deepEqual(pilotSample(people, 2).map((p) => p.name), ["Marta", "Paco"]);
  const auth = { accounts: [{ id: "customer" }, { id: "admin" }] };
  assert.equal(assignAccounts(make(cfg, 8), { auth })[0].account, "customer");
  assert.throws(() => assignAccounts(make(cfg, 8), {}), /no such id/, "an account that does not exist is not ignored");
});

test("tweaks change one generated person and nobody else", () => {
  const cfg = { audience: ["seniors", "teens"] };
  const before = make(cfg, 6), who = before[2].name;
  const after = make({ ...cfg, tweaks: { [who]: { personality: "impatient", goal: "llamar por teléfono", tech: 5 } } }, 6);
  assert.deepEqual([after[2].goal, after[2].tech, after[2].personality[0].id, after[2].patience <= 2], ["llamar por teléfono", 5, "impatient", true]);
  assert.deepEqual(after.filter((_, i) => i !== 2), before.filter((_, i) => i !== 2));
});

test("mistakes are explained all at once", () => {
  assert.throws(() => make({ audience: [{ group: "teens", personalidad: "x" }, { group: "aliens" }, { id: "mine", label: "Mine", share: 0, age: 20 }], people: [{ age: 3 }], tweaks: { Ana: { name: "Eva" } } }),
    (e) => [/unknown field\(s\) personalidad/, /unknown population group "aliens"/, /"share" must be/, /"age" must be/, /people\[0\]: needs a "name"/, /tweaks\["Ana"\]: unknown field\(s\) name/].every((re) => re.test(e.message)));
});

test("a group shared from one project can be used in another one", async () => {
  const env = { FARM_LIBRARY: tmpLib({}) };
  const project = { language: "es", audience: [{ id: "gamers", group: "teens", label: "Jugones", goals: ["jugar ya"], share: 3, account: "vip" }] };
  shareGroup({ project, cat, id: "gamers", env });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "farm-other-"));
  fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ name: "Other", baseUrl: "http://localhost:1", language: "es", audience: ["gamers"] }));
  const { archetypes, project: other } = await loadProject(root, dir, env);
  assert.deepEqual([archetypes[0].label, archetypes[0].goals, archetypes[0].age, archetypes[0].share, archetypes[0].account], ["Jugones", ["jugar ya"], [13, 17], 1, undefined]);
  assert.equal(other.groups.gamers, "Jugones");
  assert.throws(() => shareGroup({ project, cat: loadCatalog({ env }), id: "gamers", env }), /already has a group "gamers"/);
  assert.throws(() => shareGroup({ project: { audience: ["teens"] }, cat, id: "teens", env }), /already has a group "teens" \(built-in\)/);
});

test("library defaults: the project wins, and a library can never relax the safety of a project", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "farm-def-"));
  fs.writeFileSync(path.join(dir, "team.json"), JSON.stringify({ defaults: { maxSteps: 9 }, personalities: { grumpy: { label: "Gruñona", note: "Todo te molesta." } } }));
  fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ name: "T", baseUrl: "http://localhost:1", library: "team.json", audience: [{ group: "teens", personality: "grumpy" }], defaults: { n: 5 } }));
  const env = { FARM_LIBRARY: tmpLib({ defaults: { language: "es", maxSteps: 7, defaults: { n: 50, concurrency: 2 } } }) };
  const { project, archetypes } = await loadProject(root, dir, env);
  assert.deepEqual([project.language, project.maxSteps, project.defaults.n, project.defaults.concurrency, project.defaults.budgetUsd], ["es", 9, 5, 2, 5]);
  assert.equal(archetypes[0].personality[0].label, "Gruñona");
  for (const key of ["ownershipConfirmed", "writes", "allowedOrigins", "auth", "baseUrl"]) await assert.rejects(loadProject(root, dir, { FARM_LIBRARY: tmpLib({ defaults: { [key]: true } }) }), /cannot set/, key);
  await assert.rejects(loadProject(root, dir, { FARM_LIBRARY: "/nowhere/library.json" }), /does not exist/);
});
