#!/usr/bin/env node
// Every app except Baby Logger (test-baby-offline.mjs) with the server broken,
// in a real browser: the built app, its service worker and a fake server.
// What each case guards against was live until December 2026: a load that
// failed was shown as "0 recipes", "add a vehicle", "nothing tracked yet".
//
//   node tooling/test-failed-loads.mjs            every app
//   node tooling/test-failed-loads.mjs glovebox   one app
import { execFile, execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';

const require = createRequire(import.meta.url);
function playwright() {
  try { return require('playwright'); } catch { /* not local: look globally */ }
  return require(join(execSync('npm root -g').toString().trim(), 'playwright'));
}
const { chromium } = playwright();

const out = mkdtempSync(join(tmpdir(), 'failed-loads-'));
const API = 'http://localhost:59999'; // swapped for each case's own port as it is served
const SHOTS = process.env.SHOTS; // a folder, to look at the screens
const TOKEN_KEY = 'sb-localhost-auth-token';
const UID = '11111111-1111-4111-8111-111111111111';
const PID = '33333333-3333-4333-8333-333333333333';
const DAY = 86400000;
const iso = (days) => new Date(Date.now() + days * DAY).toISOString();
const ymd = (days) => iso(days).slice(0, 10);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function signIn(seconds) {
  const exp = Math.floor(Date.now() / 1000) + seconds;
  return {
    access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, exp, role: 'authenticated' })}.sig`,
    token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r',
    user: { id: UID, aud: 'authenticated', role: 'authenticated', email: 'test@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
  };
}
const HOUSEHOLD = /^(workout_(profile|bodyweight|runs|benchmarks)|babies|feed_events)$/;

const recipe = {
  id: 'stew', name: 'Test stew', emoji: '🍲', meal_type: 'dinner', serves: 4,
  ingredients: [{ n: 'Beef', q: 500, u: 'g', c: 'meat' }], steps: ['Cook it.'],
  total_minutes: 60, scalable: true, tags: [], notes: null, freezer: null,
};
const event = {
  id: 'e1', sport: 'rugby', competition: 'Test cup', home: 'Springboks', away: 'Testland', home_flag: '', away_flag: '',
  event_date: iso(5), venue: 'Ellis Park', result: null, note: null, channel: null, watch_url: null,
  is_special: false, is_conditional: false, date_tbc: false,
};
const price = (days, value) => ({ id: 100 + days, product_id: PID, captured_at: iso(days), price: value, listing_price: null, in_stock: true, stock_status: null });

/** Per app: what the server holds, what then shows (`good`), what must never
 *  show when the server cannot be reached (`lies`), and what shows instead. */
const APPS = {
  'meal-prep': {
    rows: { mealprep_recipes: [recipe], mealprep_cook_list: [{ recipe_id: 'stew', servings: 4 }], mealprep_ticks: [] },
    good: 'Test stew', lies: ['0 recipes', 'Nothing matches'], bare: "Couldn't load the recipes",
  },
  glovebox: {
    rows: {
      glovebox_list_vehicles: [{ id: 'v1', name: 'Test car', make_model: null, reg: 'ABC', disc_expiry: ymd(100) }],
      glovebox_list_people: [],
    },
    good: 'Test car', lies: ['Add a vehicle'], bare: "Couldn't load your vehicles and drivers",
  },
  'marvel-watch': {
    rows: {
      marvel_titles: [
        { id: 'm1', media_type: 'movie', title: 'Test film', release_date: ymd(30), date_tbc: false, universe: 'mcu', is_special: false, manual: false },
        { id: 'm2', media_type: 'movie', title: 'Seen already', release_date: ymd(-10), date_tbc: false, universe: 'mcu', is_special: false, manual: false },
      ],
      marvel_list_watched: [{ title_id: 'm2' }], marvel_list_reminders: [], marvel_sources: [],
    },
    good: 'Test film', lies: ['No dated releases', 'Seen already'], bare: "Couldn't load the releases",
  },
  'price-watch': {
    rows: {
      pricewatch_list_tracks: [{ id: 't1', product_id: PID, retailer: 'takealot', external_id: 'PLID1', title: 'Test nappies', created_at: iso(-20), last_checked_at: iso(0), notify_drop: true }],
      pricewatch_list_links: [], pricewatch_prices: [price(-20, 300), price(-2, 250)], pricewatch_sources: [],
    },
    good: 'Test nappies', lies: ['Nothing tracked yet', 'Watch a price'], bare: "Couldn't load your products",
  },
  'sport-watch': {
    rows: { sport_events: [event], sport_categories: [], sport_sources: [] },
    good: 'Testland', lies: ['No upcoming events'], bare: "Couldn't reach the fixture list",
    old: 'Showing what this phone loaded',
  },
  'workout-plan': {
    signedIn: true, tab: 'Progress',
    rows: {
      workout_profile: [{ id: 1, dob: '1990-01-01', height_cm: 180, sex: 'male', goal: 'cut', target_weight_kg: 80, activity_factor: 1.5, program_id: null, program_started_on: null }],
      workout_programs: [], workout_exercises: [],
      workout_routines: [{ id: 'r1', title: 'Test routine', kind: 'home', subtitle: '', summary: '', est_minutes: 30, workout_routine_exercises: [] }],
      workout_bodyweight: [{ log_date: ymd(-3), weight_kg: 83.4 }],
      workout_runs: [{ run_date: ymd(-3), seconds: 1500, location: 'parkrun', note: '' }], workout_benchmarks: [],
    },
    good: '25:00', lies: ['No runs logged yet', 'Sign in'], bare: "Couldn't load your progress",
  },
  dashboard: {
    signedIn: true,
    rows: {
      ping: [{ id: 1 }], sport_events: [event], workout_profile: [], mealprep_cook_list: [], marvel_titles: [], pricewatch_products: [],
      babies: [{ id: 'b1', name: 'Test', due_date: ymd(-7), birth_date: ymd(-6), week_anchor: null }],
      feed_events: [{ id: 'f1', feed_type: 'breast_left', amount_ml: null, started_at: iso(-0.1) }],
    },
    good: 'right next', lies: ['No feeds logged yet'], bare: "Can't reach the server",
    // The hub keeps no copy: "Fed 2h ago" from this morning would be wrong.
    old: "Can't reach the server",
  },
};

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

/** `mode`: dead (drops every connection), or fail(method, table) → status. */
function startServer(app) {
  const s = { mode: {}, errors: [], bells: new Map(), rows: structuredClone(APPS[app].rows) };
  s.server = createServer((req, res) => {
    if (s.mode.dead) { req.socket.destroy(); return; }
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const url = new URL(req.url, API);
      const send = (status, o) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(o === undefined ? '' : JSON.stringify(o));
      };
      if (url.pathname.startsWith('/auth/')) return send(200, signIn(3600));
      if (url.pathname.startsWith('/rest/')) {
        const table = url.pathname.split('/').pop();
        const status = s.mode.fail?.(req.method, table);
        if (status) return send(status, { message: 'Service Unavailable' });
        if (table === 'workout_log_run') {
          const a = JSON.parse(body);
          s.rows.workout_runs.unshift({ run_date: a.p_date, seconds: a.p_seconds, location: a.p_location, note: '' });
          return send(200, true);
        }
        // Sport Watch's reminders, kept as the real server keeps them.
        if (table === 'push_register') return send(200, true);
        if (table === 'push_set_reminder') { const a = JSON.parse(body); s.bells.set(a.p_event_id, a.p_lead_minutes); return send(200, true); }
        if (table === 'push_remove_reminder') return send(200, s.bells.delete(JSON.parse(body).p_event_id));
        if (table === 'push_list_reminders') return send(200, [...s.bells].map(([event_id, lead_minutes]) => ({ event_id, lead_minutes })));
        // Row-level security: a stranger is answered with nothing, not refused.
        const stranger = HOUSEHOLD.test(table) && req.headers.authorization === 'Bearer anon';
        const rows = stranger ? [] : (s.rows[table] ?? (req.method === 'POST' ? true : []));
        const one = String(req.headers.accept).includes('pgrst.object');
        return send(one && !rows[0] ? 406 : 200, one ? rows[0] ?? { code: 'PGRST116', details: 'The result contains 0 rows', message: '' } : rows);
      }
      const base = `/${app}/`;
      if (!url.pathname.startsWith(base)) return send(404, {});
      const file = join(out, app, url.pathname.slice(base.length) || 'index.html');
      let data;
      try { data = readFileSync(file); } catch { return send(404, {}); }
      if (file.endsWith('.js')) data = data.toString().replaceAll(API, `http://localhost:${s.port}`);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((done) => s.server.listen(0, () => { s.port = s.server.address().port; done(s); }));
}

async function phone(browser, s, app, signedIn = APPS[app].signedIn) {
  const context = await browser.newContext({ viewport: { width: 400, height: 850 } });
  context.setDefaultTimeout(10000);
  if (signedIn) {
    await context.addInitScript(([k, v]) => {
      if (!localStorage.getItem('test:seeded')) { localStorage.setItem(k, v); localStorage.setItem('test:seeded', '1'); }
    }, [TOKEN_KEY, JSON.stringify(signIn(3600))]);
  }
  const p = {
    context, page: null,
    async open() {
      const next = await context.newPage();
      next.on('pageerror', (e) => s.errors.push(e.message));
      await p.page?.close();
      p.page = next;
      await next.goto(`http://localhost:${s.port}/${app}/`);
      if (APPS[app].tab) await p.tap(APPS[app].tab);
    },
    /** Opened once with the server up, its worker installed. */
    async usedBefore() {
      await p.open();
      await p.sees(APPS[app].good);
      await p.page.evaluate(() => navigator.serviceWorker.ready);
      await wait(500);
      await p.open(); // now served by the worker
      await p.sees(APPS[app].good);
      await wait(500);
    },
    expireToken: () => p.page.evaluate(([k, v]) => localStorage.setItem(k, v), [TOKEN_KEY, JSON.stringify(signIn(-60))]),
    text: async () => (await p.page.innerText('body')).replace(/\s+/g, ' '),
    async sees(what, ms = 6000) {
      const end = Date.now() + ms;
      for (;;) {
        const t = await p.text();
        if (t.toLowerCase().includes(what.toLowerCase())) return;
        if (Date.now() > end) throw new Error(`expected "${what}" within ${ms} ms, saw: ${t.slice(0, 400)}`);
        await wait(100);
      }
    },
    async never(list, ms) {
      const end = Date.now() + ms;
      do {
        const t = await p.text();
        const lie = list.find((l) => t.toLowerCase().includes(l.toLowerCase()));
        if (lie) throw new Error(`"${lie}" must not show, saw: ${t.slice(0, 400)}`);
        await wait(100);
      } while (Date.now() < end);
    },
    async gone(what, ms) {
      const end = Date.now() + ms;
      while ((await p.text()).toLowerCase().includes(what.toLowerCase())) {
        if (Date.now() > end) throw new Error(`"${what}" still showing after ${ms} ms`);
        await wait(100);
      }
    },
    tap: (name) => p.page.getByRole('button', { name }).first().click(),
    comeBack: () => p.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))),
    shot: async (name) => { if (SHOTS) await p.page.screenshot({ path: join(SHOTS, `${app}-${name}.png`) }); },
  };
  return p;
}

const down = () => 503;
const CASES = [];
for (const [app, a] of Object.entries(APPS)) {
  CASES.push([app, 'first open, server down: says so, claims nothing, recovers by itself', async (b, s) => {
    s.mode = { fail: down };
    const p = await phone(b, s, app);
    await p.open();
    await p.sees(a.bare, 12000);
    await p.never(a.lies, 1500);
    await p.shot('bare');
    s.mode = {};
    await p.comeBack();
    await p.sees(a.good);
    await p.never([a.bare], 300);
  }]);
  CASES.push([app, 'used before, no signal: the last good copy, with its age', async (b, s) => {
    const p = await phone(b, s, app);
    await p.usedBefore();
    if (a.signedIn) await p.expireToken();
    s.mode = { dead: true };
    await p.open();
    await p.sees(a.old ?? "Can't reach the server. This is from", 25000);
    if (!(app === 'dashboard')) await p.sees(a.good, 100);
    await p.never(a.lies, 1500);
    await p.shot('old');
    s.mode = {};
    await p.comeBack();
    // A phone that failed to renew its sign-in can take a minute to try again.
    await p.gone(a.old ?? 'This is from', a.signedIn ? 75000 : 12000);
    await p.sees(a.good, a.signedIn ? 20000 : 1000);
  }]);
}

CASES.push(['meal-prep', 'a failed refresh does not blank the shopping list, and a failed tick is taken back', async (b, s) => {
  const p = await phone(b, s, 'meal-prep');
  await p.open();
  await p.sees('Test stew');
  await p.tap('Shopping');
  await p.sees('Beef');
  s.mode = { fail: down };
  await p.comeBack();
  await p.sees("Can't reach the server", 12000);
  await p.sees('Beef', 100);
  await p.page.getByText('Beef').first().click();
  await p.sees("Couldn't save that tick", 12000);
  await p.sees('Beef', 100);
  await p.shot('shopping');
}]);
CASES.push(['meal-prep', 'the shopping list alone failing says so, not "empty"', async (b, s) => {
  s.mode = { fail: (m, t) => (t === 'mealprep_ticks' ? 503 : 0) };
  const p = await phone(b, s, 'meal-prep');
  await p.open();
  await p.sees('Test stew');
  await p.tap('Shopping');
  await p.sees("Couldn't load the shopping list", 12000);
}]);
CASES.push(['price-watch', 'history alone failing: no card without its prices', async (b, s) => {
  s.mode = { fail: (m, t) => (t === 'pricewatch_prices' ? 503 : 0) };
  const p = await phone(b, s, 'price-watch');
  await p.open();
  await p.sees("Couldn't load your products", 12000);
}]);
CASES.push(['workout-plan', 'signed out: the sign-in form, and no copy of the log left', async (b, s) => {
  const p = await phone(b, s, 'workout-plan');
  await p.usedBefore();
  await p.page.evaluate((k) => localStorage.removeItem(k), TOKEN_KEY);
  await p.open();
  await p.sees('Sign in');
  await p.never(['25:00'], 500);
  await wait(300);
  const left = await p.page.evaluate(async () => {
    const found = [];
    for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) found.push(r.url);
    return found.filter((u) => /personal|rest\/v1/.test(u));
  });
  if (left.length) throw new Error(`left on the phone: ${left}`);
}]);
CASES.push(['workout-plan', 'a run saved while the re-read fails keeps the others', async (b, s) => {
  const p = await phone(b, s, 'workout-plan');
  await p.open();
  await p.sees('25:00');
  s.mode = { fail: (m, t) => (t === 'workout_runs' ? 503 : 0) };
  await p.page.getByRole('button', { name: 'Log', exact: true }).nth(1).click();
  const boxes = p.page.locator('input[inputmode=numeric]');
  await boxes.nth(0).fill('24');
  await boxes.nth(1).fill('30');
  await p.page.getByRole('button', { name: /save/i }).first().click();
  await p.sees("Can't reach the server", 12000);
  await p.sees('25:00', 100);
  s.mode = {};
  await p.comeBack();
  await p.sees('24:30');
}]);
CASES.push(['dashboard', 'one source failing is named, the rest still show', async (b, s) => {
  s.mode = { fail: (m, t) => (t === 'feed_events' ? 503 : 0) };
  const p = await phone(b, s, 'dashboard');
  await p.open();
  await p.sees("Couldn't check Baby Logger", 12000);
  await p.sees('Testland', 100);
  await p.never(['No feeds logged yet'], 500);
  await p.shot('one-failed');
}]);
CASES.push(['dashboard', 'a stranger sees no baby and no complaint', async (b, s) => {
  const p = await phone(b, s, 'dashboard', false);
  await p.open();
  await p.sees('Testland');
  await p.never(["Couldn't check", 'right next'], 1500);
}]);
CASES.push(['dashboard', 'left open: coming back reads the feed the other phone logged', async (b, s) => {
  const p = await phone(b, s, 'dashboard');
  await p.open();
  await p.sees('Fed 2h');
  s.rows.feed_events = [{ id: 'f2', feed_type: 'breast_right', amount_ml: null, started_at: iso(0) }];
  await p.comeBack();
  await p.sees('Fed just now', 3000);
  await p.sees('left next', 100);
}]);
CASES.push(['dashboard', 'left open, no signal: says when it last knew, and stops counting', async (b, s) => {
  const p = await phone(b, s, 'dashboard');
  await p.open();
  await p.page.clock.install();
  await p.page.reload();
  await p.sees('Fed 2h');
  s.mode = { dead: true };
  await p.page.clock.fastForward('02:00:00');
  await p.comeBack();
  await p.sees('Last known feed', 3000);
  await p.never(['Fed '], 500);
  await p.sees('Still trying', 12000);
  await p.shot('left-open');
}]);
CASES.push(['dashboard', 'the phone\'s own cars and targets show; a phone without them says it is quiet', async (b, s) => {
  s.rows = {
    ...s.rows, sport_events: [], pricewatch_prices: [price(0, 480)],
    glovebox_list_vehicles: [{ id: 'v1', name: 'Test car', disc_expiry: ymd(9), service_due: null }],
    glovebox_list_people: [], pricewatch_list_links: [],
    pricewatch_list_tracks: [{ id: 't1', product_id: PID, title: 'Test nappies', target_price: 500, last_checked_at: iso(0), delisted_at: null }],
  };
  const p = await phone(b, s, 'dashboard');
  await p.open();
  await p.sees('Nothing else needs you today');
  await p.never(['Test car', 'Test nappies'], 300);
  await p.page.evaluate(() => { for (const a of ['glovebox', 'price-watch']) localStorage.setItem(`${a}:device-token`, 'x'.repeat(36)); });
  await p.comeBack();
  await p.sees('Test car: licence disc expires');
  await p.sees('Test nappies');
  await p.sees('R480', 100);
  await p.never(['Nothing else'], 300);
  await p.shot('own');
}]);

/** Notifications allowed, with a push subscription that needs no push service. */
const allowPush = (p) => p.context.addInitScript(() => {
  window.Notification = class { static permission = 'granted'; static requestPermission = async () => 'granted'; };
  const sub = { endpoint: 'https://push.example/1', toJSON: () => ({ keys: { p256dh: 'p', auth: 'a' } }) };
  Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { get: () => ({ getSubscription: async () => null, subscribe: async () => sub }) });
});
CASES.push(['sport-watch', 'the bell says "set" only once the server has it, and keeps trying', async (b, s) => {
  const p = await phone(b, s, 'sport-watch');
  await allowPush(p);
  await p.open();
  await p.sees('Testland');
  s.mode = { fail: (m, t) => (t === 'push_set_reminder' ? 503 : 0) };
  await p.tap(/Remind me about/);
  await p.sees('Not set yet');
  await p.never(['Reminder set'], 1000);
  await p.sees("haven't all reached the server", 100);
  await p.shot('bell-failed');
  s.mode = {};
  await p.comeBack();
  await p.gone("haven't all reached the server", 5000);
  if (s.bells.get('e1') !== 60) throw new Error('the reminder never reached the server');
  await p.tap(/Show 1 reminder/);
  s.mode = { fail: (m, t) => (t === 'push_set_reminder' ? 503 : 0) };
  await p.page.locator('select').selectOption('1440');
  await p.sees('Not changed yet');
  await p.shot('reminders');
  s.mode = {};
  await p.open(); // closed and opened again: the change still has to arrive
  for (let i = 0; i < 50 && s.bells.get('e1') !== 1440; i++) await wait(100);
  if (s.bells.get('e1') !== 1440) throw new Error('the new time never reached the server');
  await p.tap(/Remove reminder for/);
  await p.sees('Reminder removed');
  if (s.bells.size) throw new Error('still on the server');
}]);
CASES.push(['sport-watch', 'left open: coming back reads a moved kick-off, and says so when it cannot', async (b, s) => {
  const p = await phone(b, s, 'sport-watch');
  await p.open();
  await p.page.clock.install();
  await p.page.reload();
  await p.sees('Testland');
  s.rows.sport_events = [{ ...event, away: 'Movedland' }];
  await p.page.clock.fastForward('02:00:00');
  await p.comeBack();
  await p.sees('Movedland', 3000);
  s.mode = { fail: down };
  await p.page.clock.fastForward('02:00:00');
  await p.comeBack();
  await p.sees('Showing what this phone loaded', 12000);
  await p.sees('Movedland', 100);
}]);
CASES.push(['sport-watch', 'no confirmed time: no made-up one, and the F1 gap is explained', async (b, s) => {
  const at = `${ymd(20)}T10:00:00Z`;
  const past = { ...event, away: null, home_flag: '', event_date: iso(-9) };
  s.rows.sport_events = [
    { ...past, id: 'q', sport: 'f1', home: 'Old GP · Qualifying', f1_session: 'qualifying' },
    { ...past, id: 'r', sport: 'f1', home: 'Old GP', f1_session: 'race', result: '🏆 A Winner (Team)' },
    { ...past, id: 'm', sport: 'mma', home: 'Old fight', event_date: iso(-90) },
    event, { ...event, id: 'e2', away: 'Fijiland', event_date: at, time_tbc: true },
  ];
  const p = await phone(b, s, 'sport-watch');
  await allowPush(p);
  await p.open();
  await p.sees('Fijiland');
  await p.sees('time not confirmed yet', 100);
  await p.sees("F1 calendar isn't out yet", 100);
  await p.sees('🏆 A Winner', 100);
  await p.never(['12:00', 'Qualifying', 'MMA', 'Old fight'], 300);
  await p.tap('Remind me about Springboks vs Fijiland');
  await p.sees('It waits for the start time');
  await p.shot('list');
}]);

let failed = 0;
const only = process.argv[2] ?? '';
const wanted = CASES.filter(([app]) => app.includes(only));
if (wanted.length === 0) throw new Error(`no app matches "${only}"`);
try {
  const run = promisify(execFile);
  await Promise.all([...new Set(wanted.map(([app]) => app))].map((app) => run(
    'npx', ['vite', 'build', '--outDir', join(out, app), '--emptyOutDir', '--logLevel', 'warn'],
    { cwd: join(import.meta.dirname, '..', 'apps', app), env: { ...process.env, VITE_BASE: `/${app}/`, VITE_SUPABASE_URL: API, VITE_SUPABASE_ANON_KEY: 'anon', VITE_APPS: '[]' } },
  )));
  const browser = await chromium.launch();
  const queue = [...wanted];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [app, name, test] = next;
      const s = await startServer(app);
      try {
        await test(browser, s);
        if (s.errors.length) throw new Error(`page error: ${s.errors[0]}`);
        console.log(`ok    ${app}: ${name}`);
      } catch (e) {
        failed++;
        console.log(`FAIL  ${app}: ${name}\n      ${[...e.message.split('\n').slice(0, 4), ...s.errors.slice(0, 2)].join('\n      ')}`);
      }
    }
  }));
  await browser.close();
} finally {
  rmSync(out, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} failed` : '\nNo app shows a failed load as an empty one.');
process.exit(failed ? 1 : 0);
