# Writer — guide for Claude

Marcelo's personal writing app, inspired by iA Writer for Mac. It replaced his notes app in place (same repo, Worker, URL and installed app). Single-page app, no backend. Spec: `docs/superpowers/specs/2026-12-17-writer-design.md`.

## Principles (rules, not suggestions)
1. **Follow iA Writer.** Marcelo dropped the old "no preferences" and "Write and Edit are separate" rules (Dec 2026). View switches live only in the ≡ menu and the counter, remembered on the device; no settings screen, themes or font controls.
2. **Chrome until you type.** Top bar, bottom bar and sidebar show when you're not writing; the first key fades them (focus mode).
3. **No mouse needed.** Every action has a key; the mouse paths (bars, right-click) show those keys.
4. **Markdown is the structure**, visible but faded. Bars and menus only type Markdown.
5. **Moments:** Write (focus, typewriter, any colours ticked in the ≡ menu) → Edit (⌘E: everything at once — all colours and style strikes unless some are ticked, no focus) → Read (⌘R: blog layout).

## How it ships
- Push to `main` → Cloudflare Workers Builds runs `npm run build`, then `npx wrangler deploy` (Worker `notesapp`, static assets from `dist/`).
- The installed app updates itself (service worker + reload only after 4 s without typing). macOS reserves ⌘M, ⌘H, ⌘Q, ⌘` — never use them. Never ask Marcelo to download or upload files.
- Keep `./sw.js`, its `./` scope and the manifest's `start_url`/`scope` — the installed app depends on them.

## Layout
- `src/app.js` — boot, moments (library / write / edit / read), saving, app-level keys (capture phase), export, ⌘/ sheet, auto-update.
- `src/editor.js` — CodeMirror 6: faded Markdown, Focus (current sentence), typewriter scroll, Edit decorations (visible range ± 2000 chars, debounced), ⌘B/⌘I/⌘K wraps, ⌘E.
- `src/library.js` — sidebar (≥900px; two columns — folders | documents — at ≥1100px) or full-screen drill-in list: folders (one level; stored in meta `folderList` `[{name, archived, created}]` so empty and archived folders persist), Archive section, documents with snippets, the open document's outline; drag a document onto a folder to move it; filter searches all folders; `trash:` view.
- Chrome (top bar `#topbar`, sidebar, counts): shown while you're not writing; typing in the text adds `body.typing`: top bar and counts fade and the sidebar closes (focus mode, text full width); a mouse nudge or a tap brings back the bar and counts, ⌘0 or the bar button the sidebar. Top bar: sidebar, back/forward (capsule), title, focus icon + ⌄ menu (capsule), 🔍 Find, ▶ preview (hover devices only). Documents reopen where the cursor was (localStorage `cursors`), else at the end. Hanging Markdown marks (`#`, `- `, `> `) sit in the margin on screens ≥700px. The typewriter never scrolls while the mouse button is down (it fed back into CodeMirror's mouse selection and bounced); a plain click centres the line once on release.
- Bottom bar `#fbar` (mouse screens; touch keeps `#fmt` + `#status`): Body · Heading N ⌃ · List ⌃ (bullet/numbered/task) · Blockquote | Bold · Italic · Strikethrough | Link · Wikilink · Footnote · Table · TOC, the cursor line's kind marked in cyan; right: one count, its menu lists characters, without spaces, words, sentences, reading time, tasks (choice in localStorage `view.stat`).
- ≡ menu (top right; the icon beside it turns focus on/off): Focus mode (Sentence/Paragraph, Typewriter), Show syntax (5 parts of speech), Style check (fillers, clichés, redundancies); heads switch a whole group; switches keep the menu open. Focus choices are exclusive, as in iA: Sentence / Paragraph (fade + centre) / Typewriter (centre, nothing fades); the head or the icon turns focus off. Stored in localStorage `view` `{syn, sty, stat, lastFocus}` and `focusUnit` (`sentence|paragraph|typewriter|off`). Body classes `syn-*`/`sty-*` drive the colours.
- iA touches (editor.js): brackets and quotes close themselves — ( [ { " and the backtick — type over the closer, wrap a selection, Backspace removes the pair (no `'`, for apostrophes); `--` → — and `...` → … as you type (never at line start, in tables or code); a URL pasted on selected text becomes `[text](url)`. Code blocks sit on a grey panel (indented ones start at the indent); heading `#` marks are as dark as the heading; no `antialiased` font smoothing (iA's text is heavier). Read shows smart quotes and dashes (read.js `smarten`), the text stays as typed.
- ⌘J command palette (`#palette` in app.js, like iA 8): every action, view switch, format and counter choice by name, with its key and a ✓ when on; typing also lists documents (↗, opens them). Words match anywhere, accents ignored; a document whose title starts with the query comes first.
- `src/menu.js` — right-click menu (`showMenu(x, y, items)`), every item shows its key. Library: document (Open, Rename = rewrite the first line keeping `#`, Move, Trash), folder (New document here, Rename, Archive/Bring back, New folder), empty space (New document, New folder). Text (not on touch, not in Read): Cut/Copy/Paste, Markdown formats, Write/Edit, Read, Preview. A second right-click on the same spot gives Chrome's own menu (spelling).
- `src/read.js` — Markdown → blog HTML (marked). Raw HTML is escaped; unsafe link schemes dropped. Headings get ids; `{{TOC}}` on its own line becomes a linked contents list; `[[wikilinks]]` render as links; a line that is just `/Title` embeds that document (≤5 deep, no self-includes; unknown titles stay text). Export keeps the references as typed.
- `src/text.js` — `sentenceAt`, `titleOf`, `stats`. `src/analyze.js` + `words-en.js` / `words-pt.js` — language, parts of speech (English via compromise, Portuguese by rules), style check.
- `src/db.js` — IndexedDB `writer` (stores `docs`, `meta`) and the one-time migration from the notes app. `src/migrate.js` — TipTap JSON → Markdown.
- `src/styles.css` — warm paper, iA Writer Duo (OFL, `src/fonts/`) for writing, Source Serif 4 for Read. Light backgrounds only; no grey that looks dirty.
- `build.mjs` — esbuild bundle, inlines JS/CSS/fonts into `dist/index.html`, stamps the SW version.

## Keys (keep the ⌘/ sheet in `app.js` in sync)
⌘E Write⇄Edit · ⌘R Read (Esc/⌘R back) · ⌘0 Library (again: close it, back to the text; the sidebar stays open after opening a doc until you type) · ⌥⌘N New folder · in the folder column: Return renames, ⌘⌫ archives/unarchives, ← → switch columns · ⌘N New (same folder) · ⇧⌘M Move to folder (empty = no folder) · ⌘F Find (filter in Library, search in a doc) · ⌃⌘F Full screen · ⇧⌘P Preview beside the text (wide screens, remembered) · ⌘W Close doc (never the app) · ⌘P Print (in Read) · ⌘⌫ Trash (Library only; in a doc it deletes to line start) · ⌘Z Undo trash · ↑ ↓ Return in Library · ⌘B ⌘I ⌘K · `[[Title]]` link and `/Title` content block (autocomplete; missing link title = new doc in the same folder) · ⌘↩ or ⌘-click opens the link/block under the cursor · ⌘[ ⌘] Back/forward · ⌘D Focus sentence⇄paragraph (remembered; from off: on) · ⌘1–⌘5 in Edit: only nouns/verbs/adjectives/adverbs/conjunctions (again = all; also tappable pills) · ⇧⌘E Export all as .md zip · ⌘J Command palette · ⌘/ Keys · Right-click: menus showing these keys.

## Data rules
- Documents: `{ id, text (Markdown), created, updated, lang, folder, deleted, source? }`. Title = first line without `#`.
- **Never write to, upgrade or delete the old `notes-app` database.** It is his backup. Migration only reads it; ids are kept, so it is idempotent; for 14 days it re-imports notes edited in a still-open notes-app window unless the writer copy was edited.
- Never change the `writer` database name or document shape in a breaking way without a migration.
- Blank documents are never stored.

## Working with Marcelo
- Discuss changes before implementing them.
- Test before pushing: `npm test` (unit) and `npm run e2e` (headless Chromium: migration, typing, focus, typewriter, Edit, keys, library, Read, export, offline reopen, iPhone width).
