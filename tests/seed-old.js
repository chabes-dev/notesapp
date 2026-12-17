// Browser-side helpers for the e2e tests: build the notes app's database exactly as
// the old app did (name 'notes-app', v1, stores 'notes' keyPath id + 'meta'), and read stores.
window.__seedOld = (notes, folders) => new Promise((res, rej) => {
  const r = indexedDB.open('notes-app', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('notes', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
  r.onerror = () => rej(r.error);
  r.onsuccess = () => {
    const db = r.result, tx = db.transaction(['notes', 'meta'], 'readwrite');
    notes.forEach(n => tx.objectStore('notes').put(n));
    if (folders) tx.objectStore('meta').put(folders, 'folders');
    tx.oncomplete = () => { db.close(); res(); };
    tx.onerror = () => rej(tx.error);
  };
});
window.__readStore = (name, store) => new Promise((res, rej) => {
  const r = indexedDB.open(name);
  r.onupgradeneeded = () => { r.transaction.abort(); };
  r.onerror = () => res(null);
  r.onsuccess = () => {
    const db = r.result;
    if (!db.objectStoreNames.contains(store)) { db.close(); return res(null); }
    const g = db.transaction(store).objectStore(store).getAll();
    g.onsuccess = () => { db.close(); res(g.result); };
    g.onerror = () => rej(g.error);
  };
});
window.__putStore = (name, store, val) => new Promise((res, rej) => {
  const r = indexedDB.open(name);
  r.onsuccess = () => { const db = r.result, tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(val); tx.oncomplete = () => { db.close(); res(); }; tx.onerror = () => rej(tx.error); };
  r.onerror = () => rej(r.error);
});
