---
name: web-testing-agent-farm
description: Test a website that is still in development by first interviewing the user (audience, review focus, where the app is exposed, test accounts and keys, number of agents and parallelism), then running a farm of simulated people (personas with different ages, languages, devices and accessibility needs) that browse it with Playwright, then produce a prioritised UX, accessibility and trust report. Use when the user wants to "test my web with agents / simulated users", find usability or accessibility problems, see how different kinds of visitors react to their site, see what past runs cost or whether a fix improved things, run a pilot of N agents against localhost or a staging site they own, choose target population groups for a site, or give the simulated visitors a personality. Reusable: it remembers each project's setup and shares groups between projects.
---

# Web Testing Agent Farm

Simulated people browse the user's site in real browsers (Playwright), each in character, and a final analysis merges their findings into one prioritised report (HTML + Markdown + CSV + screenshots). Everything is driven by the `farm.mjs` command line that ships with this skill.

## ⚠ First thing, always: the interview (section 1)

When this skill is invoked, **your first action is to ask the opening questions of section 1**, before installing anything, creating files or running any farm command. Do not start from the user's request alone ("test my site") and fill in defaults silently: the user must get to answer at least **how many agents and how many at once**, **whether the agents may log in (and with which test account)**, **who the visitors are**, **where the app runs** and **what they most want reviewed**. If the question tool `AskUserQuestion` is available, use it (up to 4 questions per call, with the recommended option first); otherwise one message in the user's language. Only skip a question when the user already answered it in this conversation. If you notice you have already created `agent-farm/` or run a command without asking, stop, say so, and ask now.

### Has the farm been used before?

Asking comes first, but look before you ask, so the user never repeats an answer (reading files is fine at this point):

- **This repo already has `./agent-farm/<name>/project.json`** → do not start over. Show its setup in a few lines (audience with shares, personalities, hand-written characters, URL, accounts, N and concurrency) and ask what to change. **Still confirm N, concurrency and whether the agents may log in**, with the saved values as the recommended option. Then go to section 4.
- **The user has a library** (`~/.web-testing-agent-farm/library.json`, or `FARM_LIBRARY`) → offer its groups and personalities next to the built-in ones, and do not ask for what its `defaults` already answer (language, models, budget…); just mention it.
- Otherwise it is a first time: do the whole interview.

## 0. Find the farm and get it ready (after the interview)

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

## 1. Ask the opening questions (before creating anything)

Before touching files, run a short interview so the farm is built for *this* product and not a generic one. First read what you can (README, routes, package.json, copy on the pages, an existing `.env.example`) and **pre-fill the answers you can infer**; then ask the user, **in the user's own language and in one message** (not one question per turn), only what is still open. Offer concrete options and a recommended default for each, so the user can answer with "the defaults" if they want.

**A. Audience: who visits the app?**
- **Which population groups is the site for?** Do not leave the user with a blank page: read the site first and **propose 3-5 groups with a one-line reason each and their share** ("teens 40 %: the copy talks about homework"), then let them add, remove or reweight (a multi-select question works well). List what exists with `catalog` (section 3): teens, students, young-adults, parents, professionals, small-business, seniors, low-tech, newcomers (another language) and skeptics, plus the user's own library. If they name a group that is not there ("nurses", "padel players"), write it inline.
- Always suggest **one group outside the target** (`fit: "fuera"`) and **a few skeptics**: they show whether the site explains who it is for and whether it gives trust. Say if the groups the user names do not match what the site says; that mismatch is already a finding.
- **What personality should the bots have?** Every group comes with a mix that suits it, so the default is "leave it as it is". Offer the choice: traits from the catalog (impatient, curious, distrustful, enthusiastic, insecure, perfectionist, thrifty, distracted, blunt, methodical) for everybody or for one group, or a sentence of their own ("makes jokes about everything, hates forms").
- **Does the user have someone specific in mind?** ("my aunt Paqui, 68, only uses WhatsApp"). Write them as `people`; they always take part, also in the pilot. Do not use the full name or identifying details of a real person.
- Which accessibility needs matter (screen reader, keyboard only, low vision, motor, dyslexia…). If unsure, recommend 1 each of the first four.
- The main goal of a visit (sign up, buy, find information, contact…): it becomes `goals` and the funnel `milestones`.
- **What should the review focus on?** By default every agent lives the site like a real visitor and judges four things: the **design of the components** (hierarchy, consistency, readability, feedback), **accessibility**, whether **the product and the pages are understood**, and whether it gives **trust and safety**. Ask if there is something specific (a new form, the pricing page, "does it feel like it is for teenagers?", "is it too serious?") and put it in `focus`.
- **Who actually reads the legal pages?** Real visitors almost never open the privacy policy or the terms, so the farm does not send everyone there: only people with `finePrint` (skeptics high, everyone else low) read them, and the rest just react to what a form asks for. Do not ask the user to approve every legal check; only ask if they want a legal-heavy audience (e.g. a bank, health data) and then raise `finePrint` on those groups.
→ Feeds `audience`, `personality`, `people`, `goals`, `productContext`, `visitorIntro`, `focus`, `a11y`, `milestones`.

**B. Where is the app exposed?**
- `localhost` / a dev server (give the port and how to start it), a **staging** URL, or **production**? Do they own the site or have permission to test it?
- Is it behind a VPN, IP allow-list, HTTP basic auth, a staging password or a Cloudflare/WAF rule? Does it use other origins (API, CDN, auth provider) that must be allowed?
- Does it have a database or real customer data behind it? Which one is the dev/test database?
→ Feeds `baseUrl`, `ownershipConfirmed` (only for non-local sites the user says are theirs), `allowedOrigins`, `preflight`. **Recommend localhost or staging; if the user names production, say so plainly, keep writes simulated and push for a staging copy or a very small run.**

**C. Test accounts and keys**
- **Always ask:** may the agents sign in with an account? Does the app have areas behind a login? If so, is there a **test account** (user, role) the agents may use, and does it need more than one role (visitor, customer, admin)? If the user says no, the agents explore only the public side (and sign up with fictitious data if the site has a sign-up); say that the logged-in areas will not be covered.
- Does the site need any key or token to work in the test environment (staging password, API key, invite code)? Does the user want the farm's own brain on their Claude login (default, no key) or on an API key (`FARM_BACKEND=anthropic-api`)?
- The farm **can log agents in** (`auth` in `project.json`, see `docs/CONFIG.md`). Ask for: the login page path (or API endpoint), which roles to cover (one account per role: customer, admin…), whether some people should stay logged out (`anonymousShare`, recommend 0.2 so the public face is still tested), and any protection in front of the site (basic auth, a staging key → `httpCredentials` / `extraHTTPHeaders`). If the login uses SSO, 2FA or a captcha, the farm cannot type it: ask the user to log in once by hand with `npx playwright codegen --save-storage=<project>/<role>.state.json <url>` and use that file as the account's `storageState`.
- Recommend **dedicated test accounts** in dev or staging, with no real data and the least privilege that still shows the screens to test. Everything the agents do after the login stays simulated (writes), so flows like "change password" or "buy" are not truly executed; say so.
- Only the login itself writes to the real server. Run `check` to prove every account signs in before any pilot; it does not spend model tokens.
- **Never ask the user to paste passwords, tokens or API keys into the chat, and never write them into `project.json`, `archetypes.mjs`, committed files or the report.** Ask them to export them as environment variables (`export FARM_PASS=…`) and reference them with `${FARM_PASS}` in `project.json`; check `agent-farm/runs/`, `*.state.json` and any `.env` are in `.gitignore`. If a secret has already been pasted, tell the user to rotate it.

**D. How many agents, and how many at once**
- **Always ask**, even if the user gave no hint: total number of agents to create (`--n`) and how many to run in parallel (`--concurrency`). If the user has no number, recommend: pilot of **4**, first full run of **10–15** agents with concurrency **3–4**, and only then scale up (50–100) once the pilot's projection is accepted.
- Explain the trade-off in one line: each parallel agent is a headless browser plus model calls, so more parallelism finishes sooner but loads the user's machine, can hit rate limits of their Claude plan, and hammers a shared staging server. Recommend **concurrency 2–3 for a remote/staging site** and 4–6 only for localhost on a capable machine.
- Their budget ceiling in USD (`--budget`) and whether they want a time limit.
→ Feeds `defaults` in `project.json` and the `--n`, `--concurrency`, `--budget` flags of the commands below.

Then **play the answers back in a few lines** (audience, review focus, URL and exposure, accounts/keys approach, N and concurrency, budget) and get a "yes" before moving on. Everything in sections 3-7 uses these answers; do not re-ask what was answered.

## 2. Safety first (do this before creating the project)

- Only test sites the user **owns or may test**: normally `localhost` / a dev server. The farm refuses non-local addresses unless the project sets `"ownershipConfirmed": true`; only set it if the user tells you the site is theirs.
- Never point it at production data. If the site has a database, add a `preflight` check that the dev database is the one configured (see `docs/CONFIG.md`), and never print secrets.
- Writes (sign-up, payments, email…) are **simulated by default**: keep it that way unless the user explicitly asks otherwise.
- Logins use **test accounts only**, passed through environment variables; the session lives in memory and never in the report. Never use a real customer's or admin's account.
- With the default brain, the text of every page the agents see goes to the model provider. Say so if the site might show real customer data.
- Do not edit the user's site code unless they ask. The findings are hypotheses: verify serious ones on the site before proposing a fix.

## 3. Create the project in the user's repo

```bash
node "$FARM_ROOT/bin/farm.mjs" catalog --lang es      # groups and personalities to choose from (free)
node "$FARM_ROOT/bin/farm.mjs" init <short-name> --dir ./agent-farm --url http://localhost:3000 --lang es --audience "teens:4,parents:2:secundario,professionals:1:fuera"
```

`--audience` is `group:share:fit` (`primario` = target, `secundario` = near it, `fuera` = outside it). This creates `./agent-farm/<short-name>/project.json`. Keep results in the same place: `export FARM_RUNS_DIR="$PWD/agent-farm/runs"` for every farm command (suggest adding `agent-farm/runs/` to `.gitignore`).

Fill it in from the answers to the opening questions (section 1) and from **reading the user's project**; ask again only what is still missing:

- `name`, `baseUrl` (check the dev server is running; the `preflight` address must match), `language` of the report (`en` or `es`).
- `visitorIntro`: what a visitor knows on arrival, kept vague. `productContext`: what the product is and its declared audience. `focus`: what the user said they most want reviewed (question A).
- `goals`: 3-6 things people come to do on **this** site. The catalog's groups are about people, not products, so without `goals` their visits are generic. A group can have its own.
- `audience`: adjust each group to the product (`goals`, `concerns`, `background`, `quirk`…, in the project's language). Worries should be about first impression, tone, effort and trust (too serious, not for my age, asks too much, looks unfinished), not about reading policies. A group of your own needs `id` and `label`:

```json
"goals": ["find a gift under 30 euros", "see how long delivery takes"],
"audience": [
  { "group": "teens", "share": 4, "personality": ["impatient", "makes jokes about everything"] },
  { "id": "padel", "label": "Padel players", "share": 2, "age": [25, 50], "concerns": ["that they do not have my size"], "background": ["You play twice a week."] }
],
"people": [{ "name": "Paqui", "group": "seniors", "age": 68, "device": "mobile", "personality": ["insecure", "only trusts what her niece recommends"] }]
```

- `auth` (accounts per role from question C, and `account` on groups or people that need a specific one), `a11y` counts (e.g. `{ "screenreader": 1, "keyboard": 1, "lowvision": 1, "motor": 1 }`), `milestones` for the funnel (pricing seen, sign-up opened, form submitted…), `simulate` rules for the forms the site really has, `hideSelectors` for dev overlays.
- An older project may define its visitors in `archetypes.mjs`; it keeps working. Use that file **or** `audience`, not both.
- Start small: **10–15 people** total for a first run, or the number the user chose in question D (pilot first). Full reference: `$FARM_ROOT/docs/CONFIG.md`.

## 4. Check, preview, pilot

```bash
node "$FARM_ROOT/bin/farm.mjs" check   ./agent-farm/<short-name>   # server up, every test account signs in, brain available, preflight
node "$FARM_ROOT/bin/farm.mjs" profiles ./agent-farm/<short-name>  # preview the personas (free)
node "$FARM_ROOT/bin/farm.mjs" pilot   ./agent-farm/<short-name> --n 4 --concurrency 2   # real, small; prints a projection
```

**After `profiles`, introduce the bots to the user** in a short table (name, age, group, personality, what they came for) and ask if they want to change any **before** spending on the pilot. Changes go in `tweaks`, by name; then show the result again:

```json
"tweaks": { "Marta Soler": { "personality": ["curious", "compares everything with TikTok"], "goal": "find out if her class can use it" } }
```

The same people come back every time (fixed seed), so before/after comparisons are fair. Changing the shares or the groups can change who is in; if a tweak no longer matches anybody, the farm warns.

The default brain is `claude -p` with the Claude the user is already logged into: no key needed, and it counts against their usage like any other Claude use. `FARM_BACKEND=mock` runs the whole pipeline for free with canned answers (useful to verify the setup); `FARM_BACKEND=anthropic-api` needs their own key and prices (see the README).

## 5. Cost: always tell the user before spending

Report the pilot's projection (USD, tokens, minutes, and % of their Claude plan when it appears) and **ask for a go-ahead before the full run**. Rough measured guide (default models): ~0.007 USD and 1–2 min per agent; the final analysis report is the bigger item (2.4 USD for 100 agents, 0.2–0.6 USD for 2–6). `report --no-llm` gives the statistics and screenshots for free. See the README's Cost section.

**If the user works with a Claude subscription, lead with the % of their plan**, not with dollars: they are not billed per token, what they can run out of is the 5-hour and the weekly limit. `check` says how much of each is used right now, `pilot` and `run` add what the agents and the report would use, and `stats` what past runs used. When you pass it on:

- Say it as a range and as an estimate ("the full study would take 6-11 % of your 5-hour limit; you have 58 % left"). "Less than X %" means the pilot was too small to measure, not that it costs X.
- It includes whatever else they do with Claude at the same time, this conversation too.
- If the farm warns that it may not fit, propose fewer agents, splitting the run (`--run` resumes it) or waiting for the reset **before** launching.
- No percentage at all: they use an API key, or their Claude Code is too old to report it. Give the dollars and do not make a percentage up.

## 6. Run and report

```bash
node "$FARM_ROOT/bin/farm.mjs" run    ./agent-farm/<short-name> --n <N> --concurrency <C> --budget <USD> --run first   # N, C and budget from question D
node "$FARM_ROOT/bin/farm.mjs" report ./agent-farm/<short-name> --run first
```

A run can be resumed with the same `--run`, and stopped by creating a `STOP` file in its run folder. Reports land in `$FARM_RUNS_DIR/<short-name>/<run>/informe/` (`informe.html`, `informe.md`, `hallazgos.csv`, `agentes.csv`, `datos.json`).

## 7. Hand the results back

Open or send `informe.html`, and summarise for the user: the verdict, the P0/P1 priorities with their reach (how many people, which types), the quick wins, and what works. Then **verify the top findings in the real site** before suggesting code changes, and offer to fix them. Say which accounts/roles were covered and which areas were not reachable (no account for that role, expired session). Say that the agents behave like real visitors (most never open the legal pages, some leave after the first screen), so findings about the privacy policy only come from the few who read it. If the report has a table by personality, use it to explain *why* people left (e.g. only the impatient ones), and remember that groups of 1-2 people prove nothing. Say plainly what the study cannot tell: the people are simulated, so it finds failures and confusion fast but does not measure real purchase intent or replace tests with real users.

## 8. Metrics: what it costs and whether the site is getting better

Both are free (they read past runs) and also leave a Markdown file in the runs folder:

```bash
node "$FARM_ROOT/bin/farm.mjs" stats   ./agent-farm/<short-name>                                # history: cost, minutes, problems, scores
node "$FARM_ROOT/bin/farm.mjs" compare ./agent-farm/<short-name> --before first --after fixed   # what changed between two runs
```

- **Before proposing N and a budget**, look at `stats` if there are past runs: real cost and minutes per agent of *this* site beat the generic guide of section 5.
- **After the user fixes something**, offer to repeat the run with a new `--run` name and the **same audience, seed, N and model**, and compare. If any of those change, the people change and there is little left to compare. The repeat costs about the same as the first run: ask before spending.
- When you explain a comparison, start with what the browser measures (problems gone and new): it does not depend on opinions. Then the opinions, always with the number of people. **Do not present a small difference as an improvement**: agents do not answer the same way twice.
- Runs marked as mock have canned answers: never draw conclusions from them.

## 9. Leave it ready for next time

- Suggest committing `agent-farm/<short-name>/` (without `runs/`): next time, or for a teammate, the skill starts from that setup.
- If the user wrote a group that would be useful elsewhere, offer to save it: `node "$FARM_ROOT/bin/farm.mjs" share ./agent-farm/<short-name> --group <id>`. It goes to their library and any project can use it by its id. Never save anything there without asking.
- Preferences they repeat (language, models, budget, N and concurrency) can go in the library's `defaults`. Addresses, accounts and permissions cannot: they belong to each project. For a team, put the library file in a repo and point to it with `"library": "../shared/farm-library.json"`. Format: `$FARM_ROOT/docs/CONFIG.md`.
