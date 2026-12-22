// The writing surface: CodeMirror 6 over plain Markdown.
// Write: one sentence in focus, line kept at the centre, Markdown marks faded.
// Edit: no focus; parts of speech coloured, style issues marked.
import { EditorState, StateField, StateEffect, EditorSelection, Transaction } from '@codemirror/state';
import { EditorView, ViewPlugin, Decoration, keymap, placeholder, drawSelection } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { search, searchKeymap, openSearchPanel } from '@codemirror/search';
import { autocompletion, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { blockName } from './read.js';
import { sentenceAt } from './text.js';
import { detectLang, tagWords, styleIssues } from './analyze.js';

const setModeFx = StateEffect.define();
const modeField = StateField.define({
  create: () => 'write',
  update: (v, tr) => { for (const e of tr.effects) if (e.is(setModeFx)) v = e.value; return v; },
});

// Focus unit: the sentence (default) or the paragraph, flipped with ⌘D.
// What the ≡ menu switches: typewriter scrolling, and syntax/style colours while writing.
const setOptsFx = StateEffect.define();
const optsField = StateField.define({
  create: () => ({ analyze: false }),
  update: (v, tr) => { for (const e of tr.effects) if (e.is(setOptsFx)) v = { ...v, ...e.value }; return v; },
});
const setUnitFx = StateEffect.define();
const unitField = StateField.define({
  create: () => 'sentence',
  update: (v, tr) => { for (const e of tr.effects) if (e.is(setUnitFx)) v = e.value; return v; },
});

/* ---------- faded Markdown marks + semantic styling (both moments) ---------- */
const MARKS = new Set(['HeaderMark', 'EmphasisMark', 'CodeMark', 'ListMark', 'QuoteMark', 'LinkMark', 'URL', 'StrikethroughMark', 'TaskMarker', 'CodeInfo', 'HorizontalRule']);
const STYLE = { StrongEmphasis: 'cm-md-strong', Emphasis: 'cm-md-em', Strikethrough: 'cm-md-strike', InlineCode: 'cm-md-code', FencedCode: 'cm-md-code' };
const markDeco = Decoration.mark({ class: 'cm-md-mark' });
// iA hangs Markdown marks in the margin so text lines up: '## ' sits left of the text column.
const hang = n => Decoration.line({ class: 'cm-hang cm-hang-' + Math.min(n, 8) });
function hangDecos(view) {
  const out = [], tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos);
      const m = /^(#{1,6} |[-*+] (?:\[[ xX]\] )?|\d{1,3}[.)] |> )/.exec(line.text);
      if (m) { const n = tree.resolveInner(line.from, 1).name; if (!/Code/.test(n)) out.push(hang(m[0].length).range(line.from)); }
      pos = line.to + 1;
    }
  }
  return Decoration.set(out, true);
}
const hanging = ViewPlugin.fromClass(class {
  constructor(v) { this.decorations = hangDecos(v); }
  update(u) { if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = hangDecos(u.view); }
}, { decorations: v => v.decorations });
const headLine = Decoration.line({ class: 'cm-md-heading' });
function mdDecos(view) {
  const out = [];
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from, to,
      enter: n => {
        if (MARKS.has(n.name)) out.push(markDeco.range(n.from, n.to));
        else if (STYLE[n.name]) out.push(Decoration.mark({ class: STYLE[n.name] }).range(n.from, n.to));
        else if (/^ATXHeading/.test(n.name)) out.push(headLine.range(view.state.doc.lineAt(n.from).from));
        if (n.name === 'CodeBlock' || n.name === 'FencedCode') {          // iA: code sits on a grey panel
          const doc = view.state.doc, a = doc.lineAt(n.from).number, b = doc.lineAt(n.to).number;
          // Indented code: the panel starts where the indent ends, as in iA.
          let indent = 0;
          if (n.name === 'CodeBlock') { indent = Infinity; for (let i = a; i <= b; i++) { const t = doc.line(i).text; if (t.trim()) indent = Math.min(indent, t.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length); } if (!isFinite(indent)) indent = 0; }
          const attributes = indent ? { style: `--code-in: ${Math.max(0, indent - 0.8)}ch` } : undefined;
          for (let i = a; i <= b; i++) out.push(Decoration.line({ class: 'cm-codeblock' + (indent ? ' cm-codeblock-in' : '') + (i === a ? ' cm-codeblock-first' : '') + (i === b ? ' cm-codeblock-last' : ''), attributes }).range(doc.line(i).from));
        }
      },
    });
  }
  return Decoration.set(out.filter(r => r.from < r.to || /cm-md-heading|cm-codeblock/.test(r.value.spec.class)), true);
}
const markdownLook = ViewPlugin.fromClass(class {
  constructor(v) { this.decorations = mdDecos(v); }
  update(u) { if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = mdDecos(u.view); }
}, { decorations: v => v.decorations });

/* ---------- Write: focus on the current sentence ---------- */
const fade = Decoration.mark({ class: 'cm-unfocused' });
function focusDecos(view) {
  const unit = view.state.field(unitField);
  if (view.state.field(modeField) !== 'write' || (unit !== 'sentence' && unit !== 'paragraph')) return Decoration.none;   // typewriter: nothing fades
  const { state } = view, head = state.selection.main.head;
  const [a, b] = state.field(unitField) === 'paragraph' ? paragraphAt(state.doc, head) : sentenceRange(state.doc, head);
  const out = [];
  for (const { from, to } of view.visibleRanges) {
    if (from < Math.min(a, to)) out.push(fade.range(from, Math.min(a, to)));
    if (Math.max(b, from) < to) out.push(fade.range(Math.max(b, from), to));
  }
  return Decoration.set(out, true);
}
function sentenceRange(doc, pos) {
  const line = doc.lineAt(pos), s = sentenceAt(line.text, pos - line.from);
  return [line.from + s.from, line.from + s.to];
}
// A paragraph is the run of non-blank lines around the cursor.
function paragraphAt(doc, pos) {
  let first = doc.lineAt(pos), last = first;
  if (!first.text.trim()) return [first.from, first.to];
  while (first.number > 1 && doc.line(first.number - 1).text.trim()) first = doc.line(first.number - 1);
  while (last.number < doc.lines && doc.line(last.number + 1).text.trim()) last = doc.line(last.number + 1);
  return [first.from, last.to];
}
const focusMode = ViewPlugin.fromClass(class {
  constructor(v) { this.decorations = focusDecos(v); }
  update(u) { if (u.docChanged || u.selectionSet || u.viewportChanged || u.transactions.some(t => t.effects.some(e => e.is(setModeFx) || e.is(setUnitFx)))) this.decorations = focusDecos(u.view); }
}, { decorations: v => v.decorations });

// Typewriter: in Write, every edit or cursor move keeps the cursor line at the vertical centre.
// Not while the mouse is choosing: scrolling under a held button makes CodeMirror re-read the line
// under the pointer, which moves the cursor, which scrolls again (the text bounced up and down).
// The line is centred once, after the button is released.
const typewriter = EditorState.transactionExtender.of(tr => {
  if (tr.state.field(modeField) !== 'write' || tr.state.field(unitField) === 'off' || !(tr.docChanged || tr.selection)) return null;
  if (tr.isUserEvent('select.pointer')) return null;
  return { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: 'center' }) };
});
const centreAfterClick = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view; this.down = false;
    this.onUp = () => {
      if (!this.down) return; this.down = false;
      setTimeout(() => {                              // after CodeMirror has finished its own mouse selection
        const v = this.view;
        if (v.inputState && v.inputState.mouseSelection) return;
        if (v.state.field(modeField) !== 'write' || v.state.field(unitField) === 'off' || !v.state.selection.main.empty) return;
        v.dispatch({ effects: EditorView.scrollIntoView(v.state.selection.main.head, { y: 'center' }) });
      }, 0);
    };
    view.dom.ownerDocument.addEventListener('mouseup', this.onUp);
  }
  destroy() { this.view.dom.ownerDocument.removeEventListener('mouseup', this.onUp); }
}, { eventHandlers: { mousedown(e) { if (e.button === 0) this.down = true; } } });

/* ---------- Edit: parts of speech + style check on what's visible ---------- */
const MARGIN = 2000;
function analysisDecos(view) {
  if (view.state.field(modeField) !== 'edit' && !view.state.field(optsField).analyze) return Decoration.none;
  const doc = view.state.doc, out = [], done = [];
  for (const { from, to } of view.visibleRanges) {
    const a = doc.lineAt(Math.max(0, from - MARGIN)).from, b = doc.lineAt(Math.min(doc.length, to + MARGIN)).to;
    if (done.some(([x, y]) => a >= x && b <= y)) continue;
    done.push([a, b]);
    const text = doc.sliceString(a, b), lang = detectLang(text);
    for (const t of tagWords(text, lang)) out.push(Decoration.mark({ class: 'cm-pos-' + t.pos }).range(a + t.from, a + t.to));
    for (const i of styleIssues(text, lang)) out.push(Decoration.mark({ class: 'cm-issue-' + i.kind }).range(a + i.from, a + i.to));
  }
  return Decoration.set(out, true);
}
const analysis = ViewPlugin.fromClass(class {
  constructor(v) { this.view = v; this.decorations = analysisDecos(v); this.timer = 0; }
  update(u) {
    const modeChanged = u.transactions.some(t => t.effects.some(e => e.is(setModeFx) || e.is(setOptsFx)));
    if (modeChanged) { this.decorations = analysisDecos(u.view); return; }
    if (u.docChanged) this.decorations = this.decorations.map(u.changes);
    if (u.docChanged || u.viewportChanged) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { this.decorations = analysisDecos(this.view); this.view.dispatch({}); }, 150);
    }
  }
  destroy() { clearTimeout(this.timer); }
}, { decorations: v => v.decorations });

/* ---------- Markdown by keys: ⌘B ⌘I ⌘K ---------- */
function wrap(view, before, after, cursorInAfter = 0) {
  view.dispatch(view.state.changeByRange(r => {
    const text = view.state.sliceDoc(r.from, r.to);
    const insert = before + text + after;
    const pos = r.empty || cursorInAfter ? r.from + before.length + text.length + cursorInAfter : null;
    return {
      changes: { from: r.from, to: r.to, insert },
      range: pos != null ? EditorSelection.cursor(pos) : EditorSelection.range(r.from + before.length, r.from + before.length + text.length),
    };
  }), { userEvent: 'input' });
  return true;
}

/* ---------- iA's small touches: brackets close themselves (closeBrackets), -- becomes —, ... becomes …,
   and a link pasted onto selected text becomes [text](link). ---------- */
const smartTyping = EditorView.inputHandler.of((view, from, to, text) => {
  if ((text !== '-' && text !== '.') || from !== to) return false;
  const { state } = view, line = state.doc.lineAt(from), before = line.text.slice(0, from - line.from);
  if (/^\s*([-|>]|$)/.test(before) && /^[\s\-|:>]*$/.test(before)) return false;   // rules (---), lists, tables stay Markdown
  if (line.text.trimStart().startsWith('|')) return false;
  if (/Code/.test(syntaxTree(state).resolveInner(from, -1).name)) return false;
  if (text === '-' && /[^\s-]\s?-$/.test(before)) {                                // word-- or word -- → —
    view.dispatch({ changes: { from: from - 1, to, insert: '—' }, selection: { anchor: from }, userEvent: 'input.type' }); return true;
  }
  if (text === '.' && /[^.]\.\.$/.test(before)) {
    view.dispatch({ changes: { from: from - 2, to, insert: '…' }, selection: { anchor: from - 1 }, userEvent: 'input.type' }); return true;
  }
  return false;
});
const smartPaste = EditorView.domEventHandlers({
  paste(e, view) {
    const url = (e.clipboardData && e.clipboardData.getData('text/plain') || '').trim(), r = view.state.selection.main;
    if (r.empty || !/^(https?:\/\/|mailto:)\S+$/i.test(url)) return false;
    const text = view.state.sliceDoc(r.from, r.to); if (text.includes('\n')) return false;
    e.preventDefault();
    view.dispatch({ changes: { from: r.from, to: r.to, insert: `[${text}](${url})` }, selection: { anchor: r.from + text.length + url.length + 4 }, userEvent: 'input.paste' });
    return true;
  },
});

/* ---------- links between documents: [[wikilinks]] and /content blocks ---------- */
const WIKI = /\[\[([^\]\n|]+)(?:\|[^\]\n]*)?\]\]/g;
// The document a position points at: a [[link]] around it, or a /Title line.
function linkAt(state, pos) {
  const line = state.doc.lineAt(pos), rel = pos - line.from;
  for (const m of line.text.matchAll(WIKI)) if (rel >= m.index && rel <= m.index + m[0].length) return m[1].trim();
  return blockName(line.text);
}
function linkDecos(view, titles) {
  const known = new Set(titles().map(t => t.toLowerCase())), out = [];
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos);
      for (const m of line.text.matchAll(WIKI)) {
        const a = line.from + m.index, b = a + m[0].length;
        out.push(markDeco.range(a, a + 2), Decoration.mark({ class: 'cm-wikilink' }).range(a + 2, b - 2), markDeco.range(b - 2, b));
      }
      const name = blockName(line.text);
      if (name && known.has(name.toLowerCase())) out.push(Decoration.line({ class: 'cm-block-line' }).range(line.from), markDeco.range(line.from, line.from + 1), Decoration.mark({ class: 'cm-block' }).range(line.from + 1, line.to));
      pos = line.to + 1;
    }
  }
  return Decoration.set(out, true);
}
const linkLook = titles => ViewPlugin.fromClass(class {
  constructor(v) { this.decorations = linkDecos(v, titles); }
  update(u) { if (u.docChanged || u.viewportChanged || u.focusChanged) this.decorations = linkDecos(u.view, titles); }
}, { decorations: v => v.decorations });
// Autocomplete: after [[ (any titles), and after / at the start of a line (once a letter is typed).
const linkSource = titles => ctx => {
  const line = ctx.state.doc.lineAt(ctx.pos), before = line.text.slice(0, ctx.pos - line.from);
  let m = /\[\[([^\]\n|]*)$/.exec(before);
  if (m) {
    const closes = line.text.slice(ctx.pos - line.from).startsWith(']]');
    return { from: ctx.pos - m[1].length, options: titles().map(t => ({ label: t, apply: closes ? t : t + ']]' })), validFor: /^[^\]\n|]*$/ };
  }
  m = /^\/([^\n]+)$/.exec(before);
  if (m) return { from: line.from + 1, options: titles().map(t => ({ label: t })), validFor: /^[^\n]*$/ };
  return null;
};

/* ---------- line formats for the touch bar: heading cycles #→##→###→none; list and quote toggle ---------- */
function linePrefix(view, kind) {
  const { state } = view, lines = new Set();
  for (const r of state.selection.ranges) for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) lines.add(n);
  const changes = [];
  for (const n of lines) {
    const line = state.doc.line(n), m = /^(#{1,6} |[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )?/.exec(line.text)[0];
    let next, h;
    if (kind === 'heading') next = m.startsWith('#') ? (m.length < 4 ? '#'.repeat(m.length) + ' ' : '') : '# ';
    else if ((h = /^h([1-6])$/.exec(kind))) next = m === '#'.repeat(+h[1]) + ' ' ? '' : '#'.repeat(+h[1]) + ' ';
    else if (kind === 'list') next = /^[-*+] $/.test(m) ? '' : '- ';
    else if (kind === 'olist') next = /^\d+[.)] $/.test(m) ? '' : '1. ';
    else if (kind === 'task') next = /\[[ xX]\] $/.test(m) ? '' : '- [ ] ';
    else if (kind === 'quote') next = m === '> ' ? '' : '> ';
    else next = '';
    changes.push({ from: line.from, to: line.from + m.length, insert: next });
  }
  const set = state.changes(changes);
  view.dispatch({ changes: set, selection: state.selection.map(set, 1), userEvent: 'input' });
  return true;
}
// Insert a block on its own lines at the cursor (table, {{TOC}}).
function insertBlock(view, block, cursorAt) {
  const { state } = view, r = state.selection.main, line = state.doc.lineAt(r.head);
  const before = line.text.trim() ? '\n\n' : '', at = line.text.trim() ? line.to : line.from;
  const after = at < state.doc.length ? '\n\n' : '\n';
  view.dispatch({ changes: { from: at, insert: before + block + after }, selection: { anchor: at + before.length + cursorAt }, userEvent: 'input', scrollIntoView: true });
  return true;
}
// Footnote: [^n] at the cursor, its note at the end of the text, and the cursor there to write it.
function footnote(view) {
  const { state } = view, text = state.doc.toString();
  let n = 1; while (text.includes(`[^${n}]`)) n++;
  const at = state.selection.main.to, ref = `[^${n}]`, def = `${text.endsWith('\n') ? '' : '\n'}\n[^${n}]: `;
  view.dispatch({ changes: [{ from: at, insert: ref }, { from: state.doc.length, insert: def }], selection: { anchor: state.doc.length + ref.length + def.length }, userEvent: 'input', scrollIntoView: true });
  return true;
}
const FORMATS = {
  bold: v => wrap(v, '**', '**'), italic: v => wrap(v, '_', '_'), strike: v => wrap(v, '~~', '~~'), link: v => wrap(v, '[', ']()', 2),
  wikilink: v => wrap(v, '[[', ']]'), footnote,
  table: v => insertBlock(v, '| Column | Column |\n| --- | --- |\n| Text | Text |', 2),
  toc: v => insertBlock(v, '{{TOC}}', 7),
  heading: v => linePrefix(v, 'heading'), list: v => linePrefix(v, 'list'), olist: v => linePrefix(v, 'olist'), task: v => linePrefix(v, 'task'),
  quote: v => linePrefix(v, 'quote'), body: v => linePrefix(v, 'body'),
  h1: v => linePrefix(v, 'h1'), h2: v => linePrefix(v, 'h2'), h3: v => linePrefix(v, 'h3'), h4: v => linePrefix(v, 'h4'), h5: v => linePrefix(v, 'h5'), h6: v => linePrefix(v, 'h6'),
};
// The kind of line the cursor is on, for the format bar.
export function blockKind(text) {
  let m;
  if ((m = /^(#{1,6}) /.exec(text))) return 'h' + m[1].length;
  if (/^[-*+] \[[ xX]\] /.test(text)) return 'task';
  if (/^[-*+] /.test(text)) return 'list';
  if (/^\d+[.)] /.test(text)) return 'olist';
  if (/^> /.test(text)) return 'quote';
  return 'body';
}

export function createEditor({ parent, text, cursor, focusUnit = 'sentence', opts = {}, titles = () => [], onOpenLink = () => {}, onChange, onModeChange, onFocusUnitChange, onCursor }) {
  let view;
  const setUnit = u => { if (view.state.field(unitField) === u) return; view.dispatch({ effects: setUnitFx.of(u) }); onFocusUnitChange && onFocusUnitChange(u); };
  const setMode = mode => {
    if (!view || view.state.field(modeField) === mode) return;
    view.dispatch({ effects: setModeFx.of(mode) });
    if (mode === 'write') view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'center' }) });
    onModeChange && onModeChange(mode);
  };
  const keys = keymap.of([
    { key: 'Mod-e', run: () => { setMode(view.state.field(modeField) === 'write' ? 'edit' : 'write'); return true; } },
    { key: 'Mod-d', run: v => { setUnit(v.state.field(unitField) === 'sentence' ? 'paragraph' : 'sentence'); return true; } },   // from off: sentence
    { key: 'Mod-Enter', run: v => { const name = linkAt(v.state, v.state.selection.main.head); if (!name) return false; onOpenLink(name); return true; } },
    { key: 'Mod-b', run: v => wrap(v, '**', '**') },
    { key: 'Mod-i', run: v => wrap(v, '_', '_') },
    { key: 'Mod-k', run: v => wrap(v, '[', ']()', 2) },
    indentWithTab, ...closeBracketsKeymap,
    ...searchKeymap, ...historyKeymap, ...defaultKeymap,
  ]);
  view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        modeField, unitField.init(() => ['paragraph', 'typewriter', 'off'].includes(focusUnit) ? focusUnit : 'sentence'), optsField.init(() => ({ analyze: false, ...opts })), keys, history(), drawSelection(), search({ top: true }),
        markdown({ base: markdownLanguage }), EditorView.lineWrapping,
        placeholder('Start writing…'),
        closeBrackets(), EditorState.languageData.of(() => [{ closeBrackets: { brackets: ['(', '[', '{', '"', '`'] } }]),
        smartTyping, smartPaste,
        markdownLook, hanging, linkLook(titles), focusMode, analysis, typewriter, centreAfterClick,
        autocompletion({ override: [linkSource(titles)], icons: false, activateOnTyping: true }),
        EditorView.domEventHandlers({ mousedown(e, v) {      // ⌘-click a link to open it
          if (!(e.metaKey || e.ctrlKey)) return false;
          const pos = v.posAtCoords({ x: e.clientX, y: e.clientY }), name = pos != null && linkAt(v.state, pos);
          if (!name) return false;
          e.preventDefault(); onOpenLink(name); return true;
        } }),
        EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', autocapitalize: 'sentences' }),
        EditorView.updateListener.of(u => { if (u.docChanged && !u.transactions.every(t => t.annotation(Transaction.remote))) onChange(u.state.doc.toString()); }),
        EditorView.updateListener.of(u => { if (onCursor && (u.docChanged || u.selectionSet)) onCursor(blockKind(u.state.doc.lineAt(u.state.selection.main.head).text)); }),
      ],
    }),
  });
  if (cursor) {
    const len = view.state.doc.length, clamp = n => Math.max(0, Math.min(len, n | 0));
    view.dispatch({ selection: EditorSelection.range(clamp(cursor.anchor), clamp(cursor.head)) });
  }
  // Text saved by another window: change only the part that differs, so the cursor stays put.
  const replaceText = next => {
    const cur = view.state.doc.toString();
    if (cur === next) return;
    let a = 0; while (a < cur.length && a < next.length && cur[a] === next[a]) a++;
    let b = 0; while (b < cur.length - a && b < next.length - a && cur[cur.length - 1 - b] === next[next.length - 1 - b]) b++;
    view.dispatch({ changes: { from: a, to: cur.length - b, insert: next.slice(a, next.length - b) }, annotations: Transaction.remote.of(true) });
  };
  return {
    view,
    setMode,
    replaceText,
    get selection() { const r = view.state.selection.main; return { anchor: r.anchor, head: r.head }; },
    get mode() { return view.state.field(modeField); },
    get focusUnit() { return view.state.field(unitField); },
    setFocusUnit: u => { setUnit(u); view.focus(); },
    get opts() { return view.state.field(optsField); },
    setOpts: o => { view.dispatch({ effects: setOptsFx.of(o) }); },
    get blockKind() { return blockKind(view.state.doc.lineAt(view.state.selection.main.head).text); },
    find: () => { openSearchPanel(view); },
    jump: pos => { const p = Math.max(0, Math.min(view.state.doc.length, pos)); view.dispatch({ selection: { anchor: p }, effects: EditorView.scrollIntoView(p, { y: 'center' }) }); view.focus(); },
    format: kind => { FORMATS[kind] && FORMATS[kind](view); view.focus(); },
    get selectedText() { const r = view.state.selection.main; return view.state.sliceDoc(r.from, r.to); },
    insert: text => { view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input.paste' }); view.focus(); },
    getText: () => view.state.doc.toString(),
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}
