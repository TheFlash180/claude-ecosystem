#!/usr/bin/env node
// Baby Logger on a bad signal, in a real browser: the built app, its service
// worker, and a fake server that can be slow, broken or gone. Every case here
// is a fault the app once had while all its unit tests passed (December 2026).
//
//   node tooling/test-baby-offline.mjs            all cases, side by side
//   node tooling/test-baby-offline.mjs slow       cases whose name matches
//
// Needs `playwright` with a Chromium: preinstalled in the dev container,
// installed by the job in CI (deploy.yml).
import { execFileSync, execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

const require = createRequire(import.meta.url);
function playwright() {
  try { return require('playwright'); } catch { /* not local: look globally */ }
  return require(join(execSync('npm root -g').toString().trim(), 'playwright'));
}
const { chromium } = playwright();

const app = join(import.meta.dirname, '..', 'apps', 'baby-logger');
const out = mkdtempSync(join(tmpdir(), 'baby-offline-'));
const BASE = '/baby-logger/';
// Written into the build, then swapped for each case's own port as it is
// served, so the cases cannot see each other's server.
const API = 'http://localhost:59999';
const TOKEN_KEY = 'sb-localhost-auth-token';

const UID = '11111111-1111-4111-8111-111111111111';
const BABY = {
  id: '22222222-2222-4222-8222-222222222222', name: 'Test', due_date: '2026-12-17',
  birth_date: new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10), birth_weight_g: 3000,
  week_anchor: null, created_at: '2026-01-01T00:00:00Z',
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function signIn(seconds) {
  const exp = Math.floor(Date.now() / 1000) + seconds;
  return {
    access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, exp, role: 'authenticated' })}.sig`,
    token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r',
    user: { id: UID, aud: 'authenticated', role: 'authenticated', email: 'test@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
  };
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

/** One case's server. `mode`: dead (drops every connection), delay (ms per
 *  read), fail(method, table) → [status, body], refreshStatus. */
function startServer() {
  const s = { mode: {}, posts: [], rows: { profiles: [{ id: UID, display_name: 'T' }], babies: [BABY] } };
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
      if (url.pathname.startsWith('/auth/')) {
        const bad = s.mode.refreshStatus;
        return bad ? send(bad, { code: 'refresh_token_not_found', message: 'Invalid Refresh Token' }) : send(200, signIn(3600));
      }
      if (url.pathname.startsWith('/rest/')) {
        const table = url.pathname.split('/').pop();
        if (req.headers.authorization === 'Bearer anon') return send(401, { code: '42501', message: `permission denied for table ${table}` });
        const failure = s.mode.fail?.(req.method, table);
        if (failure) return send(...failure);
        const rows = (s.rows[table] ??= []);
        const id = url.searchParams.get('id')?.replace('eq.', '');
        if (req.method === 'POST') {
          const row = JSON.parse(body);
          s.posts.push(table);
          if (rows.some((r) => r.id === row.id)) return send(409, { code: '23505', message: `duplicate key value violates unique constraint "${table}_pkey"` });
          rows.unshift(row);
          return send(201);
        }
        if (req.method === 'DELETE') { s.rows[table] = rows.filter((r) => r.id !== id); return send(204); }
        if (req.method === 'PATCH') { s.rows[table] = rows.map((r) => (r.id === id ? { ...r, ...JSON.parse(body) } : r)); return send(204); }
        const found = id ? rows.filter((r) => r.id === id) : rows;
        const one = String(req.headers.accept).includes('pgrst.object'); // .single()
        return void setTimeout(() => send(200, one ? found[0] : found), s.mode.delay ?? 0);
      }
      if (!url.pathname.startsWith(BASE)) return send(404, {});
      const file = join(out, url.pathname.slice(BASE.length) || 'index.html');
      let data;
      try { data = readFileSync(file); } catch { return send(404, {}); }
      if (file.endsWith('.js')) data = data.toString().replaceAll(API, `http://localhost:${s.port}`);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((done) => s.server.listen(0, () => { s.port = s.server.address().port; done(s); }));
}

const LOGIN = 'Sign in to continue';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const down = () => [503, { message: 'Service Unavailable' }];
const bottle = (id, ml) => ({
  id, baby_id: BABY.id, logged_by: UID, feed_type: 'bottle', started_at: new Date().toISOString(),
  duration_minutes: null, amount_ml: ml, notes: null, created_at: new Date().toISOString(),
});

/** A phone: `token` seconds of sign-in left, or null for signed out. */
async function phone(browser, s, token = 3600) {
  const context = await browser.newContext({ viewport: { width: 400, height: 850 } });
  context.setDefaultTimeout(10000);
  if (token !== null) {
    await context.addInitScript(([k, v]) => {
      if (!localStorage.getItem('test:seeded')) { localStorage.setItem(k, v); localStorage.setItem('test:seeded', '1'); }
    }, [TOKEN_KEY, JSON.stringify(signIn(token))]);
  }
  const url = `http://localhost:${s.port}${BASE}`;
  const p = {
    page: null,
    async open() {
      const next = await context.newPage();
      await p.page?.close();
      p.page = next;
      await next.goto(url);
    },
    text: async () => (await p.page.innerText('body')).replace(/\s+/g, ' '),
    async sees(what, ms = 5000) {
      const end = Date.now() + ms;
      for (;;) {
        const t = await p.text();
        if (t.includes(what)) return;
        if (Date.now() > end) throw new Error(`expected "${what}" within ${ms} ms, saw: ${t.slice(0, 300)}`);
        await wait(100);
      }
    },
    async never(what, ms) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const t = await p.text();
        if (t.includes(what)) throw new Error(`"${what}" appeared: ${t.slice(0, 300)}`);
        await wait(200);
      }
    },
    /** Used once with a good signal, then closed: worker and data in place. */
    async usedBefore() {
      await p.open();
      await p.sees('Nappies today');
      await p.page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await wait(800);
    },
    async expireToken() {
      await p.page.evaluate(([k, v]) => localStorage.setItem(k, v), [TOKEN_KEY, JSON.stringify(signIn(-600))]);
    },
    tap: (name) => p.page.getByRole('button', { name }).first().click(),
    async logNappy() { await p.tap('Nappy'); await p.tap('Wet'); },
    /** A tap on the notification, delivered to the real worker. Opening a
     *  window needs a real tap, so that part is refused here. */
    async tapNotification(action) {
      const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
      await worker.evaluate(async (act) => {
        const e = new Event('notificationclick');
        let work;
        Object.assign(e, { action: act, notification: { close() {} }, waitUntil: (w) => { work = w; } });
        self.dispatchEvent(e);
        await work.catch(() => {});
      }, action);
    },
    async closeApp() {
      const other = await context.newPage(); // the browser stays open
      await p.page.close();
      p.page = null;
      return other;
    },
    /** Coming back to the app, as unlocking the phone does. */
    comeBack: () => p.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))),
    queue: () => p.page.evaluate(() => JSON.parse(localStorage.getItem('baby-logger:event-queue') ?? '[]').length),
  };
  return p;
}
async function until(check, what, ms = 25000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await wait(150);
  }
}
function equal(got, want, what) {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
}

const CASES = {
  'no signal, sign-in run out: opens at once, logs, and syncs once': async (b, s) => {
    const p = await phone(b, s);
    await p.usedBefore();
    await p.expireToken();
    s.mode = { dead: true };
    await p.open();
    await p.sees('Nappies today', 2500);
    await p.logNappy();
    await p.sees('waiting to sync', 8000);
    await p.sees("Can't reach the server", 8000);
    s.mode = {};
    await p.comeBack();
    await until(() => s.rows.nappy_events?.length === 1, 'the nappy reaches the server');
    await until(async () => (await p.queue()) === 0, 'the queue empties');
    equal(s.posts, ['nappy_events'], 'writes');
  },
  'no signal, sign-in run out: never the login screen': async (b, s) => {
    const p = await phone(b, s);
    await p.usedBefore();
    await p.expireToken();
    s.mode = { dead: true };
    await p.open();
    await p.sees('Nappies today', 2500);
    // The library gives up after about 30 seconds of retries, and that is
    // when the login screen used to appear.
    await p.never(LOGIN, 33000);
    await p.sees('Nappies today', 100);
  },
  'first open on a phone with no signal: says so, keeps the sign-in, recovers': async (b, s) => {
    s.mode = { fail: down };
    const p = await phone(b, s);
    await p.open();
    await p.sees("Can't reach the server", 12000);
    await p.never(LOGIN, 1500);
    s.mode = {};
    await p.tap('Try again');
    await p.sees('Nappies today', 12000);
    equal(s.posts, [], 'writes');
  },
  'one failed read of the baby: creates nothing, changes nothing': async (b, s) => {
    const p = await phone(b, s);
    await p.usedBefore();
    s.mode = { fail: (m, t) => (m === 'GET' && t === 'babies' ? down() : null) };
    await p.open();
    await p.sees('Nappies today');
    await p.never('any moment', 6000);
    equal(s.posts, [], 'writes');
    equal(s.rows.babies.length, 1, 'babies');
  },
  'server down while saving: kept, then synced': async (b, s) => {
    const p = await phone(b, s);
    await p.open();
    await p.sees('Nappies today');
    s.mode = { fail: (m) => (m === 'POST' ? down() : null) };
    await p.logNappy();
    await p.sees('1 saved event on this phone');
    await wait(1500); // the first flush has been refused by now too
    equal(await p.queue(), 1, 'queue');
    s.mode = {};
    await p.comeBack();
    await until(() => s.rows.nappy_events?.length === 1, 'the nappy reaches the server');
    await until(async () => (await p.queue()) === 0, 'the queue empties');
    await p.never('waiting to sync', 500);
  },
  'slow signal: old rows say how old they are, then the new feed shows': async (b, s) => {
    const p = await phone(b, s);
    await p.usedBefore();
    s.rows.feed_events = [bottle('f-other-phone', 77)]; // logged on the other phone
    s.mode = { delay: 5000 };
    await p.open();
    await p.sees('Checking for newer entries', 4000);
    await p.sees('77', 9000);
    await p.never('Checking for newer entries', 1000);
  },
  'a sync does not close the form being filled in': async (b, s) => {
    const p = await phone(b, s);
    await p.open();
    await p.sees('Nappies today');
    s.mode = { fail: (m) => (m === 'POST' ? down() : null) };
    await p.logNappy();
    await p.sees('waiting to sync');
    await p.tap('Weight');
    const box = p.page.locator('input').first();
    await box.fill('3120');
    s.mode = {};
    await p.comeBack();
    await until(() => s.rows.nappy_events?.length === 1, 'the nappy reaches the server');
    await wait(1500);
    equal(await box.inputValue(), '3120', 'what was typed');
  },
  'one tap logs a feed with no signal: the right side, and only once': async (b, s) => {
    s.rows.feed_events = [{ ...bottle('f-before', null), feed_type: 'breast_left', started_at: new Date(Date.now() - 7200000).toISOString() }];
    const p = await phone(b, s);
    await p.usedBefore();
    s.mode = { dead: true };
    await p.page.getByRole('button', { name: 'Fed now · right side' }).dblclick();
    await p.sees('Feed logged · right side');
    await p.sees('Feeds 2', 1000); // counted at once, not at the next clock tick
    await wait(500);
    s.mode = {};
    await p.comeBack();
    await until(() => s.rows.feed_events.length === 2, 'the feed reaches the server');
    await until(async () => (await p.queue()) === 0, 'the queue empties');
    equal([s.posts, s.rows.feed_events[0].feed_type], [['feed_events'], 'breast_right'], 'saved');
    await wait(4000);
    await p.page.getByRole('button', { name: 'Fed now · left side' }).click(); // sides swap
    await p.sees('Feed logged · left side');
    await p.tap('Undo');
    await until(() => s.rows.feed_events.length === 2 && s.posts.length === 2, 'undo removes it again');
  },
  'Fed on the notification: logged at the time of the tap, open or not': async (b, s) => {
    const p = await phone(b, s);
    await p.usedBefore();
    await p.tapNotification('breast_right'); // app open
    await p.sees('Feed logged · right side');
    await until(() => s.rows.feed_events?.length === 1, 'the feed reaches the server');
    const elsewhere = await p.closeApp();
    const at = Date.now();
    await p.tapNotification('breast_left'); // app closed
    await p.tapNotification(''); // the notification itself: opens, logs nothing
    await wait(1500);
    await p.open();
    await elsewhere.close();
    await p.sees('Feed logged · left side');
    await until(() => s.rows.feed_events.length === 2, 'the second feed reaches the server');
    const off = Math.abs(Date.parse(s.rows.feed_events[0].started_at) - at);
    if (off > 1000) throw new Error(`logged ${off} ms from the tap`);
    await p.open();
    await p.sees('Nappies today');
    await wait(1500);
    equal(s.posts.length, 2, 'writes after opening again');
  },
  'a row the server refuses is shown, not dropped': async (b, s) => {
    const p = await phone(b, s);
    await p.open();
    await p.sees('Nappies today');
    s.mode = { fail: (m) => (m === 'POST' ? down() : null) };
    await p.logNappy();
    await p.sees('waiting to sync');
    s.mode = { fail: (m) => (m === 'POST' ? [400, { code: '23514', message: 'violates check constraint' }] : null) };
    await p.comeBack();
    await p.sees('The server refused a saved change: nappy');
    s.mode = {};
    await p.tap('Try again');
    await until(() => s.rows.nappy_events?.length === 1, 'the nappy reaches the server');
    await p.never('The server refused', 500);
  },
  'really signed out: the login screen, with nothing left behind but the queue': async (b, s) => {
    const p = await phone(b, s);
    await p.usedBefore();
    s.mode = { fail: (m) => (m === 'POST' ? down() : null) };
    await p.logNappy();
    await p.sees('waiting to sync');
    await p.expireToken();
    // Entries stay refused: a retry already on its way would otherwise land
    // now, and leave nothing on the phone to keep.
    s.mode = { ...s.mode, refreshStatus: 400 };
    await p.open();
    await p.sees(LOGIN, 12000);
    await p.sees('1 entry is safe on this phone');
    equal(await p.page.evaluate(() => [localStorage.getItem('baby-logger:household'), localStorage.getItem('baby-logger:events')]), [null, null], 'baby data on the phone');
    s.mode = {};
    await p.page.fill('input[type=email]', 'test@example.com');
    await p.page.fill('input[type=password]', 'password');
    await p.tap('Sign In');
    await p.sees('Nappies today', 12000);
    await until(() => s.rows.nappy_events?.length === 1, 'the nappy reaches the server');
  },
};

let failed = 0;
try {
  execFileSync('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'warn'], {
    cwd: app, stdio: 'inherit',
    env: { ...process.env, VITE_BASE: BASE, VITE_SUPABASE_URL: API, VITE_SUPABASE_ANON_KEY: 'anon' },
  });
  const browser = await chromium.launch();
  const wanted = Object.entries(CASES).filter(([name]) => name.includes(process.argv[2] ?? ''));
  if (wanted.length === 0) throw new Error(`no case matches "${process.argv[2]}"`);
  await Promise.all(wanted.map(async ([name, run]) => {
    const s = await startServer();
    try {
      await run(browser, s);
      console.log(`ok    ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join('\n      ')}`);
    }
  }));
  await browser.close();
} finally {
  rmSync(out, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} failed` : '\nBaby Logger holds up on a bad signal.');
process.exit(failed ? 1 : 0);
