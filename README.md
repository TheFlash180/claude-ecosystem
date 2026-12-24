# Claude Ecosystem

Monorepo for the personal automation ecosystem. Every app in `apps/` builds as an installable PWA and deploys automatically to GitHub Pages on push. Zero hosting cost.

## Structure

```
apps/            One folder per app (dashboard, sport-watch, baby-logger, ...)
packages/shared  Supabase client, device token + push helpers, theme.css,
                 and AppShell (the scaffold's starting point; every app
                 builds its own chrome)
tooling/         build-all.mjs (CI build) and new-app.mjs (scaffold)
.github/         Deploy workflow + Supabase keep-alive cron
```

## The app family and the shared Supabase project

**All apps share ONE Supabase project.** Two apps that once lived in their
own repos are retired, with their repos and tables gone: FinTrack Pro
(October 2026) and Baby Registry (November 2026).

That shared project is a real coupling to be aware of:

- **baby-logger owns the auth boundary.** Its `household_allowlist` table and
  the `on_auth_household_user_created` trigger on `auth.users` are what stop
  strangers from signing up. It also admits another app's logins, so signed in
  does not mean "the household": household data is guarded by
  `is_household_member()`, never by "any authenticated user". Don't drop or
  weaken either without checking every app.
- **baby-logger also owns the `profiles` table** (`id` uuid PK → `auth.users`,
  display name and owner key), filled by that same trigger.
- The `ping` table only exists for the keep-alive cron.

What each one is:

- **dashboard** — the hub at the site root: what is near today, a tile per app,
  and an optional 07:00 summary push.
- **sport-watch** — F1 and rugby fixtures with push reminders and a calendar feed.
- **marvel-watch** — Marvel release dates from TMDB, with reminders.
- **meal-prep** — a recipe book: over 80 recipes across lunch, dinner, sides, snacks
  and puddings, each with a full method, a serving-size scaler, and a cook list
  that builds a shared shopping list. Filter chips narrow by meal, time and tag
  (`high protein`). A Freezer tab covers batch cooking. (It is no longer a
  weekly planner.)
- **workout-plan** — a workout guide: routines to browse and 35 movements with
  demo photos and how-to text, plus bodyweight and parkrun tracking. The Plan
  tab runs multi-week programmes — Hero Cut (12 weeks, home or gym build of
  every session) and Twenty (four 20-minute sessions, three of them scored
  AMRAPs) — whose current week is derived from the start date. It still does
  not log individual sets; AMRAP scores are one number per session, the same
  shape as a parkrun time.
- **baby-logger** — feeds, sleeps, nappies and weights, offline-first, with a
  feed timer, a guide, a growth chart and feed-due pushes.
- **glovebox** — vehicle documents, service and licence-renewal reminders.
- **price-watch** — one product compared across Takealot, Baby City, Checkers
  and PnP, with drop alerts.

Everything else is owned by exactly one in-repo app, which prefixes its tables
with its own name. Each app's `supabase/` folder holds the **copy of record**
for its schema, edge functions and cron jobs — those files are deployed
separately, so editing one does not change the running system:

| App | Tables | Edge functions | pg_cron |
|---|---|---|---|
| sport-watch | `sport_*` | `sync-f1`, `sync-rugby`, `send-sport-reminders`, `sport-calendar` | `sport-f1-sync`, `sport-rugby-sync`, `sport-push-reminders`, `sport-prune-reminders` |
| marvel-watch | `marvel_*` | `sync-marvel`, `send-marvel-reminders` | `marvel-tmdb-sync`, `marvel-push-reminders`, `marvel-prune-*` |
| meal-prep | `mealprep_*` | `send-mealprep-reminder` | `mealprep-prep-reminder` |
| workout-plan | `workout_*` | — | — |
| baby-logger | `babies`, `*_events`, `profiles`, `household_allowlist`, `baby_push_subs` | `send-baby-feed-reminders` | `baby-feed-reminders` |
| glovebox | `glovebox_*` | `send-glovebox-reminders` | `glovebox-reminders` |
| price-watch | `pricewatch_*` | `sync-pricewatch`, `notify-pricewatch`, `search-pricewatch` | `pricewatch-sync`, `pricewatch-notify`, `pricewatch-match` |
| dashboard (hub) | `dashboard_push_subs` | `send-morning-digest` | `dashboard-morning-digest` |

Most apps predate accounts. Except for baby-logger and Workout Plan's personal
data, which need a household sign-in, they are **device-scoped, not user-scoped**: RLS is enabled with no policies at all,
and every write goes through a `security definer` RPC that checks a SHA-256
hash of a random token held in the device's localStorage. Shared world data
(fixtures, titles, events) is public-read; nothing device-scoped is readable
without the token. Supabase's advisors flag both patterns — RLS-with-no-policy
and anon-executable security-definer functions — and both flags are expected
here, not something to "fix" by adding policies.

Schema changes in any repo land in the same database — check the other repos'
`supabase/` folders before renaming or dropping anything shared.

## One-time setup (about 20 minutes)

### 1. Push to GitHub

```powershell
cd claude-ecosystem
git init
git add .
git commit -m "Phase 1: ecosystem scaffold"
gh repo create claude-ecosystem --private --source . --push
# or create the repo on github.com and: git remote add origin <url> && git push -u origin main
```

Note: GitHub Pages on **private** repos requires a Pro plan. On a free account, make the repo **public** (fine here - no secrets are committed; data protection lives in Supabase RLS).

### 2. Enable GitHub Pages

Repo -> Settings -> Pages -> Source: **GitHub Actions**. That's it - the deploy workflow handles the rest.

### 3. Create the Supabase project

1. supabase.com -> New project (free tier). Region: pick **Europe (Frankfurt/London)** - lowest latency to SA on the free tier.
2. Project Settings -> API: copy the **Project URL** and **anon public key**.
3. SQL Editor -> run this to create the keep-alive table with RLS:

```sql
create table ping (id serial primary key, at timestamptz default now());
insert into ping default values;
alter table ping enable row level security;
create policy "public read" on ping for select using (true);
```

### 4. Add the secrets to GitHub

Repo -> Settings -> Secrets and variables -> Actions -> New repository secret:

| Name | Value |
|---|---|
| `VITE_SUPABASE_URL` | your project URL |
| `VITE_SUPABASE_ANON_KEY` | your anon key |

### 5. Push (or re-run the workflow)

Actions tab -> the deploy runs -> site appears at
`https://<username>.github.io/claude-ecosystem/`.

The dashboard IS the site root: it's the hub, installed once as a PWA, with a
tile per app. Sub-apps live at `.../claude-ecosystem/<app>/` inside the hub's
scope, so opening them stays inside the one installed app.

On your phone: open the root URL in Chrome -> menu -> **Add to Home screen** ->
it installs as an app. The header badge should read **Supabase connected**.

## Daily workflow

```powershell
npm install              # once, and after adding deps
npm run dev              # dashboard dev server on localhost
npm run dev -w apps/xyz  # dev server for a specific app
npm run build            # exactly what CI runs - test before pushing
git push                 # deploys everything
```

Local Supabase access: create `apps/<app>/.env.local` (gitignored):

```
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJ...
```

## Adding a new app

```powershell
npm run new-app -- chores "Chores" "Who does what this week"
npm install
npm run dev -w apps/chores
```

The next push deploys it automatically at `/claude-ecosystem/chores/` and it shows up on the launcher page.

## Rules learned the hard way (carried over from the script ecosystem)

- Every Supabase table gets RLS **before** it gets data, and only the policies it
  needs: a device-scoped table has none on purpose.
- The anon key is public by design; the URL and key in the frontend bundle are expected.
- Keep-alive cron runs Mon + Thu so the free-tier project never pauses.
- `npm test && npm run build` locally before pushing - it is what CI runs first.
