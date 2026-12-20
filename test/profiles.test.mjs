import test from "node:test";
import assert from "node:assert/strict";
import { generateProfiles, pilotSample } from "../src/profiles.mjs";
import { loadProject, defaultA11yProfiles } from "../src/project.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("profiles are reproducible and match the archetype counts", async () => {
  const { project, archetypes, a11yProfiles } = await loadProject(root, "demo");
  const a = generateProfiles({ archetypes, a11yProfiles, seed: 1, testData: project.testData });
  const b = generateProfiles({ archetypes, a11yProfiles, seed: 1, testData: project.testData });
  const c = generateProfiles({ archetypes, a11yProfiles, seed: 2, testData: project.testData });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.map((p) => p.name), c.map((p) => p.name));
  assert.equal(a.length, archetypes.reduce((s, x) => s + x.count, 0));
  assert.equal(new Set(a.map((p) => p.name)).size, a.length, "names are unique");
  assert.ok(a.every((p) => p.email.endsWith("@example.com")), "test emails use the reserved example.com domain");
});

test("accessibility needs follow project.json counts", async () => {
  const { project, archetypes, a11yProfiles } = await loadProject(root, "demo");
  const people = generateProfiles({ archetypes, a11yProfiles, seed: 1 });
  const byMode = {};
  for (const p of people) if (p.a11y) byMode[p.a11y.mode] = (byMode[p.a11y.mode] ?? 0) + 1;
  assert.deepEqual(byMode, project.a11y);
  assert.equal(defaultA11yProfiles({ language: "es", a11y: { keyboard: 2 } })[0].label, "Solo teclado");
});

test("pilot sample covers different groups and respects n", async () => {
  const { project, archetypes, a11yProfiles } = await loadProject(root, "demo");
  const people = generateProfiles({ archetypes, a11yProfiles, seed: 1 });
  const s = pilotSample(people, 5);
  assert.equal(s.length, 5);
  assert.ok(new Set(s.map((p) => p.group)).size >= 3);
});
