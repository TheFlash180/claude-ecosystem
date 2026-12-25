# Working on this repo

Personal PWA ecosystem for a household in Johannesburg, South Africa. Everything
is free-tier: GitHub Pages for hosting, one shared Supabase project for data.

## Read this first: things that look like bugs and are not

**Supabase's advisors report ~199 findings and essentially all of them are the
design. Do not "fix" them.** Counted on 24 December 2026. 54 of them are
Pocket Arcade's `arcade_*` (18 RPCs, listed under both roles, and 18 tables)
and one is Cre-Grow's `lesson_print.allowed_users`, neither from this repo:

| Count | Lint | Why it is there |
|---|---|---|
| 157 | `anon_/authenticated_security_definer_function_executable` (68 + 89) | The definer RPCs **are** the write path. Revoking execute breaks every app. The list also names trigger functions (`handle_new_household_user`, `_sport_events_audit`, `sport_reminders_follow_event`) and Supabase's own `rls_auto_enable` event trigger — none of those can be called over REST. |
| 41 | `rls_enabled_no_policy` | Device-scoped tables: no policy means no direct writes, which is the point. |
| 1 | `auth_leaked_password_protection` | Supabase **Pro** feature. Not available on this plan; nothing to do. |

**"Signed in" no longer means "the household".** The shared sign-up gate also
admits Cre-Grow's logins (`lesson_print.allowed_users`, another app in this
project), so since 23 November 2026 the household's own data is guarded by
`public.is_household_member()` (signed in **and** on `household_allowlist`),
never by `auth.uid() is not null` or `using (true)`:
`packages/shared/supabase/household_access.sql`, tested by
`tooling/test-household-access.sh` on every pull request. Any new
household-only table or RPC uses that helper.

Security definer functions that only `service_role` may execute — the Vault
getters (`get_*_vapid_private_key`, `get_tmdb_api_key`) and `cron_secret_ok` —
raise no lint at all, so a new one adding to the count means it is reachable
by anon or authenticated, which for those would be a leak.

Adding policies to those tables, revoking anon execute on those functions, or
tightening the `profiles` policy to per-owner isolation each break a working
app. If the count moves well away from those numbers, something new happened —
that is worth a look.

The apps predate accounts. They are **device-scoped, not user-scoped**:

- Each app stores a random token in localStorage (`<app>:device-token`).
- Tables have RLS enabled with **no write policies at all**, so nothing is
  writable with the anon key directly.
- Every write goes through a `security definer` RPC that hashes the token
  (SHA-256, hex) and matches it against `device_token_hash`. Those RPCs must be
  anon-executable — that is the entire access path.
  `tooling/test-device-scope.sh` (every pull request) holds that line: phone
  A's rows in every app stay invisible to phone B's token and can't be changed
  or removed by it, direct table reads return no rows, and short tokens are
  refused. A new device-scoped RPC gets its own allowed and denied cases there.
- Shared world data (fixtures, film titles, events, product prices) is
  public-read on purpose. It is not personal data and the app needs it before a
  device has any state.

One app is the exception and uses real auth: **baby-logger**. See the
ownership table below.

## Layout

```
apps/            one folder per app; the dashboard is the hub
packages/shared  Supabase client, AppShell, deviceToken, ensurePushSubscription,
                 the `*_sources` staleness rule (`sources.ts`) and
                 `fetchAllPages` for reads past the 1000-row cap (`paging.ts`)
tooling/         build-all.mjs (what CI runs) and new-app.mjs (scaffold)
```

`tooling/build-all.mjs` builds the dashboard at the site **root** and every
other app at `/<repo>/<app>/`. **An app's display name comes from its
`index.html` `<title>`** — that is how it appears on the hub tile. There is no
registry to update; adding a folder under `apps/` is enough.

**The dashboard is a hub, not just a launcher.** Above the tiles it renders
**Today** (`src/components/Today.tsx`, rules in `src/lib/today.ts`): the baby
first, then only what is near. Until 24 December 2026 every app always showed
its next thing, and five of the six cards were a match 198 days away, a film
356 days away, a finished programme, a recipe queued two months before and a
price that was not at its target. So a card has a window: a fixture within 7
days or on now, a release or Glovebox renewal within 14, a recipe queued this
week, a running programme, an app that has stopped updating. Give any new card
one too. With nothing near it says so, and only once every source was read.

**A hub left open must not show an old feed.** It used to read once, on
opening, so coming back to it said "Fed 3h 28m ago" with a feed logged half an
hour before. It now reads everything on coming back and the feed every minute
(`useNow`, now in `packages/shared`), and once it has not been able to check for 3 minutes the
card stops counting and says "Last known feed 19:12".

**Today adds no RPC and no policy.** It reads three kinds of row: world data
with the anon key; this phone's own Glovebox and Price Watch rows, through
those apps' list RPCs with the device token they left on the shared origin
(never creating one); and the household's (`babies`, `feed_events`, the
workout profile) through whatever session baby-logger stored, where RLS
decides. Signed out, which is what a stranger loading the public site is, the
last kind returns nothing and the card is absent. **Do not "fix" this by adding
a definer RPC for the baby data: that would publish a household's baby on a
public URL.** The price card is a product this phone tracks, in stock, at or
under its target.

**The hub sends one push: the 07:00 morning summary**, opt-in from a line
at its foot (`MorningSummary.tsx`, `lib/morning.ts`), sent by
`send-morning-digest` at 05:00 UTC. What it says lives in
`supabase/functions/send-morning-digest/digest.ts`, a plain module that the
function and the dashboard's vitest both import. Three rules in it matter:

- **A quiet day sends nothing.** A line exists only for something today — a
  fixture still to come, a release, a Glovebox renewal within 14 days or
  overdue, a feed that has stopped syncing. No lines, no push; a summary that
  arrives daily saying nothing teaches you to swipe it away.
- **Anyone can subscribe, so nothing personal goes in.** World data, plus the
  subscribing device's *own* Glovebox rows: the hub shares Glovebox's origin,
  reads `glovebox:device-token` from localStorage and registers its hash, the
  same hash Glovebox stores. **Never add baby-logger data here** — that would
  push a household's baby to any stranger who taps "Turn on".
- **The stale-feed line is the new information.** A feed that stopped looks
  like a quiet week inside its app; the summary says it out loud. `isStale`
  copies the shared `staleSources` rule and a parity test holds them together.

It has its own VAPID keypair (`dashboard_vapid_private_key`),
`public/push-sw.js` imported into the hub's worker, and a badge.
`?dry=1` returns the shared lines without sending — never the Glovebox ones:
it needs the cron secret like any call (below), but holding that is no
entitlement to one device's renewals.

**No app uses `AppShell` any more** except a new one fresh from
`new-app.mjs`. Each builds its own chrome around an app-specific palette
exported from its `lib/config.ts` (`K` in meal-prep, `W` in workout-plan, and
so on). What the apps actually share is
`getSupabase`, `deviceToken`, `ensurePushSubscription`, `fetchAllPages` and
`sources.ts` — do not go looking for a common layout component.

`sources.ts` is shared because the rule is identical everywhere, not the
chrome: `staleSources` / `staleMessage` / `sourceFromRow` over the seven
columns an `<app>_sources` table has (`pricewatch_sources` predates
`last_run_at` and lacks it; the staleness rule never reads that column). Each
app still draws its own banner in its own palette. It lives in
`packages/shared`, so **that package now has its own vitest run** — `npm test`
covers it like any app.

**A load that failed is never shown as empty** (24 December 2026). Every app
but Baby Logger used to turn a failed read into an empty list: "0 recipes",
"add a vehicle", a shopping list blanked mid-shop. `npm run test:failed-loads`
replays it for the other seven apps in a real browser, and CI runs it:

- **A read returns null (or throws) when it failed**, never `[]`. `useLoad`
  (`packages/shared/src/useLoad.ts`) then keeps what is on screen and retries
  every 15 seconds and on coming back; `LoadNotice` says so in the app's own
  colour. Writes go through its `write`, so a read that began before a tap
  cannot undo it.
- **Each app keeps its last good answer on the phone, with its time**
  (`lastGood.ts`), and says how old it is. It is in the Cache API, not
  localStorage: all apps share one 5 MB localStorage with Baby Logger's unsent
  entries. Data behind a sign-in uses a `PERSONAL` key, dropped on sign-out.
  What is saved must survive JSON (no Date, Map or Set).
- **No service worker caches Supabase replies any more.** They answered slow
  reads with old rows that looked current. Do not put `runtimeCaching` for
  `supabase.co` back.
- **The hub keeps no copy**, because "Fed 2h ago" from this morning would be
  wrong. It names what it could not check instead (`missingLine`).
- **Workout Plan and the hub use the shared `sessionState`**: "no session" with
  no signal is not signed out, and a read sent as a stranger comes back empty.
- Sport Watch keeps its own older cache (`lib/eventsCache.ts`), same idea.

**Sport Watch never states what it has not been told** (December 2026):

- **`sport_events.time_tbc` means the day is known and the time is not.**
  World Rugby sends such a match as midnight at the ground, and Jolpica leaves
  the time out. The app used to show "Fri 17 Sept, 16:00" for a match on
  Saturday the 18th. `event_date` is then midday SAST on the right day, and
  only its date means anything. Anything new that reads `event_date` has to
  check it: the app, the hub, the morning summary, the calendar feed and the
  push sender do. The sender waits until the time is confirmed, and it reads
  the fixture's own date, not the reminder's copy of it.
- **An empty F1 calendar is normal until March, and a fault after.**
  `sync-f1` also reads next season from October (`calendar.ts`). Between
  seasons the page says the calendar is not out yet, but not while the F1 feed
  is failing.
- **A reminder is "set" only when the server lists it.** `matchServer`
  (`lib/reminders.ts`) compares, writes and reads the list back; toasts wait
  for that. What has not arrived is retried every 15 seconds and on opening,
  changed lead times included.
- **The page is one next match, then months** (`lib/list.ts`). Played shows
  only results, for a month. A finished match without one says so for two days,
  and qualifying and sprints never get one, so they are left out.

**Marvel Watch's Out Now list is dismissible, and the dismissal is
device-scoped.** `marvel_watched` is one row per (device, title) behind
`marvel_set_watched` / `marvel_list_watched`, same token-hash definer pattern
as the reminders. Two things about it are deliberate:

- **It hides from `outNow` only.** A release still to come cannot have been
  seen, so a stale flag — a date that moved, a re-release — must never delete
  a future title from the page, where nothing would explain the absence.
  `groupTitles` takes the watched set and applies it to that one list.
- **It is per device, not per household.** One person ticking off a film must
  not clear it from the other's phone. That is the opposite of how the shared
  world data works, and it is the right way round here.

A failed `listWatched()` returns null, not an empty set, and the app keeps the
set it already had — otherwise one flaky read flashes every hidden title back
onto the page.

**Price Watch compares one product across four shops** (October 2026):
Takealot, Baby City, Checkers and PnP. You track a product at one; the
`pricewatch-match` cron (twice an hour, small batches) searches the others and
records what it finds in `pricewatch_links`, and the daily sync reads every
counted shop. The rules that make it trustworthy, all deliberate:

- **Only an identical retail barcode links automatically** (`reason =
  'barcode'`). Anything else found by search is a *suggestion*: the card asks
  "same product?" and it counts for nothing until someone taps yes. A pasted
  link from the card is confirmed by the person pasting it. `titleScore` in
  `sync-pricewatch/shops.ts` only decides what is worth asking about — brand
  must match, every number (size, capacity, model) must match both ways, and
  most of the name must be there. The first live run suggested a Chelino
  *Zippy* stroller for the *Polo* travel system; the name-coverage rule and
  its test exist because of it.
- **Barcodes are checked before they are trusted** (`gtin()`): check digit,
  no in-store `2xxxx` codes, no Takealot marketplace codes like `MPTALX…`.
- **A shop not read in 48 hours drops out of the comparison** and the card
  says so (`lib/compare.ts`). A stale price must not win "cheapest".
- **A move of more than half needs a second reading 6+ hours later** at the
  scraped shops (`HOLD_OVER`, `pending_price`). Takealot is an API and is not
  held.
- **A confirmed link counts from when it was confirmed**, so confirming a
  cheaper shop does not rewrite the history as a sudden drop. Alerts fire on
  the cheapest counted shop and name it.
- **Delivery and loyalty (Xtra Savings, Smart Shopper) prices are not
  compared**, and the card says so. PnP prices are read for store `WC21` and
  labelled "PnP online": its store finder returns nothing, so a specific
  branch cannot be chosen. Checkers renders search in the browser, so it
  never produces suggestions; a pasted Checkers link still works.
- **Nappies, wipes and formula show a unit price** (December 2026):
  `sync-pricewatch/pack.ts` reads the pack out of the title, and the app and
  the sync both load it. **A title that reads two ways gives null**, and no
  unit price shows; so does a "from" price. Its tests are real titles from
  the shops: add the title when one is misread. For these packs the matcher
  asks about a pair only when brand, size, count and range agree
  (`packScore`), and it searches with the size in the query. The add sheet's
  "For the baby" buttons search Takealot only, cheapest per unit first.
- **A drop has to beat every price of the last 30 days**, by 3% and R20 or by
  10% and R5 (so a special on a R69 pack of wipes is heard). Measured against
  yesterday's price instead, seven products sent 57 alerts in four months,
  mostly a price coming back down to where it was the week before. A target
  skips all of that: every dip under it alerts. "Back in stock" needs a price
  within 10% of the target or, with no target, 3 days away. The rules are
  `notify-pricewatch/alert.ts`, which the app's vitest replays over real
  histories: change a rule there and read what the replay says.
- **Each card answers one question: buy, wait or fair** (24 December 2026,
  `lib/insight.ts`, joined to the shops in `adviceFor`). Every sentence is a
  count of what happened ("cheaper on 55 of the last 60 days"), never a
  forecast. `insight.test.ts` replays the rules over seven real histories
  (`histories.ts`): after "Better to wait" a price 5% lower came within 30
  days 82% of the time, after "Good time to buy" 35%. The rules were tuned on
  those same few products, so do not quote the figures as a promise, and read
  the replay before changing a threshold. Four things in it are deliberate:
  a price at its lowest is not a bargain once it has settled there; a price
  on an out-of-stock listing counts for nothing; a price not read in 48 hours
  gets no verdict; and a shop's "was" price is called out only after 30 days
  without ever seeing it. No weekday pattern held up, so none is shown.
  The chart, the shops and Stop tracking are in `DetailSheet`, a tap away.
- **An alert says "This usually lasts just a day"** while a drop is running on
  something whose drops have been that short (three or more, 3 days at most).
  `notify-pricewatch/habit.ts` decides, and the card imports the same file, so
  the two cannot disagree. It changes the wording only, never what is sent.
- Links are device-scoped through the track (`pricewatch_list_links`,
  `pricewatch_decide_link`, `pricewatch_add_link`); the table itself has no
  policy and is granted to `service_role` only. `pricewatch_products.watched`
  marks what someone tracks or confirmed. The hub read it until 24 December
  2026 and now reads the phone's own tracks instead.

**Baby Logger is built for 3am, and three things in it are load-bearing:**

- **Live sync.** `babies` and the four `*_events` tables are in the
  `supabase_realtime` publication; PostBirthView subscribes to changes and
  App to the babies row, so a feed logged on one phone shows on the other and
  setting the birth date switches both. Realtime goes through RLS like any
  query. The socket dies when a phone sleeps and nothing replays what it
  missed, so **coming back to the app reloads as well** — keep that when
  touching it; the socket alone is not correct. The same goes for the
  offline queue (`lib/eventQueue.ts`): on a weak signal the phone reports
  itself online while requests die, so the `online` event never fires.
  App retries every 15s and on coming back to the app while anything is
  queued; without that a feed sat on one phone until a restart.
- **Night mode** (`lib/night.ts`) swaps the CSS variables for a dim
  amber-on-black palette, automatically 19:00–06:00 SAST or always/off per
  phone. It only works because components use `var(--…)`; a hardcoded colour
  in a new component will glow in the dark.
- **The last feed** reads to the minute with its side, and the feed form
  opens on the other side (`lib/feedSummary.ts`). The hub's newborn card has
  its own copy of those rules in `today.ts` — keep the two in step.

**A bad signal must never lose, hide or invent anything** (24 December 2026).
Each rule here replaces a fault that passed every unit test.
`npm run test:baby-offline` replays them in a real browser against a fake
server, and CI runs it on every pull request:

- **"No session" is not "signed out".** supabase-js reports no session when
  the hourly token runs out and there is no signal to renew it, which put the
  login screen up in a dead spot. `lib/session.ts` tells the two apart by what
  is stored on the phone. Only `kind: 'out'` may show the login screen.
- **The app opens on what the phone last read** (`lib/household.ts`,
  `lib/snapshot.ts`), then asks the server. A failed read changes nothing on
  screen, and **the app never creates a baby or a profile**: one 503 used to
  insert blank babies and show the pregnancy screen.
- **An entry leaves the queue only when the server has it**, or when the server
  says the row itself is wrong (`isRefusal`), and then it is set aside and
  shown with Try again and Remove. Everything else waits, 5xx, 429 and
  signed-out included. An insert that turns out to be there already counts as
  saved.
- **Old rows say how old they are.** This app's service worker does not cache
  Supabase replies: it answered slow reads with old rows that looked
  current. The snapshot carries its read time, and the screen
  gives it whenever a read is slow or fails.
- **A sync must not remount the view**; it closed open forms mid-entry.
- After a failed token renewal supabase-js waits up to a minute before the
  next, so syncing can lag the signal by that long. Nothing is lost meanwhile.

Since December 2026 every entry can be **corrected or removed**: tap it in the
timeline (`EditEventSheet.tsx`). No schema change was needed, because the
`household members` policy already allows update and delete. Four things in it
are deliberate:

- **Edits and deletes go through the offline queue** like new logs
  (`saveUpdate`, `saveDelete`, `restoreEvent` in `lib/eventQueue.ts`). A row
  deleted offline disappears from the screen at once (`mergePending` drops
  it). A row that never left the phone is taken back out of the queue rather
  than sent and then removed, but only while no flush is running. Mid-flush
  the delete is queued behind the insert instead, because the flush drops the
  head of the queue after its write.
- **Realtime cannot filter DELETE events**, so PostBirthView subscribes to
  them unfiltered as well. With only the `baby_id` filter, a delete on one
  phone never reached the other until the app was reopened.
- **Delete is two taps, then Undo** for 7 seconds, and every new log offers
  Undo too. That is better than a `confirm()` you accept by reflex half
  asleep.
- **Numbers are read strictly** (`lib/eventEdit.ts`). Before this, `3.4` in
  the grams box was saved as a 3 g baby, and a duration typed before
  switching to Bottle rode along onto the bottle feed. Every form can also
  log at an earlier time (`WhenPicker`). A time in the future, or a sleep that
  ends before it starts, is refused rather than saved.

Since December 2026 it also **guides**: a feed timer, a next-feed estimate,
an "on track" panel and a Guide page. Four things in it are load-bearing:

- **Every threshold has a named source** (`SOURCES` in `lib/guidance.ts`,
  listed on the Guide page). Feeds, wet and dirty nappies by day of life
  follow UNICEF UK's breastfeeding assessment tool, NHS and AAP; weight
  follows UNICEF UK (no more than 10% lost) and NHS Lothian (back by 2–3
  weeks). Change a number only with a source. Every warning ends in "mention
  it to your midwife or clinic" and never concludes anything itself.
- **Nothing is flagged until a full day is logged**, and every warning
  allows that a feed may simply not have been logged. Sleep is shown but
  never judged, because naps go unlogged too often for a target to be fair.
- **The timer saves one feed row per sitting**: the side she started on, the
  minutes timed, and a note like "Left 12 min, then right 8 min". That keeps
  "last feed", the side the next feed opens on, and the hub's newborn card
  (which reads only the latest row) right without changing their rules.
  The timer is timestamps in localStorage (`lib/feedTimer.ts`), so it
  survives a locked screen or a closed app. It is per phone.
- **Feeds are counted as sittings** (`sittings`): rows starting within 15
  minutes of the previous one ending, such as a second side or a top-up,
  count as one feed, the way the guidance counts feeds.

Since December 2026 it also has **vaccination dates, a growth chart, poo
colour and "feed due" pushes**:

- **Vaccinations** are South Africa's public schedule, row for row from the
  PHC Standard Treatment Guidelines ch. 13 (v1.1, Dec 2024), dated from the
  birth date (`lib/vaccines.ts`). The app keeps **no record of jabs given**
  and never says one was missed: the Road-to-Health booklet is the record.
  The main screen mentions a visit only within 7 days of it.
- **The growth chart** plots weigh-ins on the WHO girls' weight-for-age
  curves. `lib/whoWfaGirls.ts` is WHO's own L, M, S table by day, generated
  from their expanded tables and not hand-edited; a test holds the drawn
  centiles to WHO's printed ones to the gram. It is ~44 KB and loads lazily
  (the chart, and a dynamic import for the main screen's centile), so keep
  it out of static imports; its citation lives in `whoWfaGirls.meta.ts` for
  that reason. A fall across centile lines is flagged only by NICE NG75's
  thresholds and only after the first 3 weeks, when the weight check stops.
- **Poo colour** is an optional `nappy_events.colour`
  (`supabase/nappy_colour.sql`; a wet nappy cannot carry one). Pale and red
  are flagged at once, meconium from day 5 (`lib/pooColour.ts`).
- **"Feed due" pushes**: each phone picks a gap (2–4 h) in Settings and gets
  one push per feed once that long has passed since the start of the last
  sitting (`supabase/functions/send-baby-feed-reminders`, every 10 minutes;
  the rules in its `due.ts`, which the app's vitest also imports). The table
  `baby_push_subs` is written only by three definer RPCs that require
  `is_household_member()`; the API roles have no privilege on it, and it is
  in the volume guard (`supabase/push.sql`, tested with the colour column by
  `tooling/test-baby-logger.sh`). Its own VAPID keypair, in Vault as
  `baby_vapid_private_key`.

**One-tap feeds** (24 December 2026) exist because night feeds went unlogged:
the person feeding is half asleep and the other one is not awake to ask.

- **The "Fed now" buttons** (`QuickFeed.tsx`, rules in `lib/quickFeed.ts`) log
  a feed at that minute through the offline queue, with Undo. The other side
  from last time is the big one. Past 8 hours without a feed the app does not
  know the side, so both are offered alike rather than one guessed. The
  buttons rest for 4 seconds after a tap, because the side swaps and a double
  tap would log both. A running timer replaces them.
- **The feed-due push carries the same buttons** (`feedActions` in `due.ts`; a
  test holds the two together). Android only: iPhones show no buttons on web
  notifications. The service worker has no sign-in, so `push-sw.js` only
  writes the tap down in a cache with its time and row id, and the app saves
  it when it opens. Never put it in the URL: a reload would log it again.
- **"Nothing logged today"** goes at most once a day, 12:00 to 18:00 SAST, to
  phones that have reminders on, and stops after a week of nothing
  (`nudgeDue`; `baby_push_subs.last_nudge_on`, `supabase/nudge.sql`). Its
  wording must never read as blame.

### What the apps are, where the name misleads

Most are what they sound like. Two are not:

- **Meal Prep** is a *recipe book*, not a planner. The weekly grid was used
  twice in four months and is gone. 83 recipes across lunch / dinner / sides /
  snacks / puddings, each with a full method, and a cook list that feeds a
  shared shopping list.

  The **Freezer tab** (October 2026) is for cooking before the baby arrives
  and eating after: breakfasts, lunches, dinners and snacks made in batches,
  with how to freeze and how to reheat each. It adds no table and no RPC. A
  freezer recipe is an ordinary recipe with a `mealprep_recipes.freezer` block
  (`{course, months, freeze, reheat}`), so it keeps the serving stepper, the
  scaled method, the cook list and the shopping list, and the sheet adds the
  freezing steps (scaled like the method) and the line to write on the bag.
  `course` is deliberately not `meal_type`: the book never had breakfasts and
  the freezer needed them. Book recipes that freeze well (beef stew,
  bolognese, lasagne and so on) carry a block too, so they appear on both tabs.
  The recipe editor does not touch the column, so editing a recipe keeps its
  freezing steps; they are changed in `seed.sql` and applied by hand. The
  shared rules — cool within 2 hours, thaw in the fridge, load-shedding — are
  said once, in `lib/freezer.ts`, rather than in every method.

  **What the household will not eat**: beans, lentils, mash, butternut, and
  raisins or sultanas, besides the book's standing rules (mild, no seafood).
  The first freezer set had a beef and bean pot, a lentil soup, a butternut
  soup, raisin cookies and two mash-topped pies, and they were asked out by
  name. Write new recipes, freezer or not, without any of them.

  The **`easy` tag** marks recipes to reach for when tired: few steps, little
  technique, mostly one pan or one tray. It is a judgement per recipe in
  `seed.sql`, not a step-count rule, and it drives an Easy chip on both tabs.

  **It is built for a phone in one hand**, and four details carry that. Keep
  them when touching it:
  - **Android's back button closes the recipe sheet.** The sheet is a
    history entry. Without that, back leaves the app.
  - **The shopping list re-reads every 15s** while it is open, and whenever
    you come back to the app, because two people shop off one list. A tap
    bumps a write counter, so a refresh that started before it is thrown away.
  - **The screen stays awake** while a recipe is open (Wake Lock).
  - **Text inputs are 16px**: iOS zooms the whole page into anything smaller.
- **Workout Plan** is a *guide*, not a training log. Per-set logging was used
  for one week and is gone with its tables. Routines are workout types you
  browse, not weekdays. It records only whole-session results — bodyweight,
  parkrun times and AMRAP scores.

  The **Plan tab** adds multi-week programmes (`workout_programs` +
  `_days` + `_phases`) without reopening that door: the current week is
  **derived from `workout_profile.program_started_on`**, never stored and never
  ticked off. Start it once and it tells you where you are — there is nothing
  to keep up to date, which is exactly what the set logging failed at. A
  programme's own sessions carry `workout_routines.program_id`, and the
  Workouts tab filters on `program_id is null`, so adding a programme leaves
  that library showing precisely what it always showed.

  Two exist: **Hero Cut** (12 weeks, 4 sessions, each lifting day built for
  home *and* gym) and **Twenty** (four 20-minute sessions, three of them
  AMRAPs). A programme where no day differs by setting renders no home/gym
  toggle at all.

  **Its personal data is private** (23 November 2026): `workout_profile`,
  `workout_bodyweight`, `workout_runs` and `workout_benchmarks` are readable,
  and the seven write RPCs callable, only by a signed-in household member.
  The library (programmes, routines, exercises) stays public. A phone signed in
  to Baby Logger is already signed in here (one origin, one client); otherwise
  Progress shows a sign-in card and personal actions open a sign-in sheet. The
  hub's programme card follows the same session.

  **`workout_benchmarks` is the one piece of session logging, and it is
  deliberate.** An AMRAP with nowhere to record the round count is pointless.
  The distinction that matters is friction, not principle: `workout_sessions`
  / `workout_sets` logged every set of every session and died; `workout_runs`
  logs one number occasionally and survived. A score is the second shape —
  `rounds` + `extra_reps`, one row per workout per day, re-entry corrects
  rather than stacks. Only routines with `scored = true` offer it, so a
  strength day never asks.

## The shared Supabase project

Project ref: `objkdeagyltvgcuxsnxu` (region eu-central-1).

**Every app in this repo shares this one project**, along with a few things from elsewhere (below). A
schema change lands in the same database as everything else.

| App | Tables | Edge functions | pg_cron |
|---|---|---|---|
| sport-watch | `sport_*` | `sync-f1`, `sync-rugby`, `send-sport-reminders`, `sport-calendar` | `sport-f1-sync`, `sport-rugby-sync`, `sport-push-reminders`, `sport-prune-reminders` |
| marvel-watch | `marvel_*` | `sync-marvel`, `send-marvel-reminders` | `marvel-tmdb-sync`, `marvel-push-reminders`, `marvel-prune-*` |
| meal-prep | `mealprep_*` | `send-mealprep-reminder` | `mealprep-prep-reminder` |
| workout-plan | `workout_*` (personal tables household-only: `household_access.sql`) | — | — |
| baby-logger | `babies`, `feed_events`, `sleep_events`, `nappy_events`, `weight_events`, `profiles`, `household_allowlist` (+ signup trigger on `auth.users`), `baby_push_subs` | `send-baby-feed-reminders` | `baby-feed-reminders` |
| glovebox | `glovebox_*` | `send-glovebox-reminders` | `glovebox-reminders` |
| price-watch | `pricewatch_*` | `sync-pricewatch` (daily sync, and `{"mode":"match"}`), `notify-pricewatch`, `search-pricewatch` | `pricewatch-sync`, `pricewatch-notify`, `pricewatch-match` |
| dashboard (hub) | `dashboard_push_subs` | `send-morning-digest` | `dashboard-morning-digest` |

**FinTrack Pro was retired in October 2026** (separate repo, deleted). Its
tables went with it, but two things it owned were load-bearing for
baby-logger and were re-created under baby-logger the same day:
`household_allowlist` + the `on_auth_household_user_created` trigger on
`auth.users` (the signup gate: it was built to admit only the two household
emails; since October 2026 it also admits Cre-Grow's logins, which is why
baby-logger's policies now check `is_household_member()` rather than "any
authenticated user") and `profiles` (display names, filled by that trigger). Lesson: before dropping another app's tables,
grep this repo for them, not just the database.

**Baby Registry was retired in November 2026** (separate repo, deleted). Its
tables (`categories`, `items`, `retailers`, `claims`, `registry_settings`) and
RPCs were already gone from the project on 24 November, the hub's Today card
for it went in #74, and its "Elsewhere" tile on the hub after that.

**Front Row was retired in October 2026** (unused). Its folder, `frontrow_*`
tables and functions, both cron jobs and its Vault key are gone, and its edge
functions answer 410. A mention of it elsewhere in this file is history.

Also in the same database:

- `ping` exists only for the keep-alive cron, which is a **GitHub Actions**
  schedule (`.github/workflows/supabase-keepalive.yml`, Mon and Thu), not a
  pg_cron job — free-tier projects pause after ~7 days idle. Do not go
  looking for it in `cron.job`.

### Copy of record

`apps/<app>/supabase/schema.sql` and `apps/<app>/supabase/functions/**` are the
**copy of record, not the deployment**. Editing them changes nothing. Apply SQL
with `mcp__Supabase__apply_migration` and deploy functions with
`mcp__Supabase__deploy_edge_function`, then update the file to match. If the two
drift, the file is the one that is wrong.

For edge functions, drift is checked rather than trusted:
`.github/workflows/functions-drift.yml` downloads every deployed function each
Monday, and after any push to `main` that touches one, and fails on a file that
differs, a function on only one side, or `verify_jwt` switched on. Functions
another repository deploys here (Pocket Arcade's `rollout-submit`) are listed
in `OTHER_REPOS` in `tooling/functions-drift.sh` and skipped; add any new one
there, or every Monday run fails. It reads
through `SUPABASE_DRIFT_TOKEN`, a scoped token with Edge Functions: Read on
this project and nothing else. Never swap in a classic token: one of those
carries the whole account. A red run means deploy the repo's version, or
commit what is live, whichever is right.

**The household apps' public writes are bounded** (29 November 2026,
`packages/shared/supabase/household_volume_guard.sql`, tested by
`tooling/test-household-volume.sh` on every pull request; foundation item
SI-03, option A). On the Free plan a full database goes read-only for every
app in this project, Cre-Grow and Pocket Arcade included, and the device-token
RPCs could otherwise add rows without limit. For calls made through the API
as `anon` or `authenticated` only, the guard refuses (plain message, `P0001`):
a row over its table's size; more than a set number of new rows per table in
any 10 minutes, site-wide; and new rows once the guarded tables together pass
75 MB (about 2.7 MB on 29 November 2026). The syncs (`service_role`), pg_cron
and migrations are never limited, and an upsert that only updates a row is not
counted. **A new table that a public RPC writes goes into
`household_guarded_tables()`, the `.down.sql` list and the test's count,** or
it is unbounded again.

**A new table needs its grants in the same migration that creates it.**
Since 24 November 2026 (`packages/shared/supabase/default_privileges.sql`,
tested by `tooling/test-default-privileges.sh`) a table that `postgres`
creates in `public` gets `select` for `anon` and `authenticated` and every
privilege for `service_role`, and nothing more. Grant only what the table
needs on top: nothing for device-scoped rows, which go through definer RPCs;
an explicit `insert`/`update` only for a table an app writes directly, which
then needs its policies. A table with personal rows also needs RLS and a read
policy that is not `using (true)`, because the default `select` lets the API
see every row RLS allows.

**The API roles read; they never write directly** (23 November 2026,
foundation audit EC-06). The 35 older tables used to give `anon` and
`authenticated` every privilege, held back only by the missing write
policies, and row-level security does not cover `TRUNCATE` at all. They now
keep `select` and nothing else: `packages/shared/supabase/api_write_grants.sql`,
tested by `tooling/test-api-write-grants.sh` on every pull request, which also
calls each app's write RPCs as a visitor to prove the real write paths still
work. Baby Logger's tables are the only direct writes, and
`household_access.sql` covers them. Until 24 November 2026 the project's
default privileges still gave `anon` and `authenticated` every privilege on
each new table; `default_privileges.sql` (above) closed that. Tables
`supabase_admin` creates keep Supabase's own defaults.

Cron jobs in `schema.sql` are deliberately **not** applied by running the file —
schedule them explicitly, once. `cron-log-prune` belongs to no app: it keeps 30
days of pg_cron's own run log (`packages/shared/supabase/cron_log_prune.sql`).

### Edge functions are cron-only, except two

Every function runs with `verify_jwt` off, because pg_cron has no user JWT to
send. Until October 2026 they also checked nothing, so anyone who found a URL
could run any sync or sender as often as they liked. **The eleven cron-driven
functions now answer 403 unless the request carries `x-cron-secret`.**

- The secret is generated in Vault (`cron_secret`) and never leaves the
  database. Each cron job reads it as it fires
  (`jsonb_build_object(…, 'x-cron-secret', (select decrypted_secret …))`).
  Each function's `fromCron()` checks it through `cron_secret_ok()`, which only
  `service_role` may call, before doing anything else. Copy of record:
  `packages/shared/supabase/cron_secret.sql`, including how to rotate it.
- **A new cron-driven function needs both halves:** `fromCron()` at the top of
  its handler, and the header in its cron job. Without the header, its own
  cron gets 403 every run. Without the check, it is open again.
- **`search-pricewatch` and `sport-calendar` deliberately do not check it.**
  The Price Watch app calls the first from the browser, and a phone's calendar
  subscribes to the second. Neither writes anything.
- To run a cron function by hand, call it from SQL with the same header, e.g.
  `select net.http_post(url := '…/functions/v1/sync-f1', headers :=
  jsonb_build_object('x-cron-secret', (select decrypted_secret from
  vault.decrypted_secrets where name = 'cron_secret')))`, then read the reply
  from `net._http_response`. Mind that the senders really send, Meal Prep's
  "Prep day!" in particular.

### Backups

The free plan has no backups you can restore yourself, so
`.github/workflows/backup.yml` takes one every night at 01:30 UTC (and on
demand; weekly until 24 November 2026, see `docs/adr/0001-shared-supabase-project.md`): `tooling/backup-dump.sh` — `pg_dump` of the `public` schema plus
`auth.users` / `auth.identities` as data — checked by
`tooling/backup-check.sh`, gzipped and
**encrypted with `BACKUP_PASSPHRASE` before upload** — this repo is public, and
so are its artifacts to any signed-in GitHub user. Artifacts are kept 90 days.

- It logs in as **`backup_reader`**: login, `bypassrls` (pg_dump refuses
  tables whose RLS would hide rows), `select` on `public` (default privileges
  cover new tables), nothing else.
- **It cannot read `auth` directly, and cannot be made to.** `supabase_admin`
  owns that schema and `postgres` holds `usage` on it without grant option, so
  `grant usage on schema auth` is a silent no-op — the first real run failed
  with "permission denied for schema auth". The users come through
  `backup.auth_users()` / `backup.auth_identities()` instead: `security
  definer` functions in a schema PostgREST does not expose, executable only by
  `backup_reader`. The workflow writes them in COPY format with generated
  columns left out. Its password is
  the `BACKUP_DB_PASSWORD` secret and was set outside migrations so it is not
  in `supabase_migrations`. To rotate it: `alter role backup_reader password
  '…'` and update the secret. To retire backups: `drop role backup_reader`.
- Runners are IPv4-only, so it connects through the session pooler, trying
  both eu-central-1 clusters.
- **Not in the backup:** Vault secrets (VAPID and TMDB keys — regenerate; push
  subscriptions then re-register), pg_cron jobs (documented in each
  `schema.sql`), edge functions (in this repo), and the `backup` schema with
  its two functions and `backup_reader`'s login (the restore creates the role
  without one) — recreate those before the new project's first backup.

**Every backup is restored before it counts.** The `restore-check` job restores
each one, exactly as below, into a throwaway Supabase on the runner and runs
`tooling/restore-check.sh`: every table's row count against the dump, and the
"manifest" (`tooling/backup-manifest.sql` — grants, RLS, policies, triggers,
realtime membership, default privileges) taken from the live project at
backup time against the same query on the restored copy. The first rehearsal
is why. A plain `pg_dump --schema=public` restored badly in four ways, and
three of them failed open:

- It stopped at its own `CREATE SCHEMA public` — the documented restore had
  never worked.
- `--no-privileges`, and then the new project's default privileges, made
  every function anon-executable, including the service_role-only Vault
  getters (`get_*_vapid_private_key`, `get_tmdb_api_key`).
- The signup allowlist trigger lives on `auth.users`, outside `public`, so it
  was simply absent: anyone could sign up, and baby-logger's "any
  authenticated user" policies would then hand them the baby log.
- Realtime membership was dropped (`--no-publications`), so Baby Logger's
  live sync went quiet.

`backup-dump.sh` fixes each and says how in its comments. If the check goes
red, the backup would not have saved you: fix the dump, not the check.

To restore into a fresh project: download the artifact from the Actions run,
then
`gpg -d backup-YYYY-MM-DD.sql.gz.gpg | gunzip > backup.sql` and
`psql "<new project's session-pooler URI>" -v ON_ERROR_STOP=1 -f backup.sql`.
Users load first, so the rows pointing at them resolve; the allowlist trigger
comes last, so it does not fire on them.

## Conventions that matter

**Dates are South African calendar days, not UTC instants.** Every app uses the
same pair:

```ts
export function sastDay(now = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
}
export function addDays(ymd: string, n: number): string {
  const d = new Date(ymd + 'T12:00:00Z');   // midday anchor: no DST/rounding slips
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
```

Do not reach for `toISOString().slice(0,10)` on `new Date()` — between midnight
and 02:00 SAST that is yesterday. **This has already bitten once**: the
dashboard's `fetchMarvel` bounded its query that way, so in those two hours a
film released *yesterday* came back first and the Today card rendered
"Landing next — past · film". Where a query bound and a rendered label both
depend on "today", derive both from `sastDay()` — and have the card refuse to
render a row that is past anyway, so a bad bound cannot reach the screen.

**Currency formatting is hand-rolled, on purpose.** `toLocaleString('en-ZA')`
groups thousands with U+00A0 on Node, a comma in browsers and something else
again on Deno. The same price appears on a card, in a push notification and in
a test, so price-watch formats by hand. Copy that if you need money elsewhere.

**The same goes for month names.** `toLocaleDateString('en-ZA', {month:'short'})`
is "Sept" on Node and "Sep" in a browser, so a test and the card disagree about
the same day — price-watch's `shortDate` takes the day and month from the
stable `en-CA` ISO output and looks the name up in its own array. Locale-format
anything you want to *read*; never anything you want to *assert*.

**Push notifications:** every app has its **own** VAPID keypair. The private key
lives in Supabase Vault as `<app>_vapid_private_key`, read by a
`get_<app>_vapid_private_key()` function granted to `service_role` only. Never
reuse another app's keypair.
The contact given to `setVapidDetails` is the site's address, not an email:
this repo is public. It must be `https:` or `mailto:`, or pushes are refused.

**Notification badges** (`public/badge-96.png`) must be a **solid white
silhouette on transparency**. Android discards colour and keeps only the alpha
channel, so a thin outline or a fully opaque image renders as a white square.
Aim for roughly 15-20% non-transparent coverage. Generate from `badge.svg` with
Playwright and `omitBackground: true`.

**Push subscriptions are one row per device**, collapsed with
`on conflict (device_token_hash) do update`. Getting this wrong caused duplicate
notifications across the whole ecosystem once already.

**Meal Prep recipe steps are scaled by regex, so how you write a quantity
matters.** `src/lib/scale.ts` rescales a number in the prose only when a unit
of food follows it (`cups`, `tsp`, `g`, `ml`, `tins`, `eggs`, …). That
whitelist is what keeps `25 minutes`, `180°C` and `3 cm` safe. Consequences
when writing or editing a step:

- Put the number next to its unit. `2 extra tablespoons` does not scale —
  `2 tablespoons` does.
- Use a unit the list knows, or no number at all. `8 dips` did not scale and
  had to be reworded.
- Never write a per-item amount as a number. "Pour in 60 ml of batter" per
  pancake would double the size of each pancake instead of making more.
- `mealprep_recipes.scalable = false` turns the whole thing off, for recipes
  where the quantity is not really a quantity. An ingredient with `"f": true`
  is exempt on its own — the oil you deep-fry in, the bag of charcoal.

`apps/meal-prep/supabase/seed.sql` is a **real export of all 83 recipes** and
is the copy of record for the content. Regenerate it if you change recipes.
**Check it by running it**, not only by checksum: until October 2026 it wrote
the `scalable` booleans as bare `t` and `f`, so every row failed with
`column "t" does not exist` and the file had never been runnable, though its
content matched. Create the table from `schema.sql` in a throwaway Postgres
(one is installed in the dev container), run the seed, and compare an md5 of
every column per row against the same query on the live table.

**Recipe tags drive the filter chips** (`mealprep_recipes.tags text[]`). They
live at the *end* of `seed.sql` as an explicit `update … where id in (…)`
rather than folded into the big insert, so re-tagging is a one-line diff and
the reasoning stays readable. `high-protein` means a real protein serving in
the dish itself — mac & cheese and nachos are deliberately out — and it
excludes all four seafood recipes, which is the household preference and also
exactly what a naive lean-protein filter would surface first.

## Working practice

- `npm test && npm run build` locally is exactly what CI's `build` job runs,
  in that order. Run both before pushing. CI's `functions` job runs
  `npm run check:functions`, a `deno check` of every edge function: their
  deploy never typechecks, so this is the only thing that does. Run it too
  when you touch `supabase/functions/**`. Its `baby-offline` job runs
  `npm run test:baby-offline` (about 40 seconds): run it when you touch Baby
  Logger's loading, sign-in, queue or service worker. Its `failed-loads` job
  runs `npm run test:failed-loads` (about a minute, or name one app): run it
  when you touch how any other app loads its data.
- **Every schema change ships with its rollback** (foundation audit EC-09):
  a `.down.sql` next to the change that restores the state before it, and a
  throwaway-Postgres test that applies the change, rolls it back and applies
  it again. `household_access.sql` and `api_write_grants.sql` in
  `packages/shared/supabase/`, with their tests in `tooling/`, show the shape.
  Changes from before 23 November 2026 have none; add one if you touch them.
- Tests are vitest, colocated in `src/lib/__tests__/`. Pure logic lives in
  `src/lib/*.ts` with no React or Supabase imports so it is directly testable.
- `.github/workflows/deploy.yml` runs on pushes to `main` **and on pull
  requests**. Its `build` job installs, tests and builds every app; its
  `deploy` job is skipped on a PR, so a pull request gets the checks and never
  the live site. A broken build is caught before merge, not after.
- PRs are **squash-merged**, so the PR body becomes the commit message.
- **Every GitHub Action is pinned to a full commit SHA**, with its version in a
  comment (`uses: actions/checkout@<sha> # v7.0.1`). This repository is public
  and its workflows hold the backup secrets and the Pages deploy token, and a
  tag can be moved to other code. `.github/dependabot.yml` proposes updates
  monthly; never replace a SHA with a tag.
- The site is `https://theflash180.github.io/claude-ecosystem/`.

### Environment notes for agents

- The dev container's proxy blocks `github.io` and `supabase.co` directly. You
  cannot curl the live site or the Supabase REST API. Use the Supabase MCP tools
  for data, and for outbound HTTP to third-party APIs, call it from inside an
  edge function.
- To screenshot an app: build with dummy `VITE_SUPABASE_URL` /
  `VITE_SUPABASE_ANON_KEY` (otherwise the client never initialises and you get
  the empty state), serve `dist` behind a `claude-ecosystem/` path, and
  intercept `**/rest/v1/**` with Playwright to inject realistic rows.
- Chromium is preinstalled at `/opt/pw-browsers`. Do not run
  `playwright install`.
- The headless browser has **no** route to the outside world — it does not use
  the agent proxy, so workout-plan's `raw.githubusercontent.com` exercise photos
  fail to load. `curl` them to disk first and `page.route` them back in.
- `fullPage: true` screenshots blank out `loading="lazy"` images and paint
  `position: fixed` bars in the middle of the page. Take viewport-sized shots
  and scroll instead.
- Supabase MCP SQL calls return `{"status":"cancelled"}` and apply nothing in
  two cases, every time:
  - the SQL has a **semicolon inside a string literal** (a recipe step like
    "on its own; cook the rice"). Write the text without one, because `\u003b`
    in JSON is refused too.
  - it is a **`delete`**, or a **`drop table`** (which times out instead).
    Both are held for a confirmation that never arrives in this environment;
    ask the user to run a drop in the dashboard's SQL editor. Meal Prep recipes can be deleted in the app's
    Manage tab, behind the admin password.

  Re-check the state after any cancelled call before retrying.

## Things learned the hard way

- **The API returns at most 1000 rows per request, and says so quietly.**
  `.limit(2000)` or `.range(0, 49999)` comes back as a 206 with the first 1000
  and no error. Front Row (since retired) asked for 2000 of ~2700 upcoming listings and showed
  about a month ahead, with every undated listing gone; FinTrack Pro's
  (since retired) newest-first load silently dropped its oldest 141
  transactions, and would have dropped another month with every import. Anything that can outgrow
  1000 rows goes through `fetchAllPages` (`packages/shared/src/paging.ts`),
  with a unique column as the last `.order` so pages cannot overlap.
- A source that goes quiet looks identical to "nothing new". Every syncing app
  records adapter health (`*_sources`) and the UI shows a stale-source banner.
- **A sync that only ever adds is half a sync.** `sync-marvel` upserted what
  TMDB returned and never removed what TMDB had dropped, so three titles TMDB
  retracted upstream — including a bogus `movie/1774182` "VisionQuest" sitting
  next to the real `tv/213375` show — stayed on the slate forever, and one of
  them still had an unsent reminder queued. `marvel-prune-titles` did not
  catch them: it only deletes rows **130+ days past release**, and a retracted
  *future* title never reaches that. The reconcile pass has three guards worth
  keeping if you copy it:
  - **It only runs when every page of every query read cleanly.** One bad
    afternoon at TMDB otherwise reads as "Marvel cancelled everything".
    Paging now walks to the last page rather than stopping at 2, because
    "absent from the results" only means "gone" if you saw all the results.
  - **A row is only eligible if this run would have returned it.** Outside the
    120-day discover window, no `tmdb_id`, `manual`, a Sony *show* — absence
    proves nothing about any of those, so they are never candidates.
  - **`missing_since` + a grace period, never delete on first miss.** Same
    shape as price-watch's `delisted_at`. A title that reappears clears the
    stamp and starts over.

  `sync-f1` had the same hole. Its rows are keyed on (round, session), so
  when a round was inserted mid-2026 Singapore moved from round 16 to 17: the
  sprint was written under r17 and the old r16 sprint stayed, and Sport Watch
  showed it twice. It now retires **future, feed-owned** F1 sessions that no
  run has refreshed for `RETIRE_AFTER_DAYS` (3) — `updated_at` is stamped on
  every session the calendar still carries, so it serves as the missing-since
  clock without a new column — and only after a run whose every write landed.
- **Never decide anything from absence on a load that failed.** Sport Watch
  fell back to a bundled `events.json` when its read failed, with ids from
  before the database, so the bell-pruning effect saw every reminded fixture
  as gone: one failed request on a weak signal cleared every bell and then
  deleted them from the server. It now prunes only on a fresh load
  (`fromDb`), and the fallback is the phone's own last good load
  (`lib/eventsCache.ts`) rather than a file nobody kept current, which still
  had August's round numbers in October. Same rule as Marvel's
  `listWatched()` returning null: a failed read is not an empty one.
- Notifiers only record a send **after** delivery succeeds, so a total failure
  retries rather than being silently marked done. **price-watch adds two
  deliberate exceptions**, both meaning "we chose not to send this"
  rather than "we tried and failed": an alert past that run's per-device cap
  (`MAX_PER_DEVICE = 6`), and a device with no push subscription at all. Both
  mark as notified. The second is the one with a consequence — movement that
  happens while notifications are off is burned, so enabling push later starts
  from silence instead of replaying a backlog.
  glovebox does the opposite with the same situation (`continue` without
  marking, so it retries next run). Neither is wrong; just check which kind you
  are editing before copying a notifier.
- A watch/track only reports things that appeared **after it was created**.
  Without that, adding one replays the back catalogue as notifications.
- **Kick-off times are the thing hand-entry gets wrong**, and wrongly by half
  an hour rather than obviously — a Springbok home test is 17:10 for one series
  and 17:40 for another, so a wrong one looks perfectly plausible on the card.
  sport-watch's rugby fixtures now come from **World Rugby's own feed**
  (`api.wr-rims-prod.pulselive.com/rugby/v3/match`, free, no key), which is
  what springboks.rugby and world.rugby are built on. `teams=39` filters
  server-side to the senior men's Springboks, so the U20s, the Springbok Women
  and sevens never come back and no name matching is needed. Times arrive as a
  true epoch in `time.millis` with the venue's `gmtOffset` alongside — never a
  local wall-clock string.
- **`wr_match_id` is what makes a rugby row feed-owned.** `sync-rugby` updates
  date, venue and teams only on rows carrying one, and *claims* a hand-entered
  row the first time it recognises the fixture (same two teams, within 48h)
  instead of inserting a duplicate next to it. A rugby row without one is never
  touched — that is what protects the Nations Championship finals placeholder,
  which has no fixture until the pool standings settle. Same manual-field rule
  as `sync-f1`: channel, note, watch_url, is_special, a non-empty result and
  the competition label are set once and never overwritten.
- **A phone's numeric keypad has no colon on it.** workout-plan's parkrun entry
  asked for "24:53" in one field behind `inputMode="numeric"`, so the time
  could not actually be typed at the finish line — and the fallback, `2453`,
  parsed as *2453 seconds* and silently stored 40:53. It is now two boxes,
  minutes and seconds, with the minutes box handing over focus at two digits.
  `splitTimeText` reads bare digits as mmss and returns null rather than
  guessing. If you build another time or duration field, do the same: never
  ask for a separator the keyboard cannot produce, and never quietly reinterpret
  digits you did not get a separator for.
- Takealot returns two shapes. `buybox_items_type: "summary"` is a **variant
  parent** whose price is the cheapest option, and its
  `is_add_to_cart_available` is false because you must pick a size — reading
  that as "out of stock" silently suppresses alerts for ~40% of results.
- Makro is behind PerimeterX with a CAPTCHA. Not a target.
- Amazon.co.za is not a target either. On 24 December 2026 it answered four of
  five product pages with its robot check when asked from Supabase, where the
  sync runs, and answered search with a challenge page or nothing. The fifth
  page was a marketplace seller's price, which the household does not want
  counted (Amazon's own only). Its official API needs an affiliate account
  with 10 sales in 30 days. The results of the November probe were not kept.
  Each card's "Amazon" button only opens a search there for the person
  to read (`lib/amazon.ts`); nothing fetches or counts it.
