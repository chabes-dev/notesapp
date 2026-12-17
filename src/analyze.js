// Edit-moment analysis: language, parts of speech, style check. Runs in the browser.
import nlp from 'compromise';
import * as EN from './words-en.js';
import * as PT from './words-pt.js';

const LISTS = { en: EN, pt: PT };
const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
// Markdown marks are replaced by spaces (same length) so offsets stay true and marks are never tagged.
const unmark = text => text.replace(/^(\s*)(#{1,6}\s|>\s?|[-*+]\s(?:\[[ xX]\]\s)?|\d+\.\s)/gm, (m, sp, mk) => sp + ' '.repeat(mk.length)).replace(/[*_~`#[\]()]/g, ' ');

export function detectLang(text) {
  const words = (String(text || '').toLowerCase().match(WORD) || []);
  const en = new Set(EN.STOP), pt = new Set(PT.STOP);
  let e = 0, p = 0;
  for (const w of words) { if (en.has(w)) e++; if (pt.has(w)) p++; }
  return p > e ? 'pt' : 'en';
}

function tagEnglish(text) {
  const out = [];
  const map = { Noun: 'noun', Verb: 'verb', Adjective: 'adj', Adverb: 'adv', Conjunction: 'conj' };
  for (const t of nlp(text).terms().json({ offset: true })) {
    const term = t.terms[0]; if (!term) continue;
    const tag = ['Conjunction', 'Adverb', 'Adjective', 'Verb', 'Noun'].find(k => term.tags.includes(k));
    if (!tag || term.tags.includes('Pronoun')) continue;
    const word = term.text; if (!word) continue;
    const from = text.indexOf(word, t.offset.start);
    if (from < 0 || from > t.offset.start + t.offset.length) continue;
    out.push({ from, to: from + word.length, pos: map[tag] });
  }
  return out;
}

const PT_VERB = /(?:ar|er|ir|ou|ava|avam|ando|endo|indo|ado|ada|ido|ida|aram|eram|iram|emos|amos|imos)$/;
const PT_ADJ = /(?:oso|osa|ível|ivel|ável|avel|al|ante|ente|ico|ica|ivo|iva)$/;
const PT_NOUN = /(?:ção|ções|são|dade|dades|mento|mentos|ismo|agem|eza|ura|ência|ância)$/;
function tagPortuguese(text) {
  const out = [];
  const conj = new Set(PT.CONJ), adv = new Set(PT.ADV), verbs = new Set(PT.VERBS), adj = new Set(PT.ADJ), dets = new Set(PT.DETS);
  let prev = '';
  for (const m of text.matchAll(WORD)) {
    const w = m[0].toLowerCase(), from = m.index;
    let pos = null;
    if (conj.has(w)) pos = 'conj';
    else if (adv.has(w) || /mente$/.test(w)) pos = 'adv';
    else if (verbs.has(w)) pos = 'verb';
    else if (adj.has(w)) pos = 'adj';
    else if (PT_NOUN.test(w) || dets.has(prev) && !PT_VERB.test(w) && !PT_ADJ.test(w)) pos = w.length > 2 && !dets.has(w) ? 'noun' : null;
    else if (PT_ADJ.test(w) && w.length > 4) pos = 'adj';
    else if (PT_VERB.test(w) && w.length > 3 || /[^aeiou]a$/.test(w) && !dets.has(prev) && w.length > 4) pos = 'verb';
    if (pos) out.push({ from, to: from + m[0].length, pos });
    prev = w;
  }
  return out;
}

export function tagWords(text, lang) {
  const clean = unmark(String(text || ''));
  return lang === 'pt' ? tagPortuguese(clean) : tagEnglish(clean);
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const phraseRe = list => new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...list].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
const RE = {};
const res = lang => RE[lang] || (RE[lang] = { filler: phraseRe(LISTS[lang].FILLERS), cliche: phraseRe(LISTS[lang].CLICHES), redundancy: phraseRe(LISTS[lang].REDUNDANT) });

export function styleIssues(text, lang) {
  const L = LISTS[lang] ? lang : 'en';
  const src = String(text || ''), out = [];
  const taken = [];
  const free = (a, b) => !taken.some(([x, y]) => a < y && b > x);
  for (const kind of ['cliche', 'redundancy', 'filler']) {          // longest, most specific first
    for (const m of src.matchAll(res(L)[kind])) {
      const a = m.index, b = a + m[0].length;
      if (!free(a, b)) continue;
      taken.push([a, b]); out.push({ from: a, to: b, kind });
    }
  }
  const stop = new Set(LISTS[L].STOP), seen = new Map();
  let i = 0;
  for (const m of src.matchAll(WORD)) {
    const w = m[0].toLowerCase();
    if (w.length >= 4 && !stop.has(w)) {
      if (seen.has(w) && i - seen.get(w) <= 12 && free(m.index, m.index + m[0].length)) out.push({ from: m.index, to: m.index + m[0].length, kind: 'redundancy' });
      seen.set(w, i);
    }
    i++;
  }
  return out.sort((a, b) => a.from - b.from);
}
