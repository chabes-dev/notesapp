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
