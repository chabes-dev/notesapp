// End-to-end checks in headless Chromium. `npm run e2e` runs all; `npm run e2e -- name1 name2` runs some.
import { execSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

execSync('node build.mjs', { stdio: 'ignore' });
const ROOT = path.resolve('dist'), SEED = fs.readFileSync('tests/seed-old.js', 'utf8');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__blank') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>blank</title>'); }
  const file = path.join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end('nope'); }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(8765);
const URL0 = 'http://localhost:8765';

const browser = await chromium.launch();
async function fresh(opts = {}) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(SEED);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  return { ctx, page };
}
const boot = async page => { await page.goto(URL0 + '/'); await page.waitForFunction(() => window.__ready === true, null, { timeout: 8000 }); };
const blank = page => page.goto(URL0 + '/__blank');
const day = 86400000, T0 = Date.UTC(2026, 10, 1);
const oldNote = (id, text, extra = {}) => ({ id, folder: 'notes', doc: { type: 'doc', content: text.split('\n').map(l => ({ type: 'paragraph', content: [{ type: 'text', text: l }] })) }, text, title: text.split('\n')[0], snippet: '', created: T0, updated: T0 + day, pinned: false, deleted: 0, ...extra });
const docs = page => page.evaluate(() => window.__readStore('writer', 'docs'));
const assert = (c, msg) => { if (!c) throw new Error(msg); };

const checks = {};
const check = (name, fn) => { checks[name] = fn; };

/* ---------- Task 2: storage and migration ---------- */
const seed3 = async page => { await blank(page); await page.evaluate(n => window.__seedOld(n, [{ id: 'f1', name: 'Work' }]), [
  oldNote('a', 'Alpha title\nfirst body'),
  { ...oldNote('b', 'Beta never edited\nline'), doc: null, folder: 'f1' },
  oldNote('c', 'Gone note', { deleted: T0 + 2 * day }),
]); };
check('migratesAllNotes', async ({ page }) => {
  await seed3(page); await boot(page);
  const d = (await docs(page)).sort((x, y) => x.id.localeCompare(y.id));
  assert(d.length === 2, 'expected 2 docs, got ' + d.length);
  assert(d[0].id === 'a' && d[0].text === 'Alpha title\n\nfirst body\n', 'a text: ' + JSON.stringify(d[0].text));
  assert(d[1].text === 'Beta never edited\n\nline\n', 'b text: ' + JSON.stringify(d[1].text));
  assert(d[0].created === T0 && d[0].updated === T0 + day, 'timestamps kept');
  assert(d[1].folder === 'Work' && d[0].folder === null, 'folders: ' + d[1].folder + ' / ' + d[0].folder);
});
check('migrationIsIdempotent', async ({ page }) => {
  await seed3(page); await boot(page); await boot(page);
  assert((await docs(page)).length === 2, 'duplicates after second boot');
});
check('resyncsNewerOldNote', async ({ page }) => {
  await seed3(page); await boot(page);
  await blank(page); await page.evaluate(n => window.__putStore('notes-app', 'notes', n), oldNote('a', 'Alpha title\nchanged in old app', { updated: T0 + 3 * day }));
  await boot(page);
  const a = (await docs(page)).find(x => x.id === 'a');
  assert(a.text === 'Alpha title\n\nchanged in old app\n', 'not resynced: ' + JSON.stringify(a.text));
});
check('keepsWriterEdits', async ({ page }) => {
  await seed3(page); await boot(page);
  const a = (await docs(page)).find(x => x.id === 'a');
  await page.evaluate(d => window.__putStore('writer', 'docs', d), { ...a, text: 'Mine now\n', updated: Date.now() });
  await blank(page); await page.evaluate(n => window.__putStore('notes-app', 'notes', n), oldNote('a', 'Alpha title\nold app edit', { updated: T0 + 3 * day }));
  await boot(page);
  const a2 = (await docs(page)).find(x => x.id === 'a');
  assert(a2.text === 'Mine now\n', 'writer edit overwritten: ' + JSON.stringify(a2.text));
});
check('oldDbUntouched', async ({ page }) => {
  await seed3(page);
  const before = JSON.stringify(await page.evaluate(() => Promise.all([window.__readStore('notes-app', 'notes'), window.__readStore('notes-app', 'meta')])));
  await boot(page);
  const after = JSON.stringify(await page.evaluate(() => Promise.all([window.__readStore('notes-app', 'notes'), window.__readStore('notes-app', 'meta')])));
  assert(before === after, 'old database changed');
});
check('noOldDbNoCrash', async ({ page }) => {
  await boot(page);
  assert((await docs(page)).length === 0, 'library not empty');
  const names = await page.evaluate(async () => (await indexedDB.databases()).map(d => d.name));
  assert(!names.includes('notes-app'), 'created notes-app: ' + names);
  assert(!page.errors.length, page.errors.join('; '));
});

/* ---------- run ---------- */
const only = process.argv.slice(2);
let failed = 0;
for (const [name, fn] of Object.entries(checks)) {
  if (only.length && !only.includes(name)) continue;
  const env = await fresh();
  try { await fn(env); if (env.page.errors.length) throw new Error('page errors: ' + env.page.errors.join('; ')); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name + ':', e.message.split('\n')[0]); }
  await env.ctx.close();
}
await browser.close(); server.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
