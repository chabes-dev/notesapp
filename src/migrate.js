// Old notes (TipTap JSON) → Markdown. Used once, when the writer first opens
// on a browser that still has the notes app's database.

const NBSP = '\u00A0';

function inline(nodes = []) {
  let out = '';
  for (const n of nodes) {
    if (n.type === 'hardBreak') { out += '  \n'; continue; }
    if (n.type !== 'text') continue;
    const raw = n.text || '';
    const marks = (n.marks || []).map(m => m.type);
    const link = (n.marks || []).find(m => m.type === 'link');
    // Markdown needs the markers against the word: "**trust** " renders, "**trust **" doesn't.
    const [, lead, core, trail] = raw.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (!core) { out += raw; continue; }
    let s = core;
    if (marks.includes('code')) s = '`' + s + '`';
    if (marks.includes('italic')) s = '_' + s + '_';
    if (marks.includes('bold')) s = '**' + s + '**';
    if (marks.includes('strike')) s = '~~' + s + '~~';
    if (link) s = `[${s}](${(link.attrs && link.attrs.href) || ''})`;
    out += lead + s + trail;
  }
  return out;
}

// A list item's first paragraph sits on the marker line; anything after it
// (more paragraphs, nested lists) is indented under it.
function listItem(item, marker, depth) {
  const pad = '  '.repeat(depth + ((item.attrs && item.attrs.indent) || 0));
  const kids = item.content || [];
  const lines = [];
  kids.forEach((k, i) => {
    if (i === 0 && k.type === 'paragraph') lines.push(pad + marker + inline(k.content));
    else if (/List$/.test(k.type)) lines.push(...list(k, depth + 1 + ((item.attrs && item.attrs.indent) || 0)));
    else lines.push(pad + '  ' + block(k, depth + 1));
  });
  if (!lines.length) lines.push(pad + marker.trimEnd());
  return lines;
}

function list(node, depth) {
  const items = node.content || [];
  return items.flatMap((item, i) => {
    let marker = '- ';
    if (node.type === 'orderedList') marker = `${(node.attrs && node.attrs.start || 1) + i}. `;
    if (node.type === 'taskList') marker = `- [${item.attrs && item.attrs.checked ? 'x' : ' '}] `;
    return listItem(item, marker, depth);
  });
}

function block(n, depth = 0) {
  switch (n.type) {
    case 'heading': return '#'.repeat((n.attrs && n.attrs.level) || 1) + ' ' + inline(n.content);
    case 'paragraph': {
      const text = inline(n.content);
      const indent = (n.attrs && n.attrs.indent) || 0;
      return text ? NBSP.repeat(indent * 2) + text : '';
    }
    case 'bulletList': case 'orderedList': case 'taskList': return list(n, depth).join('\n');
    case 'blockquote': return blocks(n.content).split('\n').map(l => (l ? '> ' + l : '>')).join('\n');
    case 'codeBlock': return '```\n' + (n.content || []).map(t => t.text || '').join('') + '\n```';
    case 'horizontalRule': return '---';
    default: return inline(n.content);
  }
}

function blocks(nodes = []) {
  return nodes.map(n => block(n)).filter(s => s !== '').join('\n\n');
}

const fromText = text => String(text || '').split('\n').map(s => s.trim()).filter(Boolean).join('\n\n');

// A note whose structure is damaged falls back to its plain text, so nothing is lost.
export function tiptapToMarkdown(doc, fallbackText = '') {
  let body;
  try { body = doc && Array.isArray(doc.content) ? blocks(doc.content) : fromText(fallbackText); }
  catch { body = fromText(fallbackText); }
  return body ? body + '\n' : '';
}
