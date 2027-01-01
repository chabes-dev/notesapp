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
  page.setDefaultTimeout(5000);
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
const check = (name, fn, opts) => { fn.opts = opts; checks[name] = fn; };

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

/* ---------- Task 5: editor, Write and Edit ---------- */
const MOD = 'Control';   // the app accepts ⌘ or Ctrl; CodeMirror maps Mod to Ctrl on Linux
const editor = async page => { await boot(page); await page.click('.cm-content'); };
const editorText = page => page.evaluate(() => [...document.querySelectorAll('.cm-content .cm-line')].map(l => { const c = l.cloneNode(true); c.querySelectorAll('.cm-placeholder').forEach(x => x.remove()); return c.textContent; }).join('\n'));
const settle = page => page.waitForTimeout(120);
check('typesAndPersists', async ({ page }) => {
  await editor(page); await page.keyboard.type('Hello world. Second one.');
  await page.waitForTimeout(700); await boot(page);
  assert((await editorText(page)).includes('Hello world. Second one.'), 'text lost: ' + await editorText(page));
});
check('focusFadesOtherSentences', async ({ page }) => {
  await editor(page); await page.keyboard.type('First one. Second one. Third one.');
  await page.waitForTimeout(100);
  const faded = await page.evaluate(() => [...document.querySelectorAll('.cm-unfocused')].map(e => e.textContent).join(''));
  assert(faded.includes('First one.') && faded.includes('Second one.'), 'not faded: ' + JSON.stringify(faded));
  assert(!faded.includes('Third'), 'current sentence faded: ' + JSON.stringify(faded));
  assert(await page.evaluate(() => document.body.classList.contains('moment-write')), 'not in write moment');
});
check('typewriterCentres', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await editor(page);
  for (let i = 0; i < 60; i++) { await page.keyboard.type('Line ' + i); await page.keyboard.press('Enter'); }
  await page.keyboard.type('Here.'); await page.waitForTimeout(250);
  const off = await page.evaluate(() => { const r = window.getSelection().getRangeAt(0).getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 - innerHeight / 2) / innerHeight; });
  assert(off < 0.1, 'cursor line is ' + (off * 100).toFixed(1) + '% from centre');
});
check('markdownMarksFaded', async ({ page }) => {
  await editor(page); await page.keyboard.type('# Title\n\nSome **strong** text');
  await page.waitForTimeout(150);
  const marks = await page.evaluate(() => [...document.querySelectorAll('.cm-md-mark')].map(e => e.textContent.trim()));
  assert(marks.includes('#') && marks.includes('**'), 'marks: ' + JSON.stringify(marks));
});
check('editModeColours', async ({ page }) => {
  await editor(page); await page.keyboard.type('This is basically fine and the dog runs well.');
  await page.keyboard.press(MOD + '+KeyE'); await page.waitForTimeout(400);
  assert(await page.evaluate(() => document.body.classList.contains('moment-edit')), 'not in edit moment');
  assert(await page.$('.cm-pos-verb'), 'no verb colour');
  const filler = await page.evaluate(() => [...document.querySelectorAll('.cm-issue-filler')].map(e => e.textContent).join('|'));
  assert(filler.includes('basically'), 'filler: ' + filler);
  assert(!(await page.$('.cm-unfocused')), 'focus fading still on in edit');
  const status = await page.textContent('#status');
  assert(/\d+ words · \d+ sentences? · \d+:\d\d reading/.test(status), 'status: ' + status);
  await page.keyboard.press(MOD + '+KeyE'); await page.waitForTimeout(100);
  assert(await page.evaluate(() => document.body.classList.contains('moment-write')), 'did not go back to write');
});
check('wrapKeys', async ({ page }) => {
  await editor(page); await page.keyboard.type('make bold');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press(MOD + '+KeyB');
  assert((await editorText(page)).includes('make **bold**'), 'got ' + await editorText(page));
  await page.keyboard.type(' and '); await page.keyboard.press(MOD + '+KeyK'); await page.keyboard.type('url');
  assert((await editorText(page)).includes('[](url)'), 'link: ' + await editorText(page));
});
check('longDocEditStaysFast', async ({ page }) => {
  await editor(page);
  const para = 'The strategy is basically simple and the team runs it quietly every single week. ';
  await page.keyboard.insertText(Array.from({ length: 700 }, () => para).join('\n\n'));
  await page.keyboard.press(MOD + '+KeyE'); await page.waitForTimeout(500);
  const t0 = Date.now();
  for (let i = 0; i < 50; i++) await page.keyboard.type('x');
  const ms = Date.now() - t0;
  assert(ms < 1500, '50 keys took ' + ms + ' ms');
});

/* ---------- Task 6: library, keys, trash ---------- */
const seedTitles = async page => { await blank(page); await page.evaluate(n => window.__seedOld(n), [
  oldNote('a', 'Alpha piece\nbody', { updated: T0 + 1 * day }),
  oldNote('b', 'Beta piece\nbody', { updated: T0 + 3 * day }),
  oldNote('c', 'Gamma piece\nbody', { updated: T0 + 2 * day }),
]); };
const rows = page => page.evaluate(() => [...document.querySelectorAll('#library .row .title')].map(e => e.textContent));
const libOpen = page => page.evaluate(() => document.body.classList.contains('moment-library'));
check('libraryListsNewestFirst', async ({ page }) => {
  await seedTitles(page); await boot(page);
  assert(await libOpen(page), 'boot with docs and no last doc should show the library');
  const r = await rows(page);
  assert(JSON.stringify(r) === JSON.stringify(['Beta piece', 'Gamma piece', 'Alpha piece']), 'order: ' + r);
});
check('filterAndOpenByKeyboard', async ({ page }) => {
  await seedTitles(page); await boot(page);
  await page.keyboard.type('gam');
  assert(JSON.stringify(await rows(page)) === '["Gamma piece"]', 'filter: ' + await rows(page));
  await page.keyboard.press('Enter'); await settle(page);
  assert(await page.evaluate(() => document.body.classList.contains('moment-write')), 'not writing');
  assert((await editorText(page)).startsWith('Gamma piece'), 'wrong doc: ' + await editorText(page));
  await page.keyboard.press(MOD + '+Digit0'); await settle(page);
  assert(await libOpen(page), '⌘0 did not show the library');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await settle(page);
  assert((await editorText(page)).startsWith('Gamma piece'), 'arrow+return: ' + (await editorText(page)).slice(0, 20));
});
check('cmdWNeverClosesApp', async ({ page }) => {
  await editor(page); await page.keyboard.type('Something worth keeping');
  const prevented = await page.evaluate(() => { const e = new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', metaKey: true, bubbles: true, cancelable: true }); document.activeElement.dispatchEvent(e); return e.defaultPrevented; });
  assert(prevented, '⌘W not prevented');
  await settle(page);
  assert(await libOpen(page), 'library not shown after ⌘W');
  assert((await rows(page)).includes('Something worth keeping'), 'doc not in library');
  const again = await page.evaluate(() => { const e = new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', metaKey: true, bubbles: true, cancelable: true }); document.activeElement.dispatchEvent(e); return e.defaultPrevented; });
  assert(again && !page.isClosed(), '⌘W in library not prevented');
});
check('newDocCmdN', async ({ page }) => {
  await seedTitles(page); await boot(page);
  await page.keyboard.press(MOD + '+KeyN'); await settle(page);
  assert(await page.evaluate(() => document.body.classList.contains('moment-write')), 'not writing');
  assert((await editorText(page)).trim() === '', 'not blank');
  await page.keyboard.type('Fresh draft'); await page.keyboard.press(MOD + '+Digit0'); await settle(page);
  assert((await rows(page))[0] === 'Fresh draft', 'new doc not first: ' + await rows(page));
});
check('trashAndUndo', async ({ page }) => {
  await seedTitles(page); await boot(page);
  await page.keyboard.press(MOD + '+Backspace'); await settle(page);
  assert(JSON.stringify(await rows(page)) === '["Gamma piece","Alpha piece"]', 'after trash: ' + await rows(page));
  assert((await page.textContent('#toast')).includes('Undo'), 'no undo toast');
  await page.keyboard.press(MOD + '+KeyZ'); await settle(page);
  assert((await rows(page)).includes('Beta piece'), 'undo failed: ' + await rows(page));
  await page.keyboard.press(MOD + '+Backspace'); await page.keyboard.type('trash:');
  assert(JSON.stringify(await rows(page)) === '["Beta piece"]', 'trash view: ' + await rows(page));
  await page.keyboard.press('Enter'); await settle(page);
  await page.keyboard.press(MOD + '+Digit0'); await settle(page); await page.keyboard.press('Escape');
  assert((await rows(page)).includes('Beta piece'), 'opening from trash should restore');
});
check('blankDocDiscarded', async ({ page }) => {
  await seedTitles(page); await boot(page);
  await page.keyboard.press(MOD + '+KeyN'); await settle(page); await page.keyboard.press(MOD + '+KeyW'); await settle(page);
  assert((await rows(page)).length === 3, 'blank doc kept: ' + await rows(page));
  assert((await docs(page)).length === 3, 'blank doc stored');
});
check('reopensLastDoc', async ({ page }) => {
  await seedTitles(page); await boot(page);
  await page.keyboard.type('alpha'); await page.keyboard.press('Enter'); await page.waitForTimeout(100);
  await boot(page);
  assert((await editorText(page)).startsWith('Alpha piece'), 'reopened: ' + (await editorText(page)).slice(0, 20));
});

/* ---------- Task 7: Read ---------- */
const inRead = page => page.evaluate(() => document.body.classList.contains('moment-read'));
check('readRendersBlog', async ({ page }) => {
  await editor(page); await page.keyboard.type('# Hello\n\nSome **bold** words.');
  await page.keyboard.press(MOD + '+KeyR'); await settle(page);
  assert(await inRead(page), 'not in read');
  const r = await page.evaluate(() => ({ h1: [...document.querySelectorAll('#read h1')].map(e => e.textContent), strong: document.querySelector('#read strong')?.textContent, meta: document.querySelector('#read .meta')?.textContent }));
  assert(JSON.stringify(r.h1) === '["Hello"]', 'h1: ' + JSON.stringify(r.h1));
  assert(r.strong === 'bold', 'strong: ' + r.strong);
  assert(/min read/.test(r.meta || ''), 'meta: ' + r.meta);
});
check('readEscapesHtml', async ({ page }) => {
  await editor(page); await page.keyboard.type('Title\n\n<script>window.__x=1</script> and <b>tag</b> [x](javascript:alert(1))');
  await page.keyboard.press(MOD + '+KeyR'); await settle(page);
  const r = await page.evaluate(() => ({ scripts: document.querySelectorAll('#read script').length, b: document.querySelectorAll('#read b').length, x: window.__x, text: document.querySelector('#read').textContent, bad: [...document.querySelectorAll('#read a')].filter(a => /^javascript:/i.test(a.getAttribute('href') || '')).length }));
  assert(r.scripts === 0 && r.b === 0 && r.x === undefined, 'html rendered: ' + JSON.stringify(r));
  assert(r.text.includes('<script>'), 'html not shown as text');
  assert(r.bad === 0, 'javascript: link kept');
});
check('readEscReturns', async ({ page }) => {
  await editor(page); await page.keyboard.type('Back to work.');
  await page.keyboard.press(MOD + '+KeyR'); await settle(page);
  assert(await inRead(page), 'not in read');
  await page.keyboard.press('Escape'); await settle(page);
  assert(await page.evaluate(() => document.body.classList.contains('moment-write')), 'esc did not return');
  await page.keyboard.type(' More');
  assert((await editorText(page)).includes('Back to work. More'), 'editor not focused: ' + await editorText(page));
  await page.keyboard.press(MOD + '+KeyE'); await page.keyboard.press(MOD + '+KeyR'); await settle(page);
  assert(await inRead(page), 'not in read from edit');
  await page.keyboard.press(MOD + '+KeyR'); await settle(page);
  assert(await page.evaluate(() => document.body.classList.contains('moment-edit')), '⌘R should return to edit');
});

/* ---------- Task 8: export, cheat sheet, offline, phone width ---------- */
check('exportZip', async ({ page }) => {
  await seedTitles(page);
  await page.evaluate(n => window.__putStore('notes-app', 'notes', n), oldNote('d', 'Alpha piece\nsame title, different doc', { updated: T0 }));
  await boot(page);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press(MOD + '+Backspace'); await settle(page);   // Beta, [Gamma], Alpha, Alpha
  const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press(MOD + '+Shift+KeyE')]);
  assert(/^writer-\d{4}-\d{2}-\d{2}\.zip$/.test(dl.suggestedFilename()), 'name: ' + dl.suggestedFilename());
  const { unzipSync, strFromU8 } = require('fflate');
  const files = unzipSync(fs.readFileSync(await dl.path()));
  const names = Object.keys(files).sort();
  assert(JSON.stringify(names) === '["Alpha piece 2.md","Alpha piece.md","Beta piece.md"]', 'files: ' + names);
  assert(strFromU8(files['Beta piece.md']).startsWith('Beta piece'), 'content');
});
check('cheatSheetMatchesKeys', async ({ page }) => {
  await editor(page);
  await page.keyboard.press(MOD + '+Slash'); await settle(page);
  const text = await page.evaluate(() => document.querySelector('#keys')?.innerText || '');
  for (const k of ['⌘E', '⌘R', '⌘0', '⌘N', '⌘F', '⌃⌘F', '⌘W', '⌘P', '⌘⌫', 'Return', '⌘/', '⌘B', '⌘I', '⌘K', '⇧⌘E'])
    assert(text.includes(k), 'missing ' + k + ' in: ' + text);
  await page.keyboard.press('Escape'); await settle(page);
  assert(!(await page.isVisible('#keys')), 'Esc did not close the sheet');
  await page.keyboard.type('still typing');
  assert((await editorText(page)).includes('still typing'), 'focus not back in editor');
});
check('offlineReopen', async ({ page, ctx }) => {
  await editor(page); await page.keyboard.type('Offline words.');
  await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForTimeout(800);
  await ctx.setOffline(true);
  await page.reload(); await page.waitForFunction(() => window.__ready === true, null, { timeout: 8000 });
  assert((await editorText(page)).includes('Offline words.'), 'offline: ' + await editorText(page));
});
check('iphoneWidth', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedTitles(page); await boot(page);
  const wide = () => page.evaluate(() => [document.documentElement.scrollWidth, innerWidth, ...[...document.querySelectorAll('#library, #read, .cm-scroller')].filter(e => e.offsetParent || getComputedStyle(e).display !== 'none').map(e => e.scrollWidth - e.clientWidth)]);
  let w = await wide(); assert(w[0] <= w[1] && w.slice(2).every(x => x <= 1), 'library scrolls sideways: ' + w);
  await page.keyboard.press('Enter'); await settle(page);
  await page.keyboard.type(' averyveryverylongwordwithoutanyspacesatalltoseewhetheritwraps'); w = await wide();
  assert(w[0] <= w[1] && w.slice(2).every(x => x <= 1), 'write scrolls sideways: ' + w);
  await page.keyboard.press(MOD + '+KeyR'); await settle(page); w = await wide();
  assert(w[0] <= w[1] && w.slice(2).every(x => x <= 1), 'read scrolls sideways: ' + w);
});
check('noSettingsAnywhere', async ({ page }) => {
  await seedTitles(page); await boot(page);
  const html = await page.evaluate(() => document.body.innerText + ' ' + document.title);
  assert(!/settings|preferences/i.test(html), 'found settings/preferences');
  assert(await page.title() === 'Writer', 'title: ' + await page.title());
  const man = await (await page.request.get(URL0 + '/manifest.webmanifest')).json();
  assert(man.name === 'Writer' && man.start_url === './' && man.scope === './', 'manifest: ' + JSON.stringify(man));
});

/* ---------- Final review fixes ---------- */
check('twoWindowsNeverOverwrite', async ({ page, ctx }) => {
  await editor(page); await page.keyboard.type('Shared draft.'); await page.waitForTimeout(700);
  const b = await ctx.newPage(); b.errors = []; b.on('pageerror', e => b.errors.push(e.message));
  await boot(b);                                                  // same document, second window
  await page.bringToFront(); await page.click('.cm-content');
  await page.keyboard.press('End'); await page.keyboard.type(' Written in A.'); await page.waitForTimeout(700);
  await b.bringToFront(); await b.waitForTimeout(200);
  assert((await editorText(b)).includes('Written in A.'), 'window B is stale: ' + await editorText(b));
  await b.click('.cm-content'); await b.keyboard.press('Control+End'); await b.keyboard.type(' And B.'); await b.waitForTimeout(700);
  const all = (await docs(page)).map(d => d.text).join('|');
  assert(all.includes('Written in A.') && all.includes('And B.'), 'lost text: ' + all);
  assert(!b.errors.length, b.errors.join('; '));
});
check('missedUpdateKeepsBothVersions', async ({ page }) => {
  await editor(page); await page.keyboard.type('Original.'); await page.waitForTimeout(700);
  const d = (await docs(page))[0];
  await page.evaluate(x => window.__putStore('writer', 'docs', x), { ...d, text: 'Written elsewhere.\n', updated: d.updated + 5000 });
  await page.keyboard.type(' Mine.'); await page.waitForTimeout(700);
  const all = (await docs(page)).map(x => x.text).join('|');
  assert(all.includes('Written elsewhere.') && all.includes('Original. Mine.'), 'a version was lost: ' + all);
});
check('migrationSurvivesBadNote', async ({ page }) => {
  await blank(page); await page.evaluate(n => window.__seedOld(n), [oldNote('ok', 'Good note\nbody'), { ...oldNote('bad', 'Broken note\nstill readable'), doc: { type: 'doc', content: [{ type: 'paragraph', content: 7 }] } }]);
  await boot(page);
  const t = (await docs(page)).map(d => d.text).join('|');
  assert(t.includes('Good note') && t.includes('Broken note'), 'notes: ' + t);
});
check('libraryCmdBackspaceClearsQuery', async ({ page }) => {
  await seedTitles(page); await boot(page);
  await page.keyboard.type('gam'); await page.keyboard.press(MOD + '+Backspace'); await settle(page);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await settle(page);
  assert((await rows(page)).length === 3, 'trashed while searching: ' + await rows(page));
});
check('reloadKeepsCursor', async ({ page }) => {
  await editor(page); await page.keyboard.type('Line one.\nLine two.\nLine three.');
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('End');
  await page.waitForTimeout(600); await page.reload(); await page.waitForFunction(() => window.__ready === true);
  await page.keyboard.type(' X');
  assert((await editorText(page)).startsWith('Line one. X'), 'cursor moved: ' + JSON.stringify(await editorText(page)));
});

/* ---------- iA features: emphasis, paragraph focus, syntax filter, touch bar ---------- */
const focused = page => page.evaluate(() => {
  const out = []; const w = document.createTreeWalker(document.querySelector('.cm-content'), NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) if (!n.parentElement.closest('.cm-unfocused, .cm-placeholder')) out.push(n.textContent);
  return out.join('').trim();
});
check('emphasisIsItalic', async ({ page }) => {
  await editor(page); await page.keyboard.type('Plain and *slanted* words.'); await settle(page);
  const st = await page.evaluate(() => getComputedStyle(document.querySelector('.cm-md-em')).fontStyle);
  assert(st === 'italic', 'emphasis style: ' + st);
});
check('paragraphFocus', async ({ page }) => {
  await editor(page); await page.keyboard.type('One. Two.\nThree.\n\nOther paragraph.');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp'); await page.keyboard.press('End'); await settle(page);
  assert(await focused(page) === 'Two.', 'sentence focus: ' + await focused(page));
  await page.keyboard.press(MOD + '+d'); await settle(page);
  assert(await focused(page) === 'One. Two.Three.', 'paragraph focus: ' + await focused(page));
  await page.waitForTimeout(600); await page.reload(); await page.waitForFunction(() => window.__ready === true); await settle(page);
  assert((await focused(page)).startsWith('One. Two.'), 'paragraph focus not kept: ' + await focused(page));
  await page.keyboard.press(MOD + '+d'); await settle(page);
  assert(!(await focused(page)).includes('Three'), 'back to sentence: ' + await focused(page));
});
check('syntaxFilter', async ({ page }) => {
  await editor(page); await page.keyboard.type('Alice found a beautiful key and quickly left.');
  await page.keyboard.press(MOD + '+e'); await page.waitForTimeout(400);
  const color = sel => page.evaluate(s => getComputedStyle(document.querySelector(s)).color, sel);
  const ink = await page.evaluate(() => getComputedStyle(document.querySelector('.cm-content')).color);
  const noun = await color('.cm-pos-noun');
  assert(noun !== ink, 'nouns not coloured');
  await page.keyboard.press(MOD + '+2'); await settle(page);       // verbs only
  assert(await color('.cm-pos-noun') === ink, 'noun still coloured under verb filter');
  assert(await color('.cm-pos-verb') !== ink, 'verb lost its colour');
  await page.keyboard.press(MOD + '+2'); await settle(page);       // again: all
  assert(await color('.cm-pos-noun') === noun, 'filter not cleared');
  assert((await editorText(page)).startsWith('Alice found'), 'text changed');
});
check('syntaxPillsOnTouch', async ({ page }) => {
  await editor(page); await page.keyboard.type('Alice found a beautiful key and quickly left.');
  await page.keyboard.press(MOD + '+e'); await page.waitForTimeout(400);
  const color = sel => page.evaluate(s => getComputedStyle(document.querySelector(s)).color, sel);
  const ink = await page.evaluate(() => getComputedStyle(document.querySelector('.cm-content')).color);
  await page.tap('#status .pill[data-pos="adj"]'); await settle(page);
  assert(await color('.cm-pos-noun') === ink && await color('.cm-pos-adj') !== ink, 'pill tap did not filter');
  assert(await page.evaluate(() => document.querySelector('#status .pill.on').dataset.pos) === 'adj', 'pill not marked');
}, { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
check('noFormatBarOnDesktop', async ({ page }) => {
  await editor(page);
  assert(!(await page.isVisible('#fmt')), 'format bar visible on desktop');
});
check('touchFormatBar', async ({ page }) => {
  await editor(page);
  assert(await page.isVisible('#fmt'), 'format bar hidden on touch');
  await page.keyboard.type('Title');
  await page.tap('#fmt [data-f="heading"]'); await settle(page);
  assert(await editorText(page) === '# Title', 'heading: ' + await editorText(page));
  await page.tap('#fmt [data-f="heading"]'); await settle(page);
  assert(await editorText(page) === '## Title', 'heading 2: ' + await editorText(page));
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await settle(page);
  await page.tap('#fmt [data-f="list"]'); await page.keyboard.type('item'); await settle(page);
  assert((await editorText(page)).endsWith('- item'), 'list: ' + await editorText(page));
  await page.keyboard.press('Shift+Home');
  await page.tap('#fmt [data-f="bold"]'); await settle(page);
  assert((await editorText(page)).endsWith('**- item**') || (await editorText(page)).endsWith('- **item**'), 'bold: ' + await editorText(page));
  assert(await page.evaluate(() => document.activeElement.classList.contains('cm-content')), 'editor lost focus');
}, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

check('previewSplit', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await editor(page); await page.keyboard.type('# Split title\n\nFirst words.');
  assert(!(await page.isVisible('#preview')), 'preview shown before asked');
  await page.keyboard.press(MOD + '+Shift+p'); await page.waitForTimeout(400);
  assert(await page.isVisible('#preview'), 'preview hidden');
  assert(await page.textContent('#preview h1') === 'Split title', 'preview title');
  await page.keyboard.type(' More *words*.'); await page.waitForTimeout(500);
  assert((await page.innerHTML('#preview .body')).includes('<em>words</em>'), 'preview not live: ' + await page.innerHTML('#preview .body'));
  const ed = await page.evaluate(() => document.querySelector('#editor').getBoundingClientRect().right);
  assert(ed <= 641, 'editor not halved: ' + ed);
  await page.waitForTimeout(500); await page.reload(); await page.waitForFunction(() => window.__ready === true); await page.waitForTimeout(400);
  assert(await page.isVisible('#preview'), 'split not kept');
  await page.keyboard.press(MOD + '+Shift+p'); await settle(page);
  assert(!(await page.isVisible('#preview')), 'preview not closed');
  assert((await editorText(page)).includes('More *words*.'), 'text: ' + await editorText(page));
});
check('previewNeedsWidth', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await editor(page); await page.keyboard.type('Phone.');
  await page.keyboard.press(MOD + '+Shift+p'); await settle(page);
  assert(!(await page.isVisible('#preview')), 'split on a phone');
  assert((await page.textContent('#toast')).includes('wider'), 'no hint: ' + await page.textContent('#toast'));
});

/* ---------- A: stats, strikethrough, window title, {{TOC}} ---------- */
check('statsBar', async ({ page }) => {
  await editor(page); await page.keyboard.type('# Title\n\nOne two three. Four five!\n\n- [x] done thing\n[ ] open thing');
  await page.keyboard.press(MOD + '+e'); await page.waitForTimeout(400);
  const t = await page.textContent('#status .count');
  for (const bit of ['characters', 'without spaces', '10 words', '5 sentences', 'reading', '1 of 2 tasks']) assert(t.includes(bit), `stats missing “${bit}”: ` + t);
});
check('styleCheckStrikes', async ({ page }) => {
  await editor(page); await page.keyboard.type('It was basically fine.');
  await page.keyboard.press(MOD + '+e'); await page.waitForTimeout(400);
  const d = await page.evaluate(() => getComputedStyle(document.querySelector('[class*="cm-issue-"]')).textDecorationLine);
  assert(d.includes('line-through'), 'style issue decoration: ' + d);
});
check('windowTitleIsDocTitle', async ({ page }) => {
  await editor(page); await page.keyboard.type('# Hello there\n\nBody.'); await page.waitForTimeout(300);
  assert(await page.title() === 'Hello there', 'title: ' + await page.title());
  await page.keyboard.press(MOD + '+0'); await settle(page);
  assert(await page.title() === 'Writer', 'library title: ' + await page.title());
});
check('tocInRead', async ({ page }) => {
  await editor(page); await page.keyboard.type('# T\n\n{{TOC}}\n\n## One\n\nText.\n\n## Two\n\nMore.');
  await page.keyboard.press(MOD + '+r'); await settle(page);
  const links = await page.evaluate(() => [...document.querySelectorAll('#read nav.toc a')].map(a => a.getAttribute('href')));
  assert(JSON.stringify(links) === '["#one","#two"]', 'toc: ' + links);
  await page.click('#read nav.toc a[href="#two"]'); await settle(page);
  assert(!page.url().includes('#'), 'url changed: ' + page.url());
});

/* ---------- B: library sidebar, folders, ⌘M, outline ---------- */
const store = page => page.evaluate(() => window.__readStore('writer', 'docs'));
const folderRows = page => page.evaluate(() => [...document.querySelectorAll('#library .frow[data-folder]:not(.old) .fname, #library .row.folder[data-folder] .fname')].map(e => e.textContent));
const moveTo = async (page, name) => { await page.keyboard.press(MOD + '+Shift+m'); await settle(page); await page.keyboard.type(name); await page.keyboard.press('Enter'); await page.waitForTimeout(500); };
check('moveIntoFolder', async ({ page }) => {
  await editor(page); await page.keyboard.type('Idea one draft'); await page.waitForTimeout(500);
  await moveTo(page, 'Idea');
  assert((await store(page)).find(d => d.text.startsWith('Idea one')).folder === 'Idea', 'not moved');
  assert(await page.evaluate(() => document.activeElement.classList.contains('cm-content')), 'focus not back in editor');
  await page.keyboard.press(MOD + '+n'); await page.keyboard.type('Idea two draft'); await page.waitForTimeout(600);
  assert((await store(page)).find(d => d.text.startsWith('Idea two')).folder === 'Idea', '⌘N did not stay in the folder');
  await page.keyboard.press(MOD + '+0'); await settle(page);
  // the library opens inside the current doc's folder
  assert(JSON.stringify((await rows(page)).sort()) === '["Idea one draft","Idea two draft"]', 'in folder: ' + await rows(page));
  assert(JSON.stringify(await folderRows(page)) === '["Idea"]', 'folders: ' + await folderRows(page));
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowUp'); await settle(page);   // folder column: All documents
  assert((await rows(page)).length === 2, 'all documents: ' + await rows(page));
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowRight'); await settle(page); // Idea, back to the list
  assert((await rows(page)).length === 2, 'enter folder: ' + await rows(page));
  await page.keyboard.press(MOD + '+Shift+m'); await settle(page); await page.keyboard.press('Enter'); await page.waitForTimeout(500);   // empty name: out of the folder
  const loose = (await store(page)).filter(d => !d.folder).length;
  assert(loose === 1, 'move out: ' + loose);
});
check('libraryFilterSearchesAllFolders', async ({ page }) => {
  await editor(page); await page.keyboard.type('Hidden in folder'); await page.waitForTimeout(500);
  await moveTo(page, 'Deep');
  await page.keyboard.press(MOD + '+w'); await settle(page);
  await page.keyboard.press('Escape'); await settle(page);
  await page.keyboard.type('hidden'); await settle(page);
  assert(JSON.stringify(await rows(page)) === '["Hidden in folder"]', 'filter: ' + await rows(page));
});
check('outlineJumpsToHeading', async ({ page }) => {
  await editor(page); await page.keyboard.type('# Book\n\nIntro.\n\n## Middle part\n\nMiddle text.\n\n## End part\n\nEnd text.'); await page.waitForTimeout(500);
  await page.keyboard.press(MOD + '+0'); await settle(page);
  const heads = await page.evaluate(() => [...document.querySelectorAll('#library .row.heading .htext')].map(e => e.textContent));
  assert(JSON.stringify(heads) === '["Middle part","End part"]', 'outline: ' + heads);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await settle(page);
  await page.keyboard.type('X');
  assert((await editorText(page)).includes('\nX## Middle part'), 'cursor not at heading: ' + JSON.stringify(await editorText(page)));
});
check('sidebarOnWideScreens', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await editor(page); await page.keyboard.type('Visible beside'); await page.keyboard.press(MOD + '+0'); await settle(page);
  const lib = await page.evaluate(() => document.querySelector('#library').getBoundingClientRect().width);
  assert(lib < 600, 'library not a sidebar: ' + lib);
  assert(await page.isVisible('.cm-content'), 'editor hidden behind library');
  await page.keyboard.press(MOD + '+0'); await settle(page);
  assert(!(await libOpen(page)), '⌘0 did not close the sidebar');
});

/* ---------- C: wikilinks, content blocks, back and forward ---------- */
const docText = async (page, prefix) => ((await store(page)).find(d => d.text.startsWith(prefix)) || {});
const makeDoc = async (page, text) => { await page.keyboard.press(MOD + '+n'); await page.waitForTimeout(150); await page.keyboard.type(text); await page.waitForTimeout(500); };
check('wikilinkAutocomplete', async ({ page }) => {
  await editor(page); await page.keyboard.type('# Alpha piece\n\nFirst.'); await page.waitForTimeout(500);
  await makeDoc(page, 'See [[Alp');
  await page.waitForSelector('.cm-tooltip-autocomplete');
  assert((await page.textContent('.cm-tooltip-autocomplete')).includes('Alpha piece'), 'no suggestion');
  await page.keyboard.press('Enter'); await settle(page);
  assert(await editorText(page) === 'See [[Alpha piece]]', 'completed: ' + await editorText(page));
});
check('wikilinkOpensAndBackForward', async ({ page }) => {
  await editor(page); await page.keyboard.type('# Alpha piece\n\nFirst.'); await page.waitForTimeout(500);
  await makeDoc(page, 'See [[Alpha piece]] now.');
  await page.keyboard.press('Home'); for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press(MOD + '+Enter'); await page.waitForTimeout(400);
  assert((await editorText(page)).startsWith('# Alpha piece'), 'did not open: ' + await editorText(page));
  await page.keyboard.press(MOD + '+BracketLeft'); await page.waitForTimeout(400);
  assert((await editorText(page)).startsWith('See [['), 'back: ' + await editorText(page));
  await page.keyboard.press(MOD + '+BracketRight'); await page.waitForTimeout(400);
  assert((await editorText(page)).startsWith('# Alpha piece'), 'forward: ' + await editorText(page));
});
check('wikilinkCreatesMissing', async ({ page }) => {
  await editor(page); await page.keyboard.type('Plan in a folder'); await page.waitForTimeout(500);
  await moveTo(page, 'Ideas');
  await page.keyboard.type(' [[Brand new idea]]'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
  await page.keyboard.press(MOD + '+Enter'); await page.waitForTimeout(600);
  assert((await editorText(page)).startsWith('# Brand new idea'), 'new doc: ' + await editorText(page));
  const d = await docText(page, '# Brand new idea');
  assert(d.folder === 'Ideas', 'created outside the folder: ' + d.folder);
});
check('contentBlockAutocompleteAndRead', async ({ page }) => {
  await editor(page); await page.keyboard.type('# Chapter one\n\nIt began in Lisbon.'); await page.waitForTimeout(500);
  await makeDoc(page, '# Book\n\n/Chap');
  await page.waitForSelector('.cm-tooltip-autocomplete');
  await page.keyboard.press('Enter'); await settle(page);
  assert((await editorText(page)).endsWith('/Chapter one'), 'block: ' + await editorText(page));
  await page.keyboard.press(MOD + '+r'); await settle(page);
  assert((await page.textContent('#read')).includes('It began in Lisbon.'), 'not embedded in Read');
  await page.keyboard.press('Escape'); await settle(page);
  await page.keyboard.press(MOD + '+Enter'); await page.waitForTimeout(400);       // ⌘↩ on a block line opens it
  assert((await editorText(page)).startsWith('# Chapter one'), 'block did not open: ' + await editorText(page));
});
check('wikilinkClickInRead', async ({ page }) => {
  await editor(page); await page.keyboard.type('# Target doc\n\nHere.'); await page.waitForTimeout(500);
  await makeDoc(page, 'Go to [[Target doc]].');
  await page.keyboard.press(MOD + '+r'); await settle(page);
  await page.click('#read a.wikilink'); await page.waitForTimeout(400);
  assert(!(await page.evaluate(() => document.body.classList.contains('moment-read'))), 'still in Read');
  assert((await editorText(page)).startsWith('# Target doc'), 'click did not open: ' + await editorText(page));
});

/* ---------- folders column, archive, top bar, hanging marks ---------- */
const archivedRows = page => page.evaluate(() => [...document.querySelectorAll('#library .frow.old .fname')].map(e => e.textContent));
check('newFolderPersistsEmpty', async ({ page }) => {
  await editor(page); await page.keyboard.type('Some doc'); await page.waitForTimeout(500);
  await page.keyboard.press(MOD + '+Alt+n'); await settle(page);
  assert(await page.isVisible('#library .fedit'), 'no folder name field');
  await page.keyboard.type('Ideas 2027'); await page.keyboard.press('Enter'); await page.waitForTimeout(400);
  assert((await folderRows(page)).includes('Ideas 2027'), 'folder missing: ' + await folderRows(page));
  await page.reload(); await page.waitForFunction(() => window.__ready === true);
  await page.keyboard.press(MOD + '+0'); await settle(page);
  assert((await folderRows(page)).includes('Ideas 2027'), 'empty folder not kept: ' + await folderRows(page));
});
check('archiveAndRestoreFolder', async ({ page }) => {
  await editor(page); await page.keyboard.type('Old campaign notes'); await page.waitForTimeout(500);
  await moveTo(page, 'Old work');
  await page.keyboard.press(MOD + '+0'); await settle(page);
  await page.keyboard.press('ArrowLeft'); await settle(page);                         // Old work is selected
  await page.keyboard.press(MOD + '+Backspace'); await page.waitForTimeout(400);
  assert(!(await folderRows(page)).includes('Old work'), 'still active: ' + await folderRows(page));
  await page.click('#library .frow.arch'); await settle(page);
  assert(JSON.stringify(await archivedRows(page)) === '["Old work"]', 'archive: ' + await archivedRows(page));
  await page.click('#library .frow.old'); await settle(page);
  assert(JSON.stringify(await rows(page)) === '["Old campaign notes"]', 'archived docs: ' + await rows(page));
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press(MOD + '+Backspace'); await page.waitForTimeout(400);
  assert((await folderRows(page)).includes('Old work'), 'not restored: ' + await folderRows(page));
});
check('renameFolder', async ({ page }) => {
  await editor(page); await page.keyboard.type('Draft words'); await page.waitForTimeout(500);
  await moveTo(page, 'Draft');
  await page.keyboard.press(MOD + '+0'); await settle(page);
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Enter'); await settle(page);
  await page.keyboard.press(MOD + '+a'); await page.keyboard.type('Final'); await page.keyboard.press('Enter'); await page.waitForTimeout(500);
  assert((await store(page)).find(d => d.text.startsWith('Draft words')).folder === 'Final', 'doc not renamed with folder');
  assert((await folderRows(page)).includes('Final') && !(await folderRows(page)).includes('Draft'), 'folders: ' + await folderRows(page));
});
check('dragDocOntoFolder', async ({ page }) => {
  await editor(page); await page.keyboard.type('In a folder'); await page.waitForTimeout(500);
  await moveTo(page, 'Target');
  await makeDoc(page, 'Loose doc');
  await page.keyboard.press(MOD + '+0'); await settle(page);
  await page.dragAndDrop('#library .row.doc.current', '#library .frow[data-folder="Target"]'); await page.waitForTimeout(500);
  assert((await store(page)).find(d => d.text.startsWith('Loose doc')).folder === 'Target', 'drag did not move');
});
check('typingGoesToFocusMode', async ({ page }) => {
  await editor(page); await page.keyboard.type('One'); await page.waitForTimeout(400);
  await page.keyboard.press(MOD + '+0'); await page.keyboard.press('Enter'); await settle(page);
  assert(await page.isVisible('#library .rows') && !(await libOpen(page)), 'sidebar closed on open');
  const left = () => page.evaluate(() => document.querySelector('#editor').getBoundingClientRect().left);
  assert(await left() > 300, 'editor not beside the sidebar');
  await page.keyboard.type(' two'); await settle(page);
  assert((await editorText(page)).startsWith('One two'), 'typing went elsewhere: ' + await editorText(page));
  assert(!(await page.isVisible('#library .rows')), 'sidebar stayed while typing');
  assert(await left() === 0, 'text not full width: ' + await left());
  await page.mouse.move(500, 300); await page.mouse.move(540, 320); await settle(page);
  assert(!(await page.isVisible('#library .rows')), 'mouse reopened the sidebar');
  assert(await page.evaluate(() => document.querySelector('#topbar').classList.contains('show')), 'bar not back');
  await page.keyboard.press(MOD + '+0'); await settle(page); assert(await libOpen(page), '⌘0 did not open the library');
  await page.keyboard.press(MOD + '+0'); await settle(page);
  assert(!(await page.isVisible('#library .rows')), 'second ⌘0 did not close');
});
check('chromeGoesAwayWhenTyping', async ({ page }) => {
  await editor(page); await page.keyboard.type('# Bar test\n\nWords.'); await page.waitForTimeout(400);
  const shown = () => page.evaluate(() => document.querySelector('#topbar').classList.contains('show'));
  assert(!(await shown()), 'bar visible while typing');
  await page.mouse.move(600, 400); await page.mouse.move(640, 420); await settle(page);
  assert(await shown(), 'bar did not come back on mouse move');
  assert(await page.textContent('#topbar .tb-title') === 'Bar test', 'title: ' + await page.textContent('#topbar .tb-title'));
  await page.click('#topbar [data-a="preview"]'); await settle(page);
  assert(await page.evaluate(() => document.body.classList.contains('split')), '▶ did not open the preview');
  await page.click('#topbar [data-a="menu"]'); await page.click('#topbar [data-m="paragraph"]'); await settle(page);
  assert(await page.evaluate(() => localStorage.getItem('focusUnit')) === 'paragraph', 'menu focus unit');
  await page.click('#topbar [data-a="side"]'); await settle(page);
  assert(await page.evaluate(() => document.body.classList.contains('side')), 'sidebar button');
  await page.click('#topbar [data-a="side"]'); await settle(page);
  assert(!(await page.evaluate(() => document.body.classList.contains('side'))), 'sidebar button closes');
  assert(await page.evaluate(() => !!document.activeElement.closest('#editor')), 'focus not back in the text');
  await page.keyboard.press(MOD + '+e'); await settle(page);
  await page.mouse.move(640, 420); await page.mouse.move(700, 440); await settle(page);
  const status = () => page.evaluate(() => getComputedStyle(document.querySelector('#fbar')).opacity);
  assert(await status() === '1', 'bottom bar hidden before typing');
  await page.keyboard.type('x'); await page.waitForTimeout(400);
  assert(!(await shown()) && await status() === '0', 'chrome stayed while typing');
  await page.mouse.move(500, 300); await page.mouse.move(540, 320); await page.waitForTimeout(400);
  assert(await shown() && await status() === '1', 'chrome did not return');
});
check('reopensWhereYouLeftOff', async ({ page }) => {
  await editor(page); await page.keyboard.type('# First\n\nAlpha beta gamma.'); await page.keyboard.press('ArrowUp'); await page.waitForTimeout(500);
  await makeDoc(page, 'Second doc');
  await page.keyboard.press(MOD + '+0'); await settle(page);
  await page.fill('#library input.find', 'First'); await page.keyboard.press('Enter'); await settle(page);
  await page.keyboard.type('X');
  assert((await editorText(page)).split('\n')[1] === 'X', 'cursor not kept: ' + JSON.stringify(await editorText(page)));
});
check('hangingMarks', async ({ page }) => {
  await editor(page); await page.keyboard.type('## Heading here'); await settle(page);
  const ti = await page.evaluate(() => getComputedStyle(document.querySelector('.cm-line')).textIndent);
  assert(parseFloat(ti) < 0, 'heading marks not hanging: ' + ti);
});

check('clickingALineDoesNotBounce', async ({ page }) => {
  await editor(page);
  const text = Array.from({ length: 40 }, (_, i) => `Line number ${i + 1} has a few words.`).join('\n\n');
  await page.keyboard.insertText(text); await page.keyboard.press(MOD + '+Home');
  await page.waitForTimeout(500);
  // pick a visible line well below the centre
  const pick = await page.evaluate(() => { const ls = [...document.querySelectorAll('.cm-line')].filter(l => l.textContent.startsWith('Line')); const mid = innerHeight / 2; const l = ls.find(l => l.getBoundingClientRect().top > mid + 150 && l.getBoundingClientRect().bottom < innerHeight - 20); const r = l.getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2, text: l.textContent }; });
  let scrolls = 0;
  await page.exposeFunction('__scrolled', () => scrolls++);
  await page.evaluate(() => document.querySelector('.cm-scroller').addEventListener('scroll', () => window.__scrolled()));
  await page.mouse.move(pick.x, pick.y); await page.mouse.down(); await page.waitForTimeout(200);
  const s0 = scrolls;
  for (let i = 1; i <= 8; i++) { await page.mouse.move(pick.x + 12 + i * 3, pick.y + (i % 2)); await page.waitForTimeout(60); }   // a hand on a trackpad is never still
  assert(scrolls === s0, `scrolled ${scrolls - s0} times while the button was down`);
  const lineDuring = await page.evaluate(() => { const n = getSelection().focusNode; const el = n && (n.nodeType === 1 ? n : n.parentElement); const l = el && el.closest('.cm-line'); return l ? l.textContent : null; });
  await page.mouse.up(); await page.waitForTimeout(700);
  const lineAfter = await page.evaluate(() => { const n = getSelection().focusNode; const el = n && (n.nodeType === 1 ? n : n.parentElement); const l = el && el.closest('.cm-line'); return l ? l.textContent : null; });
  assert(lineDuring.startsWith(pick.text.slice(0, 14)) && lineAfter.startsWith(pick.text.slice(0, 14)), `cursor wandered: clicked "${pick.text}", during "${lineDuring}", after "${lineAfter}"`);
  // a plain click on another line: that line glides to the centre once, after release
  const pick2 = await page.evaluate(() => { const ls = [...document.querySelectorAll('.cm-line')].filter(l => l.textContent.startsWith('Line')); const l = ls.find(l => l.getBoundingClientRect().top > innerHeight / 2 + 150 && l.getBoundingClientRect().bottom < innerHeight - 20); const r = l.getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; });
  await page.mouse.click(pick2.x, pick2.y); await page.waitForTimeout(500);
  const y = await page.evaluate(() => { const n = getSelection().focusNode; const el = n.nodeType === 1 ? n : n.parentElement; const r = el.closest('.cm-line').getBoundingClientRect(); return (r.top + r.bottom) / 2; });
  assert(Math.abs(y - (await page.evaluate(() => innerHeight / 2))) < 40, 'clicked line not centred after release: ' + y);
  const before = scrolls; await page.waitForTimeout(600);
  assert(scrolls === before, 'still scrolling after release');
});
/* ---------- iA's bottom bar and ≡ menu ---------- */
let nudgeX = 600;
const nudge = async page => { nudgeX = nudgeX === 600 ? 640 : 600; await page.mouse.move(nudgeX, 300); await page.mouse.move(nudgeX + 20, 320); await page.waitForTimeout(150); };
const lineText = page => page.evaluate(() => { const n = getSelection().focusNode; const el = n && (n.nodeType === 1 ? n : n.parentElement); const l = el && el.closest('.cm-line'); return l ? l.textContent : null; });
check('bottomBarFormats', async ({ page }) => {
  await editor(page); await page.keyboard.type('Title words'); await settle(page);
  await page.mouse.move(600, 300); await page.mouse.move(640, 320); await settle(page);
  assert(await page.isVisible('#fbar'), 'no bottom bar');
  assert(await page.evaluate(() => document.querySelector('#fbar [data-f="body"]').classList.contains('on')), 'Body not marked');
  await nudge(page); await page.click('#fbar [data-f="heading"]'); await settle(page);
  await page.click('#ctxmenu button:has-text("Heading 2")'); await settle(page);
  assert(await lineText(page) === '## Title words', 'heading 2: ' + await lineText(page));
  assert(await page.textContent('#fbar [data-f="heading"]') === 'Heading 2' && await page.evaluate(() => document.querySelector('#fbar [data-f="heading"]').classList.contains('on')), 'heading not marked');
  await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.type('Do this');
  await nudge(page); await page.click('#fbar [data-f="list"]'); await settle(page);
  await page.click('#ctxmenu button:has-text("Task list")'); await settle(page);
  assert(await lineText(page) === '- [ ] Do this', 'task: ' + await lineText(page));
  assert(await page.textContent('#fbar [data-f="list"]') === 'Task', 'list label');
  await nudge(page); await page.click('#fbar [data-f="footnote"]'); await settle(page); await page.keyboard.type('A note.');
  await nudge(page); await page.click('#fbar [data-f="toc"]'); await settle(page);
  await nudge(page); await page.click('#fbar [data-f="table"]'); await settle(page);
  const t = await editorText(page);
  assert(t.includes('- [ ] Do this[^1]') && t.includes('[^1]: A note.') && t.includes('{{TOC}}') && t.includes('| --- | --- |'), 'inserted: ' + JSON.stringify(t));
  assert(await page.evaluate(() => !!document.activeElement.closest('#editor')), 'focus left the text');
});
check('counterPicksAFigure', async ({ page }) => {
  await editor(page); await page.keyboard.type('One two three. Four five!'); await page.waitForTimeout(400);
  await page.mouse.move(600, 300); await page.mouse.move(640, 320); await settle(page);
  assert(await page.textContent('#fbar .fb-count') === '5 words', 'counter: ' + await page.textContent('#fbar .fb-count'));
  await page.click('#fbar .fb-count'); await settle(page);
  const items = await menuItems(page);
  for (const bit of ['characters', 'without spaces', '5 words', '2 sentences', 'reading time', '0 of 0 tasks']) assert(items.some(i => i.includes(bit)), `missing “${bit}”: ` + items);
  await page.click('#ctxmenu button:has-text("sentences")'); await settle(page);
  assert(await page.textContent('#fbar .fb-count') === '2 sentences', 'not switched');
  await page.reload(); await page.waitForFunction(() => window.__ready === true); await page.waitForTimeout(400);
  assert(await page.textContent('#fbar .fb-count') === '2 sentences', 'not remembered: ' + await page.textContent('#fbar .fb-count'));
});
check('menuSyntaxWhileWriting', async ({ page }) => {
  await editor(page); await page.keyboard.type('Alice found a beautiful key and it was basically fine.'); await page.waitForTimeout(400);
  const color = sel => page.evaluate(s => { const e = document.querySelector(s); return e && getComputedStyle(e).color; }, sel);
  const ink = await page.evaluate(() => getComputedStyle(document.querySelector('.cm-content')).color);
  assert(!(await page.$('.cm-pos-noun')), 'colours in Write before asking');
  await page.mouse.move(600, 8); await page.mouse.move(640, 12); await settle(page);
  await page.click('#topbar [data-a="menu"]'); await page.click('[data-m="syn:noun"]'); await page.click('[data-m="sty:filler"]'); await page.waitForTimeout(500);
  assert(await page.isVisible('#topbar .tb-menu'), 'menu closed after a switch');
  assert(await page.evaluate(() => document.body.classList.contains('moment-write')), 'left Write');
  assert(await color('.cm-pos-noun') !== ink, 'nouns not coloured in Write');
  assert(await color('.cm-pos-verb') === ink || (await color('.cm-pos-verb')) === (await color('.cm-unfocused')), 'verbs coloured though not ticked');
  assert(await page.evaluate(() => getComputedStyle(document.querySelector('.cm-issue-filler')).textDecorationLine) === 'line-through', 'filler not struck');
  await page.reload(); await page.waitForFunction(() => window.__ready === true); await page.waitForTimeout(500);
  assert(await color('.cm-pos-noun') !== ink, 'choice not remembered');
});
check('focusAndTypewriterSwitches', async ({ page }) => {
  await editor(page); await page.keyboard.type('First sentence. Second sentence.'); await settle(page);
  assert(await page.$('.cm-unfocused'), 'focus not on by default');
  await page.mouse.move(600, 8); await page.mouse.move(640, 12); await settle(page);
  await page.click('#topbar [data-a="focus"]'); await settle(page);
  assert(!(await page.$('.cm-unfocused')), 'focus button did not turn it off');
  await page.keyboard.press(MOD + '+d'); await settle(page);
  assert(await page.$('.cm-unfocused'), '⌘D did not bring focus back');
  // Typewriter (iA): the line stays in the middle and nothing fades
  await page.mouse.move(600, 8); await page.mouse.move(640, 14); await settle(page);
  await page.click('#topbar [data-a="menu"]'); await page.click('[data-m="typewriter"]'); await settle(page);
  assert(await page.evaluate(() => localStorage.getItem('focusUnit')) === 'typewriter', 'typewriter not chosen');
  const marks = await page.evaluate(() => [...document.querySelectorAll('[data-m="sentence"].on, [data-m="paragraph"].on, [data-m="typewriter"].on')].map(b => b.dataset.m));
  assert(JSON.stringify(marks) === '["typewriter"]', 'not exclusive: ' + marks);
  await page.keyboard.press('Escape');
  await page.keyboard.press(MOD + '+End'); for (let i = 0; i < 30; i++) await page.keyboard.press('Enter');
  await page.keyboard.type('Bottom line. Another one.'); await settle(page);
  assert(!(await page.$('.cm-unfocused')), 'typewriter mode still fades');
  const mid = await page.evaluate(() => innerHeight / 2);
  const lineY = () => page.evaluate(() => { const n = getSelection().focusNode; const el = n.nodeType === 1 ? n : n.parentElement; const r = el.closest('.cm-line').getBoundingClientRect(); return (r.top + r.bottom) / 2; });
  assert(Math.abs(await lineY() - mid) < 40, 'typewriter not centring: ' + await lineY());
  await page.reload(); await page.waitForFunction(() => window.__ready === true); await settle(page);
  assert(!(await page.$('.cm-unfocused')), 'typewriter not remembered');
});
check('bracketsCloseThemselves', async ({ page }) => {
  await editor(page); await page.keyboard.type('Say (hi');
  assert(await editorText(page) === 'Say (hi)', 'paren: ' + await editorText(page));
  await page.keyboard.type(') and "x'); assert(await editorText(page) === 'Say (hi) and "x"', 'type-over / quote: ' + await editorText(page));
  await page.keyboard.press('End'); await page.keyboard.type(' ['); await page.keyboard.press('Backspace');
  assert(await editorText(page) === 'Say (hi) and "x" ', 'backspace pair: ' + JSON.stringify(await editorText(page)));
  await page.keyboard.type('word'); await page.keyboard.press('Shift+ArrowLeft'); await page.keyboard.press('Shift+ArrowLeft'); await page.keyboard.press('Shift+ArrowLeft'); await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.type('('); assert((await editorText(page)).endsWith('(word)'), 'wrap selection: ' + await editorText(page));
  await page.keyboard.press('End'); await page.keyboard.type(" it's");
  assert((await editorText(page)).endsWith(" it's"), 'apostrophe got paired: ' + await editorText(page));
});
check('smartDashesAndEllipsis', async ({ page }) => {
  await editor(page); await page.keyboard.type('Wait-- what... ok\n\n---\n\n- item\n\n| a | b |\n| --- | --- |');
  const t = await editorText(page);
  assert(t.startsWith('Wait— what… ok'), 'dash/ellipsis: ' + t);
  assert(t.includes('\n---\n') && t.includes('- item') && t.includes('| --- | --- |'), 'Markdown broken: ' + JSON.stringify(t));
});
check('pasteLinkOnSelection', async ({ page }) => {
  await editor(page); await page.keyboard.type('Read this');
  await page.keyboard.press('Shift+ArrowLeft'); await page.keyboard.press('Shift+ArrowLeft'); await page.keyboard.press('Shift+ArrowLeft'); await page.keyboard.press('Shift+ArrowLeft');
  await page.evaluate(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'https://ia.net'); document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
  await settle(page);
  assert(await editorText(page) === 'Read [this](https://ia.net)', 'paste: ' + await editorText(page));
});
check('codeSitsOnAPanel', async ({ page }) => {
  await editor(page); await page.keyboard.insertText('# Title\n\nText\n\n    code line\n    second\n\nAfter');
  await settle(page);
  const bg = await page.evaluate(() => [...document.querySelectorAll('.cm-line.cm-codeblock')].map(l => { const c = getComputedStyle(l); return c.backgroundImage !== 'none' ? c.backgroundImage : c.backgroundColor; }));
  assert(bg.length === 2 && bg.every(b => b !== 'rgba(0, 0, 0, 0)' && (b.includes('235') || b.includes('gradient'))), 'no code panel: ' + bg);
  await page.keyboard.press(MOD + '+Home'); await settle(page);
  const hm = await page.evaluate(() => getComputedStyle(document.querySelector('.cm-md-heading .cm-md-mark')).color);
  assert(hm === 'rgb(26, 26, 26)', 'heading mark not dark: ' + hm);
}, { viewport: { width: 1280, height: 800 } });
check('commandPalette', async ({ page }) => {
  await editor(page); await page.keyboard.type('# Alpha plan\n\nSome text.'); await page.waitForTimeout(500);
  await makeDoc(page, '# Beta notes\n\nMore.');
  await page.keyboard.press(MOD + '+j'); await settle(page);
  assert(await page.isVisible('#palette'), 'palette did not open');
  const opts = () => page.evaluate(() => [...document.querySelectorAll('#palette .opt span')].map(s => s.textContent));
  assert((await opts()).length > 20, 'few commands: ' + (await opts()).length);
  await page.keyboard.type('head 2'); await settle(page);
  assert((await opts())[0] === 'Heading 2', 'first: ' + (await opts())[0]);
  await page.keyboard.press('Enter'); await settle(page);
  assert(!(await page.isVisible('#palette')), 'palette stayed open');
  assert((await editorText(page)).includes('## More.') || (await editorText(page)).startsWith('## '), 'heading not applied: ' + await editorText(page));
  await page.keyboard.type('!'); assert((await editorText(page)).includes('!'), 'focus not back in the text');
  // jump to another document by name
  await page.keyboard.press(MOD + '+j'); await page.keyboard.type('alpha'); await settle(page);
  assert((await opts())[0] === '↗ Alpha plan', 'doc first: ' + (await opts())[0]);
  await page.keyboard.press('Enter'); await settle(page);
  assert((await editorText(page)).startsWith('# Alpha plan'), 'did not open the doc');
  // a switch, then Esc
  await page.keyboard.press(MOD + '+j'); await page.keyboard.type('typewriter'); await page.keyboard.press('Enter'); await settle(page);
  assert(await page.evaluate(() => localStorage.getItem('focusUnit')) === 'typewriter', 'typewriter via palette');
  await page.keyboard.press(MOD + '+j'); await page.keyboard.press('Escape'); await settle(page);
  assert(!(await page.isVisible('#palette')) && await page.evaluate(() => !!document.activeElement.closest('#editor')), 'Esc did not return to the text');
  await page.keyboard.press(MOD + '+j'); await page.keyboard.type('zzqx'); await settle(page);
  assert(await page.textContent('#palette .none') === 'Nothing matches.', 'no empty state');
});
/* ---------- right-click menus ---------- */
const menuItems = page => page.evaluate(() => { const m = document.querySelector('#ctxmenu'); return m && !m.hidden ? [...m.querySelectorAll('button')].map(b => b.querySelector('span').textContent) : null; });
const pickItem = (page, label) => page.click(`#ctxmenu button:has-text("${label}")`);
check('rightClickRenamesDoc', async ({ page }) => {
  await editor(page); await page.keyboard.type('# Old title\n\nBody text.'); await page.waitForTimeout(500);
  await page.keyboard.press(MOD + '+0'); await settle(page);
  await page.click('#library .row.doc', { button: 'right' }); await settle(page);
  const items = await menuItems(page);
  assert(items && items.includes('Rename') && items.includes('Move to trash'), 'doc menu: ' + items);
  await pickItem(page, 'Rename'); await settle(page);
  assert(await page.isVisible('#library .dedit'), 'no title field');
  await page.keyboard.press(MOD + '+a'); await page.keyboard.type('New title'); await page.keyboard.press('Enter'); await page.waitForTimeout(600);
  const d = (await store(page)).find(x => x.text.includes('Body text.'));
  assert(d.text === '# New title\n\nBody text.', 'stored: ' + JSON.stringify(d.text));
  assert((await editorText(page)).startsWith('# New title'), 'open editor not updated: ' + await editorText(page));
  assert((await rows(page))[0] === 'New title', 'list: ' + await rows(page));
});
check('rightClickFolderRenameAndArchive', async ({ page }) => {
  await editor(page); await page.keyboard.type('Folder doc'); await page.waitForTimeout(500);
  await moveTo(page, 'Alpha');
  await page.keyboard.press(MOD + '+0'); await settle(page);
  await page.click('#library .frow[data-folder="Alpha"]', { button: 'right' }); await settle(page);
  await pickItem(page, 'Rename'); await settle(page);
  await page.keyboard.press(MOD + '+a'); await page.keyboard.type('Beta'); await page.keyboard.press('Enter'); await page.waitForTimeout(500);
  assert((await store(page)).find(x => x.text === 'Folder doc').folder === 'Beta', 'doc folder not renamed');
  await page.click('#library .frow[data-folder="Beta"]', { button: 'right' }); await settle(page);
  await pickItem(page, 'Archive'); await page.waitForTimeout(500);
  assert(!(await folderRows(page)).includes('Beta'), 'not archived: ' + await folderRows(page));
});
check('rightClickBlankNewFolder', async ({ page }) => {
  await editor(page); await page.keyboard.type('Something'); await page.waitForTimeout(500);
  await page.keyboard.press(MOD + '+0'); await settle(page);
  const box = await page.locator('#library .libcol').boundingBox();
  await page.mouse.click(box.x + 40, box.y + box.height - 60, { button: 'right' }); await settle(page);
  assert(JSON.stringify(await menuItems(page)) === '["New document","New folder"]', 'blank menu: ' + await menuItems(page));
  await pickItem(page, 'New folder'); await settle(page);
  await page.keyboard.type('From menu'); await page.keyboard.press('Enter'); await page.waitForTimeout(400);
  assert((await folderRows(page)).includes('From menu'), 'folder: ' + await folderRows(page));
});
check('rightClickFormatsText', async ({ page }) => {
  await editor(page); await page.keyboard.type('make this bold'); await page.keyboard.press('Shift+Home'); await settle(page);
  const line = await page.locator('.cm-line').first().boundingBox();
  await page.mouse.click(line.x + 20, line.y + line.height / 2, { button: 'right' }); await settle(page);
  const items = await menuItems(page);
  assert(items && items.includes('Bold') && items.includes('Copy'), 'text menu: ' + items);
  await pickItem(page, 'Bold'); await settle(page);
  assert(await editorText(page) === '**make this bold**', 'bold: ' + await editorText(page));
  await page.keyboard.type('!');
  assert((await editorText(page)).includes('!'), 'focus not back in the text');
  // keyboard: open, Esc closes, typing goes on in the text
  await page.mouse.click(line.x + 20, line.y + line.height / 2, { button: 'right' }); await settle(page);
  await page.keyboard.press('Escape'); await settle(page);
  assert(await menuItems(page) === null, 'Esc did not close');
  await page.keyboard.type('?'); assert((await editorText(page)).includes('?'), 'typing after Esc lost');
  assert(await page.evaluate(() => document.body.classList.contains('moment-write')), 'Esc left Write');
});
check('secondRightClickIsChromes', async ({ page }) => {
  await editor(page); await page.keyboard.type('Speling here'); await settle(page);
  const line = await page.locator('.cm-line').first().boundingBox();
  const x = line.x + 30, y = line.y + line.height / 2;
  await page.mouse.click(x, y, { button: 'right' }); await settle(page);
  assert(await menuItems(page), 'first right-click: no menu');
  const prevented = await page.evaluate(([x, y]) => { const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }); document.elementFromPoint(x, y).dispatchEvent(ev); return ev.defaultPrevented; }, [x, y]);
  assert(!prevented && await menuItems(page) === null, 'second right-click did not hand over to Chrome');
});

/* ---------- run ---------- */
const only = process.argv.slice(2);
let failed = 0;
for (const [name, fn] of Object.entries(checks)) {
  if (only.length && !only.includes(name)) continue;
  const env = await fresh(fn.opts);
  try { await fn(env); if (env.page.errors.length) throw new Error('page errors: ' + env.page.errors.join('; ')); console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name + ':', e.message.split('\n').slice(0, process.env.LONG ? 12 : 1).join('\n')); }
  await env.ctx.close();
}
await browser.close(); server.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
