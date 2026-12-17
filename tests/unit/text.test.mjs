import test from 'node:test';
import assert from 'node:assert/strict';
import { sentenceAt, titleOf, stats } from '../../src/text.js';

const at = (text, word) => { const pos = text.indexOf(word) + 1; const r = sentenceAt(text, pos); return text.slice(r.from, r.to); };

test('simpleSentences', () => {
  assert.deepEqual(sentenceAt('One. Two.', 6), { from: 5, to: 9 });
  assert.equal(at('One. Two.', 'One'), 'One.');
});
test('abbreviationsAndDecimals', () => {
  const s = 'Sr. Silva pagou R$ 3.50 😀. Depois saiu.';
  assert.equal(at(s, 'pagou'), 'Sr. Silva pagou R$ 3.50 😀.');
  assert.equal(at(s, 'Depois'), 'Depois saiu.');
  assert.equal(at('We use tools, e.g. Pens and paper. Next one.', 'paper'), 'We use tools, e.g. Pens and paper.');
});
test('questionsAndEllipsis', () => {
  assert.equal(at('Really? Yes! Maybe… Then "Quoted" here.', 'Yes'), 'Yes!');
  assert.equal(at('Really? Yes! Maybe… Then "Quoted" here.', 'Maybe'), 'Maybe…');
  assert.equal(at('It ended. "Quoted" here.', 'here'), '"Quoted" here.');
});
test('stopsAtNewline', () => {
  assert.equal(at('# A title\nBody text here', 'Body'), 'Body text here');
  assert.equal(at('# A title\nBody text here', 'title'), '# A title');
});
test('blankLine', () => {
  assert.deepEqual(sentenceAt('A.\n\nB.', 3), { from: 3, to: 3 });
});
test('titleStripsHashes', () => {
  assert.equal(titleOf('## Hi\n'), 'Hi');
  assert.equal(titleOf('\n\n  First real line  \nmore'), 'First real line');
  assert.equal(titleOf('x'.repeat(100)).length, 80);
});
test('untitled', () => {
  assert.equal(titleOf(''), 'Untitled');
  assert.equal(titleOf('#  \n\n'), 'Untitled');
});
test('statsCounts', () => {
  const wm = t => { const { words, minutes } = stats(t); return { words, minutes }; };
  assert.deepEqual(wm('# A b\n\n**c** d'), { words: 4, minutes: 1 });
  assert.deepEqual(wm(''), { words: 0, minutes: 0 });
  assert.deepEqual(wm('- [ ] task one\n> quote'), { words: 3, minutes: 1 });
  assert.equal(stats('w '.repeat(461)).minutes, 3);
});

test('noIsNotAbbreviation', () => {
  assert.equal(at('I said no. Then I left.', 'Then'), 'Then I left.');
  assert.equal(at('Turn left at 1st. Main road.', 'Main'), 'Main road.');
});

test('stats: characters, sentences, reading time, tasks', () => {
  const s = stats('# Title\n\nOne two three. Four five!\n\n- [x] done thing\n- [ ] open thing\n');
  assert.equal(s.words, 10);
  assert.equal(s.sentences, 5);           // Title · One two three. · Four five! · done thing · open thing
  assert.deepEqual(s.tasks, { done: 1, total: 2 });
  assert.equal(s.chars, 'TitleOne two three. Four five!done thingopen thing'.length);
  assert.equal(s.charsNoSpace, 'TitleOnetwothree.Fourfive!donethingopenthing'.length);
  assert.equal(s.seconds, Math.round(10 / 230 * 60));
});
test('stats: abbreviations do not end sentences', () => {
  assert.equal(stats('Dr. Silva arrived. He sat.').sentences, 2);
});
