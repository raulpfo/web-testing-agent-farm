// Profile generator: combines a project's archetypes with names, ages, devices and accessibility needs using a fixed
// seed (same result every time). Nothing here is specific to a project.
//
// Two ways of deciding how many people of each kind there are:
//   count   (archetypes.mjs)               fixed numbers, in the order of the file
//   share   (project.json → "audience")    proportions of a total: any total gives a representative mix, and asking for more people
//                                          adds to the ones there were instead of changing them

const NAMES = {
  es: { first: ["Lucía", "Martín", "Carmen", "Pablo", "Sofía", "Álvaro", "Marta", "Javier", "Laura", "Daniel", "Elena", "Adrián", "Paula", "Sergio", "Irene", "Hugo", "Nuria", "Rubén", "Claudia", "Iván", "Rosa", "Manuel", "Pilar", "José Luis", "Amparo", "Joan", "Aitana", "Mateo", "Noelia", "Gonzalo", "Yolanda", "Fernando", "Beatriz", "Raquel", "Alberto", "Inés", "Cristina", "Tomás", "Silvia", "Víctor"],
    last: ["García", "Martínez", "López", "Sánchez", "Pérez", "Gómez", "Ruiz", "Hernández", "Díaz", "Moreno", "Navarro", "Torres", "Ferrer", "Soler", "Iglesias", "Vidal", "Castro", "Ortega", "Marín", "Blasco", "Serrano", "Molina", "Gil", "Prieto"] },
  en: { first: ["Emma", "Oliver", "Priya", "James", "Aisha", "Daniel", "Chloe", "Liam", "Sarah", "Michael", "Ananya", "Tom", "Hannah", "Rahul", "Grace"],
    last: ["Smith", "Taylor", "Patel", "Brown", "Khan", "Wilson", "Evans", "Johnson", "Singh", "Clarke", "Walker", "Nguyen"] },
  de: { first: ["Lukas", "Anna", "Jonas", "Lena", "Felix", "Marie", "Paul", "Sophie", "Elias", "Hannah", "Moritz", "Laura"],
    last: ["Müller", "Schmidt", "Schneider", "Fischer", "Weber", "Meyer", "Wagner", "Becker", "Hoffmann", "Koch"] },
  pt: { first: ["João", "Maria", "Pedro", "Ana", "Tiago", "Beatriz", "Rui", "Inês", "Miguel", "Carolina", "Lucas", "Fernanda"],
    last: ["Silva", "Santos", "Ferreira", "Pereira", "Oliveira", "Costa", "Rodrigues", "Martins", "Sousa", "Almeida"] },
  it: { first: ["Luca", "Giulia", "Marco", "Chiara", "Matteo", "Sara", "Andrea", "Francesca", "Davide", "Elena", "Alessandro", "Martina"],
    last: ["Rossi", "Russo", "Ferrari", "Esposito", "Bianchi", "Romano", "Colombo", "Ricci", "Marino", "Greco"] },
  fr: { first: ["Camille", "Louis", "Inès", "Hugo", "Léa", "Mathis", "Manon", "Julien", "Amina", "Théo", "Chloé", "Nicolas", "Sophie", "Karim"],
    last: ["Martin", "Bernard", "Dubois", "Moreau", "Laurent", "Lefebvre", "Girard", "Benali", "Diallo", "Fontaine", "Roussel"] },
};
// Country names are stored in Spanish (historical) and translated for the prompt by the language pack (src/i18n/*.mjs → countries).
const COUNTRIES = { es: ["España", "España", "España", "España", "México", "Colombia", "Argentina"], en: ["Reino Unido", "Estados Unidos", "India", "Irlanda"], fr: ["Francia", "Bélgica", "Francia", "Marruecos"],
  de: ["Alemania", "Alemania", "Austria", "Suiza"], pt: ["Portugal", "Portugal", "Brasil"], it: ["Italia", "Italia", "Suiza"] };
const LOCALES = { es: "es-ES", en: "en-GB", fr: "fr-FR", de: "de-DE", pt: "pt-PT", it: "it-IT" };
const TZ = { es: "Europe/Madrid", en: "Europe/London", fr: "Europe/Paris", de: "Europe/Berlin", pt: "Europe/Lisbon", it: "Europe/Rome" };

export const LANGUAGES = Object.keys(NAMES);

const DESKTOP_VIEWPORTS = [[1920, 1080], [1536, 864], [1440, 900], [1366, 768], [1280, 720]];
const MOBILE_DEVICES = ["iPhone 13", "Pixel 7", "iPhone SE", "Galaxy S9+", "iPhone 12 Pro Max"];
const TABLET_DEVICES = ["iPad (gen 7)", "iPad Mini"];

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const between = (r, [lo, hi]) => lo + Math.floor(r() * (hi - lo + 1));
function weighted(r, weights) {
  const entries = Object.entries(weights);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [k, w] of entries) { if ((x -= w) < 0) return k; }
  return entries[0][0];
}
function sample(r, arr, n) {
  const copy = [...arr];
  const out = [];
  while (out.length < n && copy.length) out.push(copy.splice(Math.floor(r() * copy.length), 1)[0]);
  return out;
}
/** Order of the groups for `total` people, spreading them by share (smooth weighted round-robin), so every prefix keeps the proportions. */
function spread(archetypes, total) {
  const sum = archetypes.reduce((s, a) => s + a.share, 0), credit = archetypes.map(() => 0), out = [];
  while (out.length < total && sum > 0) {
    let best = 0;
    archetypes.forEach((a, i) => { credit[i] += a.share; if (credit[i] > credit[best] + 1e-9) best = i; });
    credit[best] -= sum;
    out.push(archetypes[best]);
  }
  return out;
}
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; };
const clamp = (v, range) => (range ? Math.min(range[1], Math.max(range[0], v)) : v);
/** A personality also moves the numbers it contradicts: nobody is "impatient" with patience 5/5. */
function withTraits(p, traits, only = null) {
  const out = { ...p, personality: traits.map(({ id, label, note }) => ({ id, label, note })) };
  for (const t of traits) for (const k of ["tech", "patience"]) if (!only || only.has(k)) out[k] = clamp(out[k], t[k]);
  return out;
}
function withNeed(p, prof) {
  const out = { ...p, a11y: { mode: prof.mode, label: prof.label, note: prof.note, zoom: prof.zoom ?? 1, reducedMotion: !!prof.reducedMotion } };
  // Screen reader, keyboard and low vision use a desktop; tremor often goes with a phone or tablet.
  if (["screenreader", "keyboard", "lowvision", "lowvision400"].includes(prof.mode)) Object.assign(out, { device: "desktop", deviceName: "Desktop", viewport: p.viewport ?? { width: 1280, height: 720 }, network: "normal" });
  return out;
}
const slug = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "");

/**
 * `total` only matters for archetypes with `share`. `cast` = characters written by hand (src/audience.mjs), always first;
 * `tweaks` = { name: changes } for generated people; `a11yCatalog` = every accessibility need, for the hand-written ones.
 */
export function generateProfiles({ archetypes, a11yProfiles = [], seed = 20261220, testData = {}, total = 0, cast = [], tweaks = {}, a11yCatalog = [] }) {
  const emailDomain = testData.emailDomain ?? "example.com", password = testData.password ?? "Test-Password-2026!";
  const streams = (s) => ({ r: rng(s), rh: rng((s ^ 0x9e3779b1) >>> 0), rp: rng((s ^ 0x5bd1e995) >>> 0) }); // separate streams for habits and personality, so adding traits never reshuffles the people of an existing seed
  const shared = streams(seed);
  const r = shared.r;
  const used = new Set(cast.map((c) => c.name));
  const people = [];
  const bags = new Map();
  // Everybody in a group gets one trait of its pool, and none repeats until all have been used.
  const nextTrait = (a, rp) => { let bag = bags.get(a.id); if (!bag?.length) bags.set(a.id, (bag = sample(rp, a.personality, a.personality.length))); return bag.pop(); };

  const create = (a, { r, rh, rp }) => {
    const lang = weighted(r, a.langs);
    const pool = NAMES[lang];
    let name = a.name;
    for (let tries = 0; !name || (!a.name && used.has(name)); tries++) name = `${pick(r, pool.first)} ${pick(r, pool.last)}${tries > 50 ? " " + pick(r, pool.last) : ""}`;
    used.add(name);
    const device = weighted(r, a.devices);
    const mobile = device === "mobile";
    const tablet = !mobile && device === "desktop" && r() < 0.06 && !a.name;
    const age = between(r, a.age);
    const viewport = mobile ? null : tablet ? null : (() => { const [w, h] = pick(r, DESKTOP_VIEWPORTS); return { width: w, height: h }; })();
    const person = {
      archetype: a.id, archetypeLabel: a.label, group: a.group, fit: a.fit, _a11yOk: a.a11yOk,
      name, age, lang, country: pick(r, COUNTRIES[lang]), locale: LOCALES[lang], timezone: TZ[lang],
      device: tablet ? "tablet" : device, deviceName: mobile ? pick(r, MOBILE_DEVICES) : tablet ? pick(r, TABLET_DEVICES) : "Desktop", viewport,
      tech: between(r, a.tech), patience: between(r, a.patience),
      arrival: pick(r, a.arrival), goal: pick(r, a.goals), concerns: sample(r, a.concerns, 3),
      background: pick(r, a.background), quirk: pick(r, a.quirk),
      readsFinePrint: false,
      colorScheme: age < 30 && r() < 0.4 ? "dark" : "light",
      network: mobile && r() < 0.15 ? "slow3g" : "normal",
      a11y: null,
    };
    const traits = !a.personality?.length ? [] : a.name ? a.personality : [nextTrait(a, rp)]; // a character written by hand has them all
    // Most people never open the privacy policy or terms: only some do (sceptics, careful or technical profiles). Archetypes can set
    // `finePrint` (0-1, chance that this person reads the legal pages); the default depends on the technical level.
    person.readsFinePrint = rh() < Math.max(a.finePrint ?? (a.tech?.[1] >= 4 ? 0.25 : 0.05), ...traits.map((t) => t.finePrint ?? 0));
    return traits.length ? withTraits(person, traits) : person;
  };

  for (const c of cast) {
    const p = create(c, streams((seed ^ hash(c.name)) >>> 0));
    p.concerns = c.concerns; p._a11yOk = false; p.handmade = true;
    if (c.account) p.account = c.account;
    if (c.readsFinePrint !== undefined) p.readsFinePrint = c.readsFinePrint;
    const need = c.a11y && a11yCatalog.find((x) => x.mode === c.a11y);
    people.push(need ? withNeed(p, need) : p);
  }
  if (archetypes.some((a) => a.share !== undefined)) {
    const byGroup = new Map(archetypes.map((a) => [a, streams((seed ^ hash(a.id)) >>> 0)]));
    for (const a of spread(archetypes, total - people.length)) people.push(create(a, byGroup.get(a)));
  } else for (const a of archetypes) for (let i = 0; i < a.count; i++) people.push(create(a, shared));

  for (const p of people) {
    const { personality, ...t } = (!p.handmade && Object.hasOwn(tweaks, p.name) && tweaks[p.name]) || {};
    Object.assign(p, t, personality ? withTraits({ ...p, ...t }, personality, new Set(["tech", "patience"].filter((k) => t[k] === undefined))) : {});
  }

  // Cross-cutting accessibility assignment: only among archetypes that allow it, spread across groups.
  const eligible = people.map((p, i) => ({ p, i })).filter((x) => x.p._a11yOk);
  const shuffled = sample(r, eligible, eligible.length);
  const byGroupUsed = {};
  let cursor = 0;
  for (const prof of a11yProfiles) {
    for (let k = 0; k < prof.count; k++) {
      // Prefer groups that are still under-represented in accessibility.
      let best = -1, bestScore = 1e9;
      for (let j = cursor; j < shuffled.length; j++) {
        const x = shuffled[j];
        if (x.p.a11y) continue;
        const score = byGroupUsed[x.p.group] ?? 0;
        if (score < bestScore) { bestScore = score; best = j; }
      }
      if (best < 0) break;
      const x = shuffled[best];
      Object.assign(x.p, withNeed(x.p, prof));
      byGroupUsed[x.p.group] = (byGroupUsed[x.p.group] ?? 0) + 1;
    }
  }

  return people.map((p, n) => {
    const id = `a${String(n + 1).padStart(3, "0")}`;
    const { _a11yOk, ...rest } = p;
    return {
      id, ...rest,
      email: `${slug(p.name)}@${emailDomain}`, // example.com is reserved (RFC 2606): no real mailbox; the guard also never lets a send through
      password,
    };
  });
}

/** A small, varied sample for the pilot: covers groups, languages, mobile and accessibility modes. Generic: works with any archetypes. */
export function pilotSample(profiles, n = 6) {
  const picked = [];
  const take = (pred) => { const x = profiles.find((p) => !picked.includes(p) && pred(p)); if (x) picked.push(x); };
  for (const p of profiles.filter((p) => p.handmade)) take((x) => x === p); // whoever writes a character wants to see it in the pilot
  for (const acc of [...new Set(profiles.map((p) => p.account).filter(Boolean))]) take((p) => p.account === acc && !p.a11y); // one per logged-in account
  take((p) => p.a11y?.mode === "screenreader");
  const mainLang = Object.entries(profiles.reduce((m, p) => ((m[p.lang] = (m[p.lang] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1])[0]?.[0];
  for (const lang of [...new Set(profiles.map((p) => p.lang))].filter((l) => l !== mainLang)) take((p) => p.lang === lang); // one person per other language
  take((p) => p.device === "mobile");
  for (const g of [...new Set(profiles.map((p) => p.group))]) take((p) => p.group === g && !p.a11y); // one per group
  take((p) => p.a11y?.mode === "keyboard");
  for (const p of profiles) { if (picked.length >= n) break; if (!picked.includes(p)) picked.push(p); }
  return picked.slice(0, n);
}

export function distribution(profiles) {
  const count = (fn) => profiles.reduce((m, p) => { const k = fn(p); m[k] = (m[k] ?? 0) + 1; return m; }, {});
  const age = (p) => (p.age < 18 ? "<18" : p.age < 25 ? "18-24" : p.age < 40 ? "25-39" : p.age < 60 ? "40-59" : "60+");
  return {
    total: profiles.length,
    group: count((p) => p.group), fit: count((p) => p.fit), language: count((p) => p.lang), device: count((p) => p.device),
    age: count(age), ...(profiles.some((p) => p.personality?.length) ? { personality: count((p) => p.personality?.map((t) => t.label).join(" + ") || "none") } : {}), accessibility: count((p) => p.a11y?.mode ?? "none"),
  };
}
