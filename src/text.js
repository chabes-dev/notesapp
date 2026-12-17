// Small text helpers: the sentence under the cursor (for Focus), titles and counts.

const ABBR = new Set(['sr', 'sra', 'srta', 'dr', 'dra', 'mr', 'mrs', 'ms', 'prof', 'e.g', 'i.e', 'etc', 'vs', 'p.ex', 'cf', 'av']);
const TERM = '.!?…';
const CLOSE = '"\'”’)]»';

// Is there a sentence break right after the terminator run that ends at `end` (exclusive)?
function breaksAfter(line, termStart, end) {
  if (end < line.length && !/\s/.test(line[end])) return false;      // "3.50", "a.b"
  if (line[termStart] === '.' && end - termStart === 1) {
    const word = line.slice(0, termStart).match(/[\p{L}.]+$/u);
    if (word && ABBR.has(word[0].toLowerCase())) return false;       // "Sr. Silva", "e.g. Pens"
  }
  return true;
}

export function sentenceAt(text, pos) {
  const ls = text.lastIndexOf('\n', pos - 1) + 1;
  let le = text.indexOf('\n', pos); if (le < 0) le = text.length;
  const line = text.slice(ls, le);
  if (!line.trim()) return { from: pos, to: pos };
  const rel = pos - ls;
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    if (!TERM.includes(line[i])) continue;
    let j = i; while (j < line.length && TERM.includes(line[j])) j++;
    while (j < line.length && CLOSE.includes(line[j])) j++;
    if (!breaksAfter(line, i, j)) { i = j - 1; continue; }
    if (rel < j || (rel === j && j === line.length)) return { from: ls + start, to: ls + j };
    let k = j; while (k < line.length && /\s/.test(line[k])) k++;
    if (rel < k) return { from: ls + start, to: ls + j };             // cursor in the gap: previous sentence
    start = k; i = k - 1;
  }
  let end = line.length; while (end > start && /\s/.test(line[end - 1])) end--;
  return { from: ls + start, to: ls + end };
}

export function titleOf(text) {
  for (const raw of String(text || '').split('\n')) {
    const t = raw.replace(/^\s*#+\s*/, '').trim();
    if (t) return t.slice(0, 80);
  }
  return 'Untitled';
}

const plain = text => String(text || '')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/gm, '')
  .replace(/^\s*(?:#+|>)\s*/gm, '')
  .replace(/[*_~`]+/g, '');

export function stats(text) {
  const p = plain(text);
  const words = (p.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
  const lines = p.split('\n').map(l => l.trim()).filter(Boolean);
  let sentences = 0;
  for (const line of lines) {
    for (let pos = 0; pos < line.length;) {
      const r = sentenceAt(line, pos);
      if (/[\p{L}\p{N}]/u.test(line.slice(r.from, r.to))) sentences++;
      pos = Math.max(r.to, pos) + 1;
      while (pos < line.length && /\s/.test(line[pos])) pos++;
    }
  }
  const chars = lines.join('').length;
  const charsNoSpace = lines.join('').replace(/\s+/g, '').length;
  const marks = String(text || '').match(/^\s*[-*+]\s+\[[ xX]\]/gm) || [];
  const tasks = { done: marks.filter(m => /x/i.test(m)).length, total: marks.length };
  return { words, minutes: Math.ceil(words / 230), seconds: Math.round(words / 230 * 60), chars, charsNoSpace, sentences, tasks };
}
