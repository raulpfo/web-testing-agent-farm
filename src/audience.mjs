// Who visits the site, described as data (project.json) instead of code:
//
//   "audience":    population groups, picked from the catalog by id or written inline, each with its share of the people
//   "personality": pool of traits for everybody; a group can have its own
//   "people":      characters written by hand, always included first
//   "tweaks":      changes to a generated person, by name
//
// The catalog = built-in groups and traits (src/catalog.mjs) + your own library (FARM_LIBRARY, default
// ~/.web-testing-agent-farm/library.json, valid for all your projects) + the "library" file(s) a project points to (to share with a team).
// Later ones win. A library file is { "population": {id: group}, "personalities": {id: trait}, "defaults": {project.json fields} }.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PERSONALITIES, POPULATION } from "./catalog.mjs";
import { LANGUAGES } from "./profiles.mjs";
import { getText } from "./i18n/index.mjs";

// Preferences that make sense for every project. Addresses, permissions, accounts and write rules are deliberately NOT here:
// a file outside the project must not be able to relax its safety.
const LIBRARY_DEFAULTS = ["language", "mainLanguage", "model", "analysisModel", "maxSteps", "defaults", "pricing", "a11y", "personality", "focus"];
const FITS = ["primario", "secundario", "fuera"];
const TEXTS = ["arrival", "goals", "concerns", "background", "quirk"];
const GROUP_KEYS = ["id", "group", "label", "share", "fit", "age", "langs", "devices", "tech", "patience", "finePrint", "a11yOk", "account", "personality", ...TEXTS];
const TWEAK_KEYS = ["personality", "arrival", "goal", "concerns", "background", "quirk", "tech", "patience"];
const PERSON_KEYS = ["name", "group", "label", "fit", "age", "lang", "device", "a11y", "account", "readsFinePrint", ...TWEAK_KEYS];

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const listOf = (v) => (v === undefined ? undefined : [].concat(v));
/** A text can be plain (one language) or { en: …, es: … }. */
const loc = (v, lang) => (isObj(v) ? v[lang] ?? v.en ?? Object.values(v)[0] : v);
const homePath = (p, env) => p.replace(/^~(?=$|\/)/, env.HOME ?? os.homedir());

export const userLibraryFile = (env = process.env) => (env.FARM_LIBRARY ? path.resolve(homePath(env.FARM_LIBRARY, env)) : path.join(env.HOME ?? os.homedir(), ".web-testing-agent-farm", "library.json"));

function readLibrary(file) {
  let lib;
  try { lib = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { throw new Error(`Cannot read the library ${file}: ${e.message}`); }
  const unknown = Object.keys(lib).filter((k) => !["population", "personalities", "defaults"].includes(k));
  if (unknown.length) throw new Error(`Library ${file}: unknown field(s) ${unknown.join(", ")} (use "population", "personalities", "defaults").`);
  const bad = Object.keys(lib.defaults ?? {}).filter((k) => !LIBRARY_DEFAULTS.includes(k));
  if (bad.length) throw new Error(`Library ${file}: "defaults" cannot set ${bad.join(", ")}; those belong to each project. Allowed: ${LIBRARY_DEFAULTS.join(", ")}.`);
  return lib;
}

/** Built-in catalog + the user's library + the project's own library files. */
export function loadCatalog({ library, projectDir = ".", env = process.env } = {}) {
  const cat = { population: {}, personalities: {}, defaults: {}, source: {} };
  const add = (lib, source) => {
    for (const kind of ["population", "personalities"]) for (const [id, v] of Object.entries(lib[kind] ?? {})) { cat[kind][id] = v; cat.source[`${kind}/${id}`] = source; }
    Object.assign(cat.defaults, lib.defaults, lib.defaults?.defaults ? { defaults: { ...cat.defaults.defaults, ...lib.defaults.defaults } } : {});
  };
  add({ population: POPULATION, personalities: PERSONALITIES }, "built-in");
  const mine = userLibraryFile(env);
  if (fs.existsSync(mine)) add(readLibrary(mine), mine);
  else if (env.FARM_LIBRARY) throw new Error(`FARM_LIBRARY points to ${mine}, which does not exist.`);
  for (const f of listOf(library) ?? []) { const file = path.resolve(projectDir, homePath(f, env)); add(readLibrary(file), file); }
  return cat;
}

/** Turns ids and free text into traits. A single word must be an id of the catalog (so typos are caught); anything with spaces is free text. */
function resolveTraits(value, cat, lang, where, errs) {
  return (listOf(value) ?? []).map((v) => {
    const s = String(v).trim();
    const t = cat.personalities[s];
    if (t) return { id: s, label: loc(t.label, lang) ?? s, note: loc(t.note, lang) ?? "", patience: t.patience, tech: t.tech, finePrint: t.finePrint };
    if (/\s/.test(s)) return { id: null, label: s.length > 40 ? s.slice(0, 39) + "…" : s, note: s.slice(0, 400) };
    errs.push(`${where}: unknown personality "${s}". Use one of ${Object.keys(cat.personalities).join(", ")}, or describe it in a sentence.`);
    return null;
  }).filter(Boolean);
}

const isRange = (v, lo, hi) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) && v[0] <= v[1] && v[0] >= lo && v[1] <= hi;
const isWeights = (v, keys) => isObj(v) && Object.keys(v).length > 0 && Object.entries(v).every(([k, w]) => keys.includes(k) && w >= 0) && Object.values(v).some((w) => w > 0);
const unknownKeys = (o, allowed, where, errs) => { const u = Object.keys(o).filter((k) => !allowed.includes(k)); if (u.length) errs.push(`${where}: unknown field(s) ${u.join(", ")}. Allowed: ${allowed.join(", ")}.`); };

/**
 * Resolves the project's audience into what the generator needs: { archetypes, people, tweaks, groups }.
 * `archetypes` comes from archetypes.mjs when the project uses that file instead of "audience".
 */
export function resolveAudience(project, cat, archetypes = null) {
  const errs = [];
  const T = getText(project.language);
  const lang = T.code;
  const main = LANGUAGES.includes(project.mainLanguage ?? project.language) ? project.mainLanguage ?? project.language : "en";
  const groups = {};

  const build = (entry, where) => {
    const base = entry.group === undefined ? {} : cat.population[entry.group];
    if (!base) { errs.push(`${where}: unknown population group "${entry.group}". Available: ${Object.keys(cat.population).join(", ")}. For a new one, give it an "id" and a "label".`); return null; }
    const id = entry.id ?? entry.group;
    if (!id) { errs.push(`${where}: needs "group" (an id of the catalog) or "id" + "label" (a group of your own).`); return null; }
    const def = (k, fallback) => entry[k] ?? base[k] ?? fallback;
    const langs = def("langs", { [main]: 1 });
    const a = {
      id, group: id, label: loc(def("label", id), lang), fit: def("fit", "primario"), share: entry.share ?? 1,
      age: def("age", [18, 65]), langs: langs === "other" ? Object.fromEntries(LANGUAGES.filter((l) => l !== main).map((l) => [l, 1])) : langs,
      devices: def("devices", { mobile: 0.6, desktop: 0.4 }), tech: def("tech", [2, 4]), patience: def("patience", [2, 4]),
      finePrint: def("finePrint"), a11yOk: def("a11yOk", true), account: entry.account,
      personality: resolveTraits(entry.personality ?? project.personality ?? base.personality, cat, lang, where, errs),
    };
    const own = { ...POPULATION["young-adults"], ...base }; // neutral texts for whatever an inline group leaves out
    for (const k of TEXTS) {
      const v = listOf(loc(entry[k] ?? (k === "goals" ? project.goals : undefined) ?? own[k], lang));
      if (!v?.length || v.some((x) => typeof x !== "string" || !x.trim())) errs.push(`${where}: "${k}" must be a text or a non-empty list of texts.`);
      a[k] = v;
    }
    if (!FITS.includes(a.fit)) errs.push(`${where}: "fit" must be ${FITS.join(", ")}.`);
    if (!(a.share > 0 && Number.isFinite(a.share))) errs.push(`${where}: "share" must be a number above 0.`);
    if (!isRange(a.age, 5, 110)) errs.push(`${where}: "age" must be a range like [18, 35].`);
    for (const k of ["tech", "patience"]) if (!isRange(a[k], 1, 5)) errs.push(`${where}: "${k}" must be a range between 1 and 5, like [2, 4].`);
    if (!isWeights(a.langs, LANGUAGES)) errs.push(`${where}: "langs" must give weights to languages among ${LANGUAGES.join(", ")}.`);
    if (!isWeights(a.devices, ["mobile", "desktop"])) errs.push(`${where}: "devices" must give weights to mobile and/or desktop.`);
    return a;
  };

  // ── groups
  let out = archetypes;
  if (project.audience !== undefined) {
    if (!Array.isArray(project.audience) || !project.audience.length) errs.push('"audience" must be a non-empty list of groups.');
    else {
      const seen = new Set();
      out = project.audience.map((e, i) => {
        const entry = typeof e === "string" ? { group: e } : e;
        const where = `audience[${i}]`;
        if (!isObj(entry)) { errs.push(`${where}: must be a group id or an object.`); return null; }
        unknownKeys(entry, GROUP_KEYS, where, errs);
        const a = build(entry, where);
        if (!a) return null;
        if (seen.has(a.id)) errs.push(`${where}: "${a.id}" is repeated (give one of them its own "id").`);
        seen.add(a.id); groups[a.id] = a.label;
        return a;
      }).filter(Boolean);
    }
  } else if (out) {
    out = out.map((a) => { const pool = a.personality ?? project.personality; return pool === undefined ? a : { ...a, personality: resolveTraits(pool, cat, lang, `archetype "${a.id}"`, errs) }; });
  }

  // ── characters written by hand: one exact archetype each
  if (project.people !== undefined && !Array.isArray(project.people)) errs.push('"people" must be a list.');
  const names = new Set();
  const people = (Array.isArray(project.people) ? project.people : []).map((p, i) => {
    const where = `people[${i}]`;
    if (!isObj(p) || typeof p.name !== "string" || !p.name.trim()) { errs.push(`${where}: needs a "name".`); return null; }
    unknownKeys(p, PERSON_KEYS, where, errs);
    if (names.has(p.name)) errs.push(`${where}: "${p.name}" is repeated.`);
    names.add(p.name);
    const inAudience = out?.find((a) => a.id === p.group);
    if (p.device !== undefined && !["mobile", "desktop"].includes(p.device)) errs.push(`${where}: "device" must be mobile or desktop.`);
    if (p.a11y !== undefined && !T.a11yProfiles.some((x) => x.mode === p.a11y)) errs.push(`${where}: unknown "a11y" need "${p.a11y}". Use one of ${T.a11yProfiles.map((x) => x.mode).join(", ")}.`);
    const one = (v) => (v === undefined ? undefined : [v, v]);
    const own = { label: p.label, fit: p.fit, age: one(p.age), langs: p.lang && { [p.lang]: 1 }, devices: p.device && { [p.device]: 1 }, tech: one(p.tech), patience: one(p.patience), account: p.account,
      personality: p.personality, arrival: p.arrival, goals: p.goal, concerns: p.concerns, background: p.background, quirk: p.quirk };
    for (const k of Object.keys(own)) if (own[k] === undefined) delete own[k];
    let a;
    if (inAudience) {
      // Same checks as any group, on top of the group this character belongs to.
      const { group, ...rest } = inAudience;
      a = build({ ...rest, personality: [], ...own, share: 1 }, where);
      if (a) a.group = group;
    } else a = build({ personality: [], ...own, id: p.group ?? "custom", label: p.label ?? (p.group ? undefined : T.agent.customPerson), group: p.group }, where);
    if (!a) return null;
    groups[a.group] ??= a.label;
    return { ...a, name: p.name.trim(), a11y: p.a11y, readsFinePrint: p.readsFinePrint };
  }).filter(Boolean);

  // ── changes to generated people
  const tweaks = {};
  if (project.tweaks !== undefined && !isObj(project.tweaks)) errs.push('"tweaks" must be an object: { "Name Surname": { … } }.');
  else for (const [name, t] of Object.entries(project.tweaks ?? {})) {
    const where = `tweaks["${name}"]`;
    if (!isObj(t)) { errs.push(`${where}: must be an object.`); continue; }
    unknownKeys(t, TWEAK_KEYS, where, errs);
    for (const k of ["tech", "patience"]) if (t[k] !== undefined && !(t[k] >= 1 && t[k] <= 5)) errs.push(`${where}: "${k}" must be between 1 and 5.`);
    tweaks[name] = { ...t, ...(t.concerns !== undefined ? { concerns: listOf(t.concerns) } : {}), ...(t.personality !== undefined ? { personality: resolveTraits(t.personality, cat, lang, where, errs) } : {}) };
  }

  if (errs.length) throw new Error("Invalid audience in project.json:\n- " + errs.join("\n- "));
  return { archetypes: out ?? [], people, tweaks, groups };
}

/** `farm share`: copies a group of a project into the user's library, so that every project can use it by id. */
export function shareGroup({ project, cat, id, force = false, env = process.env }) {
  const entry = (project.audience ?? []).map((e) => (typeof e === "string" ? { group: e } : e)).find((e) => (e.id ?? e.group) === id);
  if (!entry) throw new Error(`"${id}" is not in the "audience" of this project.`);
  if (cat.population[id] && !force) throw new Error(`The catalog already has a group "${id}" (${cat.source[`population/${id}`]}). Give yours another "id", or use --force to replace it in your library.`);
  const lang = getText(project.language).code;
  const { id: _id, group, share, account, ...own } = entry; // the share and the test account belong to the project
  for (const k of ["label", ...TEXTS]) if (own[k] !== undefined && !isObj(own[k])) own[k] = { [lang]: own[k] };
  const file = userLibraryFile(env);
  const lib = fs.existsSync(file) ? readLibrary(file) : {};
  (lib.population ??= {})[id] = { ...(group ? cat.population[group] : {}), ...own };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(lib, null, 2) + "\n");
  return file;
}
