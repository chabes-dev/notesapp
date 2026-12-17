// The real upgrade path: notes written in the live notes app, then the writer arrives
// through the service worker while that window is open, exactly like the installed app.
// Usage: node tests/upgrade-from-notes.mjs <notes-app dist dir> <writer dist dir>
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const [OLD, NEW] = process.argv.slice(2).map(p => path.resolve(p));
let ROOT = OLD;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x').pathname;
  const file = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(8766);
const fail = msg => { console.log('FAIL', msg); process.exitCode = 1; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upgrade-'));
const ctx = await chromium.launchPersistentContext(dir, { viewport: { width: 1200, height: 800 } });
const page = ctx.pages()[0] || await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
const readAll = (db, store) => page.evaluate(([db, store]) => new Promise(res => {
  const r = indexedDB.open(db); r.onupgradeneeded = () => r.transaction.abort(); r.onerror = () => res(null);
  r.onsuccess = () => { const d = r.result; if (!d.objectStoreNames.contains(store)) return res(null); const g = d.transaction(store).objectStore(store).getAll(); g.onsuccess = () => { d.close(); res(g.result); }; };
}), [db, store]);

// 1. The live notes app: two notes, one with bold, a list and a heading.
await page.goto('http://localhost:8766/');
await page.waitForSelector('.ProseMirror');
await page.evaluate(() => navigator.serviceWorker.ready);
await page.reload(); await page.waitForSelector('.ProseMirror');   // like his Mac: a service worker already controls the app
if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) fail('no controlling service worker after reload');
await page.click('.ProseMirror');
await page.keyboard.press('Control+KeyA');
await page.keyboard.type('Brief for the client\nThe tension is ');
await page.keyboard.press('Control+KeyB'); await page.keyboard.type('trust'); await page.keyboard.press('Control+KeyB');
await page.keyboard.type(' not price.\n- first point\nsecond point\n\n');
await page.keyboard.press('Control+Shift+KeyH'); await page.keyboard.type('Next steps');
await page.waitForTimeout(800);
await page.evaluate(() => document.querySelector('#compose').click()); await page.waitForTimeout(400);
await page.keyboard.type('Second note\nPlain words here.');
await page.waitForTimeout(1500);
const oldBefore = await readAll('notes-app', 'notes');
const live = (oldBefore || []).filter(n => n.text.trim());
console.log('notes in the notes app:', live.length);
if (live.length !== 2) fail('expected 2 notes in the old app, got ' + live.length);

// 2. Deploy the writer. The open notes-app window finds the update, waits until typing stops, reloads.
ROOT = NEW;
await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
try { await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 }); }
catch { fail('the open notes window never turned into the writer'); }

// 3. Check.
if ((await page.title()) !== 'Writer') fail('title is ' + await page.title());
const docs = (await readAll('writer', 'docs')) || [];
const brief = docs.find(d => d.text.startsWith('Brief for the client'));
const second = docs.find(d => d.text.startsWith('Second note'));
console.log('writer docs:', docs.length);
console.log('--- brief as Markdown ---\n' + (brief ? brief.text : '(missing)'));
if (!brief || !brief.text.includes('**trust**') || !brief.text.includes('- first point') || !brief.text.includes('## Next steps')) fail('brief not converted faithfully');
if (!second || !second.text.includes('Plain words here.')) fail('second note missing');
const oldAfter = await readAll('notes-app', 'notes');
if (JSON.stringify(oldAfter) !== JSON.stringify(oldBefore)) fail('the old database changed');
const inLibrary = await page.evaluate(() => document.body.classList.contains('moment-library'));
const rows = await page.evaluate(() => [...document.querySelectorAll('#library .row .title')].map(e => e.textContent));
console.log('first screen:', inLibrary ? 'library ' + JSON.stringify(rows) : await page.evaluate(() => document.body.className));
if (errors.length) fail('page errors: ' + errors.join('; '));
await ctx.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true });
console.log(process.exitCode ? 'upgrade FAILED' : 'upgrade passed');
