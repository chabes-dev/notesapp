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
  assert.deepEqual(stats('# A b\n\n**c** d'), { words: 4, minutes: 1 });
  assert.deepEqual(stats(''), { words: 0, minutes: 0 });
  assert.deepEqual(stats('- [ ] task one\n> quote'), { words: 3, minutes: 1 });
  assert.equal(stats('w '.repeat(461)).minutes, 3);
});

test('noIsNotAbbreviation', () => {
  assert.equal(at('I said no. Then I left.', 'Then'), 'Then I left.');
  assert.equal(at('Turn left at 1st. Main road.', 'Main'), 'Main road.');
});
