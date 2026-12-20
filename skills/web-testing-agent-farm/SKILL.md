---
name: web-testing-agent-farm
description: Test a website that is still in development by running a farm of simulated people (personas with different ages, languages, devices and accessibility needs) that browse it with Playwright, then produce a prioritised UX, accessibility and trust report. Use when the user wants to "test my web with agents / simulated users", find usability or accessibility problems, see how different kinds of visitors react to their site, or run a pilot of N agents against localhost or a staging site they own.
---

# Web Testing Agent Farm

Simulated people browse the user's site in real browsers (Playwright), each in character, and a final analysis merges their findings into one prioritised report (HTML + Markdown + CSV + screenshots). Everything is driven by the `farm.mjs` command line that ships with this skill.

## 0. Find the farm and get it ready

The farm's root folder is **two levels above this skill's base directory** (`<root>/skills/web-testing-agent-farm`). The skill may be reached through a symlink, so resolve it:

```bash
FARM_ROOT="$(cd "<this skill's base directory>/../.." && pwd -P)"
```

The skill's base directory is stated when the skill loads; resolve symlinks with `realpath` first if in doubt. Then, once:

```bash
cd "$FARM_ROOT" && [ -d node_modules ] || npm install
npx --prefix "$FARM_ROOT" playwright install chromium
```

Never write the user's projects or run results inside `$FARM_ROOT`: a plugin update replaces that folder. They live in the **user's own repo** (below).

## 1. Safety first (do this before anything else)

- Only test sites the user **owns or may test**: normally `localhost` / a dev server. The farm refuses non-local addresses unless the project sets `"ownershipConfirmed": true`; only set it if the user tells you the site is theirs.
- Never point it at production data. If the site has a database, add a `preflight` check that the dev database is the one configured (see `docs/CONFIG.md`), and never print secrets.
- Writes (sign-up, payments, email…) are **simulated by default**: keep it that way unless the user explicitly asks otherwise.
- With the default brain, the text of every page the agents see goes to the model provider. Say so if the site might show real customer data.
- Do not edit the user's site code unless they ask. The findings are hypotheses: verify serious ones on the site before proposing a fix.

## 2. Create the project in the user's repo

```bash
node "$FARM_ROOT/bin/farm.mjs" init <short-name> --dir ./agent-farm
```

This creates `./agent-farm/<short-name>/` with `project.json` and `archetypes.mjs`. Keep results in the same place: `export FARM_RUNS_DIR="$PWD/agent-farm/runs"` for every farm command (suggest adding `agent-farm/runs/` to `.gitignore`).

Fill it in by **reading the user's project** (README, routes, package.json, copy on the pages) and asking only what you cannot infer:

- `name`, `baseUrl` (e.g. `http://localhost:3000`, check the dev server is running), `language` of the report (`en` or `es`).
- `visitorIntro`: what a visitor knows on arrival, kept vague. `productContext`: what the product is and its declared audience.
- Who visits: edit `archetypes.mjs` for this product (groups, ages, languages, devices, goals, worries, quirks). Include some people **outside** the target audience (`fit: "fuera"`) and a sceptic. The text lists are written in the project's language.
- `groups` (readable group names), `a11y` counts (e.g. `{ "screenreader": 1, "keyboard": 1, "lowvision": 1, "motor": 1 }`), `milestones` for the funnel (pricing seen, sign-up opened, form submitted…), `simulate` rules for the forms the site really has, `hideSelectors` for dev overlays.
- Start small: **10–15 people** total for a first run. Full reference: `$FARM_ROOT/docs/CONFIG.md`.

## 3. Check, preview, pilot

```bash
node "$FARM_ROOT/bin/farm.mjs" check   ./agent-farm/<short-name>   # server up, brain available, preflight
node "$FARM_ROOT/bin/farm.mjs" profiles ./agent-farm/<short-name>  # preview the personas (free)
node "$FARM_ROOT/bin/farm.mjs" pilot   ./agent-farm/<short-name> --n 4   # real, small; prints a projection
```

The default brain is `claude -p` with the Claude the user is already logged into: no key needed, and it counts against their usage like any other Claude use. `FARM_BACKEND=mock` runs the whole pipeline for free with canned answers (useful to verify the setup); `FARM_BACKEND=anthropic-api` needs their own key and prices (see the README).

## 4. Cost: always tell the user before spending

Report the pilot's projection (USD, tokens, minutes) and **ask for a go-ahead before the full run**. Rough measured guide (default models): ~0.007 USD and 1–2 min per agent; the final analysis report is the bigger item (2.4 USD for 100 agents, 0.2–0.6 USD for 2–6). `report --no-llm` gives the statistics and screenshots for free. See the README's Cost section.

## 5. Run and report

```bash
node "$FARM_ROOT/bin/farm.mjs" run    ./agent-farm/<short-name> --n 12 --concurrency 4 --budget 2 --run first
node "$FARM_ROOT/bin/farm.mjs" report ./agent-farm/<short-name> --run first
```

A run can be resumed with the same `--run`, and stopped by creating a `STOP` file in its run folder. Reports land in `$FARM_RUNS_DIR/<short-name>/<run>/informe/` (`informe.html`, `informe.md`, `hallazgos.csv`, `agentes.csv`, `datos.json`).

## 6. Hand the results back

Open or send `informe.html`, and summarise for the user: the verdict, the P0/P1 priorities with their reach (how many people, which types), the quick wins, and what works. Then **verify the top findings in the real site** before suggesting code changes, and offer to fix them. Say plainly what the study cannot tell: the people are simulated, so it finds failures and confusion fast but does not measure real purchase intent or replace tests with real users.
