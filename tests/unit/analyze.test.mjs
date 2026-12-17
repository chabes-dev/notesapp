import test from 'node:test';
import assert from 'node:assert/strict';
import { detectLang, tagWords, styleIssues } from '../../src/analyze.js';

const wordAt = (text, word) => text.search(new RegExp(`(?<![\\p{L}])${word}(?![\\p{L}])`, 'u'));
const tagOf = (text, lang, word) => { const from = wordAt(text, word); const t = tagWords(text, lang).find(x => x.from === from && x.to === from + word.length); return t && t.pos; };
const issues = (text, lang) => styleIssues(text, lang).map(i => [text.slice(i.from, i.to).toLowerCase(), i.kind]);

test('detectsPortuguese', () => assert.equal(detectLang('Eu não sei se isso vai dar certo, mas vamos tentar.'), 'pt'));
test('detectsEnglish', () => assert.equal(detectLang('I do not know if this is going to work, but we will try.'), 'en'));
test('emptyIsEnglish', () => assert.equal(detectLang(''), 'en'));

test('enTags', () => {
  const s = 'The quick fox runs quietly and happily.';
  assert.equal(tagOf(s, 'en', 'quick'), 'adj');
  assert.equal(tagOf(s, 'en', 'fox'), 'noun');
  assert.equal(tagOf(s, 'en', 'runs'), 'verb');
  assert.equal(tagOf(s, 'en', 'quietly'), 'adv');
  assert.equal(tagOf(s, 'en', 'and'), 'conj');
});
test('ptTags', () => {
  const s = 'A solução rápida funciona perfeitamente e ninguém reclamou.';
  assert.equal(tagOf(s, 'pt', 'solução'), 'noun');
  assert.equal(tagOf(s, 'pt', 'funciona'), 'verb');
  assert.equal(tagOf(s, 'pt', 'perfeitamente'), 'adv');
  assert.equal(tagOf(s, 'pt', 'e'), 'conj');
  assert.equal(tagOf(s, 'pt', 'reclamou'), 'verb');
});
test('tagsHaveOffsetsAfterMarkdown', () => {
  const s = '# Title\n\nThe **bold** dog barks.';
  assert.equal(tagOf(s, 'en', 'dog'), 'noun');
  for (const t of tagWords(s, 'en')) assert.ok(!/[*#]/.test(s.slice(t.from, t.to)), 'tag covers markdown: ' + s.slice(t.from, t.to));
});
test('fillers', () => {
  assert.deepEqual(issues('This is basically very good.', 'en'), [['basically', 'filler'], ['very', 'filler']]);
  assert.deepEqual(issues('Na verdade, é meio que isso.', 'pt'), [['na verdade', 'filler'], ['meio que', 'filler']]);
});
test('cliches', () => {
  assert.deepEqual(issues('We need to think outside the box.', 'en'), [['think outside the box', 'cliche']]);
  assert.deepEqual(issues('No fim do dia, tudo certo.', 'pt'), [['no fim do dia', 'cliche']]);
});
test('wholeWordsOnly', () => assert.deepEqual(issues('Every verywell thing.', 'en'), []));
test('repeatedWord', () => {
  const s = 'Our strategy is simple and the strategy works.';
  const r = styleIssues(s, 'en').filter(i => i.kind === 'redundancy');
  assert.equal(r.length, 1);
  assert.equal(r[0].from, s.lastIndexOf('strategy'));
  assert.equal(styleIssues('strategy ' + 'xy '.repeat(12) + 'strategy', 'en').filter(i => i.kind === 'redundancy').length, 0);
});
