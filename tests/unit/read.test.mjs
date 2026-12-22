import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRead } from '../../src/read.js';

test('{{TOC}} becomes a linked table of contents of the headings', () => {
  const html = renderRead({ text: '# Title\n\n{{TOC}}\n\n## One\n\nText.\n\n### One and a half\n\n## Two\n', updated: 0 });
  assert.match(html, /<nav class="toc">/);
  assert.match(html, /<a href="#one">One<\/a>/);
  assert.match(html, /<a href="#one-and-a-half">One and a half<\/a>/);
  assert.match(html, /<h2 id="one">One<\/h2>/);
  assert.doesNotMatch(html, /\{\{TOC\}\}/);
});
test('repeated headings get unique ids', () => {
  const html = renderRead({ text: '# T\n\n{{TOC}}\n\n## Notes\n\n## Notes\n', updated: 0 });
  assert.match(html, /id="notes"/); assert.match(html, /id="notes-2"/);
});
test('no {{TOC}}, no nav', () => {
  assert.doesNotMatch(renderRead({ text: '# T\n\n## A\n', updated: 0 }), /toc/);
});

const docs = { 'chapter one': '# Chapter one\n\nIt began.', 'loop': '# Loop\n\n/Loop\n\nAgain.' };
const lookup = t => docs[t.toLowerCase()] ?? null;
test('a /Title line embeds that document (content block)', () => {
  const html = renderRead({ text: '# Book\n\n/Chapter one\n\nThe end.', updated: 0 }, { lookup });
  assert.match(html, /<h1 id="chapter-one">Chapter one<\/h1>/);
  assert.match(html, /<p>It began.<\/p>/);
  assert.doesNotMatch(html, /\/Chapter one/);
});
test('content blocks: unknown titles stay text, cycles stop', () => {
  assert.match(renderRead({ text: '# B\n\n/Nobody here', updated: 0 }, { lookup }), /\/Nobody here/);
  const html = renderRead({ text: '# B\n\n/Loop', updated: 0 }, { lookup });
  assert.equal((html.match(/Again\./g) || []).length, 1);
});
test('[[wikilinks]] render as links to documents', () => {
  const html = renderRead({ text: '# B\n\nSee [[Chapter one]] and [[Other|that one]]. `[[code]]`', updated: 0 }, { lookup });
  assert.match(html, /<a class="wikilink" href="#" data-wiki="Chapter one">Chapter one<\/a>/);
  assert.match(html, /<a class="wikilink" href="#" data-wiki="Other">that one<\/a>/);
  assert.match(html, /<code>\[\[code\]\]<\/code>/);
});

test('footnotes: numbered by first use, listed at the end, definitions removed from the text', () => {
  const html = renderRead({ text: '# T\n\nOne[^b] and two[^a].\n\n[^a]: Second note.\n[^b]: First **note**.', updated: 0 });
  assert.match(html, /One<sup class="fnref"><a href="#fn-b" id="fnref-b">1<\/a><\/sup> and two<sup class="fnref"><a href="#fn-a" id="fnref-a">2<\/a><\/sup>/);
  assert.match(html, /<section class="footnotes"><ol><li id="fn-b">First <strong>note<\/strong>\. <a href="#fnref-b"[^>]*>↩<\/a><\/li><li id="fn-a">Second note\./);
  assert.doesNotMatch(html, /\[\^a\]:/);
});
test('footnotes: a reference without a note stays as typed', () => {
  assert.match(renderRead({ text: 'See [^x].', updated: 0 }), /See \[\^x\]\./);
});

test('Read uses smart punctuation outside code', () => {
  const html = renderRead({ text: `She said "it's fine" -- then left... \`"raw"\``, updated: 0 });
  assert.match(html, /She said “it’s fine” — then left… <code>&quot;raw&quot;<\/code>/);
});
