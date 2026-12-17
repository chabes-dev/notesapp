// Right-click menu: a small list of actions, each with its key, so the menu teaches the shortcuts.
// items: [{ label, key, run, disabled, on }] with null as a separator. Keyboard: ↑ ↓ Return Esc.
let box = null, items = [], sel = -1, restore = null, at = null;

export const menuOpen = () => !!(box && !box.hidden);
export const menuAt = () => at;

export function showMenu(x, y, list, { onClose } = {}) {
  if (!box) build();
  items = list; sel = -1; restore = onClose || null; at = { x, y, t: Date.now() };
  box.innerHTML = list.map((it, i) => it ? `<button data-i="${i}" class="${it.on ? 'on' : ''}"${it.disabled ? ' disabled' : ''}><span>${esc(it.label)}</span>${it.key ? `<kbd>${esc(it.key)}</kbd>` : ''}</button>` : '<hr>').join('');
  box.hidden = false;
  const w = box.offsetWidth, h = box.offsetHeight;
  // Just off the pointer, so a second right-click lands on the text again (Chrome's menu, with spelling).
  box.style.left = Math.max(8, x + 2 + w > innerWidth - 8 ? x - w - 2 : x + 2) + 'px';
  box.style.top = Math.max(8, y + 2 + h > innerHeight - 8 ? y - h - 2 : y + 2) + 'px';
  box.focus({ preventScroll: true });
}

export function closeMenu(refocus = true) {
  if (!menuOpen()) return;
  box.hidden = true; at = null;
  const r = restore; restore = null;
  if (refocus && r) r();
}

function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function buttons() { return [...box.querySelectorAll('button:not(:disabled)')]; }
function mark(i) { const b = buttons(); sel = (i + b.length) % b.length; b.forEach((x, j) => x.classList.toggle('sel', j === sel)); }
function pick(btn) {
  const it = items[+btn.dataset.i]; if (!it || it.disabled) return;
  box.hidden = true; at = null; restore = null;      // the action decides where focus goes
  it.run();
}

function build() {
  box = document.createElement('div');
  box.id = 'ctxmenu'; box.tabIndex = -1; box.hidden = true; box.setAttribute('role', 'menu');
  document.body.appendChild(box);
  box.addEventListener('pointerdown', e => e.preventDefault());
  box.addEventListener('contextmenu', e => e.preventDefault());           // keep the text's selection
  box.addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.disabled) pick(b); });
  box.addEventListener('pointermove', e => { const b = e.target.closest('button:not(:disabled)'); if (b) mark(buttons().indexOf(b)); });
  box.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'ArrowDown') { e.preventDefault(); mark(sel + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mark(sel < 0 ? -1 : sel - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const b = buttons()[sel]; if (b) pick(b); }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(); }
  });
  document.addEventListener('pointerdown', e => { if (menuOpen() && !box.contains(e.target) && e.button !== 2) closeMenu(); }, true);
  window.addEventListener('blur', () => closeMenu(false));
  window.addEventListener('resize', () => closeMenu(false));
  document.addEventListener('scroll', () => { if (at && Date.now() - at.t > 400) closeMenu(false); }, true);   // not the typewriter's own scroll
}
