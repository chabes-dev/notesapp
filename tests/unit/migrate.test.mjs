import test from 'node:test';
import assert from 'node:assert/strict';
import { tiptapToMarkdown as md } from '../../src/migrate.js';

const doc = (...content) => ({ type: 'doc', content });
const p = (...content) => ({ type: 'paragraph', content });
const t = (text, marks) => (marks ? { type: 'text', text, marks: marks.map(m => typeof m === 'string' ? { type: m } : m) } : { type: 'text', text });
const li = (...content) => ({ type: 'listItem', content });

test('headings', () => {
  assert.equal(md(doc({ type: 'heading', attrs: { level: 1 }, content: [t('A')] }, { type: 'heading', attrs: { level: 2 }, content: [t('A')] }, { type: 'heading', attrs: { level: 3 }, content: [t('A')] })),
    '# A\n\n## A\n\n### A\n');
});

test('marks', () => {
  assert.equal(md(doc(p(t('a', ['bold'])))), '**a**\n');
  assert.equal(md(doc(p(t('a', ['italic'])))), '_a_\n');
  assert.equal(md(doc(p(t('a', ['strike'])))), '~~a~~\n');
  assert.equal(md(doc(p(t('a', ['code'])))), '`a`\n');
  assert.equal(md(doc(p(t('a', [{ type: 'link', attrs: { href: 'https://x.y' } }])))), '[a](https://x.y)\n');
  assert.equal(md(doc(p(t('a', ['underline'])))), 'a\n');
  assert.equal(md(doc(p(t('a', ['bold', 'italic'])))), '**_a_**\n');
});

test('lists', () => {
  assert.equal(md(doc({ type: 'bulletList', content: [li(p(t('a'))), li(p(t('b')))] })), '- a\n- b\n');
  assert.equal(md(doc({ type: 'bulletList', attrs: { dashed: true }, content: [li(p(t('a')))] })), '- a\n');
  assert.equal(md(doc({ type: 'orderedList', content: [li(p(t('a'))), li(p(t('b')))] })), '1. a\n2. b\n');
  assert.equal(md(doc({ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [p(t('a'))] }, { type: 'taskItem', attrs: { checked: true }, content: [p(t('b'))] }] })), '- [ ] a\n- [x] b\n');
  assert.equal(md(doc({ type: 'bulletList', content: [li(p(t('a')), { type: 'bulletList', content: [li(p(t('b')))] })] })), '- a\n  - b\n');
});

test('blocks', () => {
  assert.equal(md(doc({ type: 'blockquote', content: [p(t('a'))] })), '> a\n');
  assert.equal(md(doc({ type: 'codeBlock', content: [t('x = 1')] })), '```\nx = 1\n```\n');
  assert.equal(md(doc(p(t('a')), { type: 'horizontalRule' }, p(t('b')))), 'a\n\n---\n\nb\n');
  assert.equal(md(doc(p(t('a'), { type: 'hardBreak' }, t('b')))), 'a  \nb\n');
});

test('indentAttr', () => {
  assert.equal(md(doc({ type: 'paragraph', attrs: { indent: 2 }, content: [t('a')] })), '\u00A0\u00A0\u00A0\u00A0a\n');
  assert.equal(md(doc({ type: 'bulletList', content: [{ type: 'listItem', attrs: { indent: 1 }, content: [p(t('a'))] }] })), '  - a\n');
});

test('nullDocUsesText', () => {
  assert.equal(md(null, 'Title\nline two'), 'Title\n\nline two\n');
});

test('emptyDoc', () => {
  assert.equal(md(doc({ type: 'paragraph' })), '');
});

test('spacesOutsideMarks', () => {
  assert.equal(md(doc(p(t('The tension is '), t('trust ', ['bold']), t('not price.')))), 'The tension is **trust** not price.\n');
  assert.equal(md(doc(p(t('a'), t(' b', ['italic'])))), 'a _b_\n');
  assert.equal(md(doc(p(t('a'), t(' ', ['bold']), t('b')))), 'a b\n');
});
test('malformedContentFallsBack', () => {
  assert.equal(md({ type: 'doc', content: 'oops' }, 'Fallback text'), 'Fallback text\n');
});
