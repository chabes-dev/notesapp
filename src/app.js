import './styles.css';
import { store, migrateOldNotes } from './db.js';

async function boot() {
  await store.open();
  await migrateOldNotes();
  const docs = (await store.all()).filter(d => !d.deleted);
  const main = document.querySelector('main');
  main.textContent = '';
  docs.forEach(d => { const p = document.createElement('p'); p.textContent = d.text.split('\n')[0]; main.append(p); });
  window.__ready = true;
}
boot();
