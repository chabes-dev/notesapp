# Writer — design

Marcelo's personal writing app, inspired by iA Writer for Mac. It **replaces the notes app in place**: same repository, same Worker (`notesapp`), same URL, same installed app. The notes app is retired.

## Why
The notes app turned into a notes app: lists, folders, panes, floating windows, formatting shortcuts. Marcelo wants a tool where "all your concentration goes into the text instead of the program". He writes to think, mostly strategy and briefs. He wants writing and editing to be two separate moments, and finished drafts to read like iA's blog.

## Principles (from iA, adopted as rules)
1. **No preferences.** No settings screen, no toggles, no themes, no font picker. It is how it is. The only switches: Full Screen and the Write / Edit / Read moment.
2. **One sentence at a time.** While writing, only the current sentence is at full strength. One thought per sentence.
3. **No mouse.** Everything has a key. The mouse works but is never required.
4. **Markdown is the structure.** Headlines, lists, bold, italics and quotes come from typing Markdown. The marks stay visible but faded. No formatting menus or toolbars. Exception (2026-12-17): on touch screens only, a format bar above the keyboard (Body, #, list, quote, B, I, S, link) that types the same Markdown.
5. **Pleasure.** Typography, rhythm and speed matter more than features.

## Goals
- **Library:** one quiet list of documents (title, word count, last edited), newest first. Type to filter. Return opens.
  - Folders (one level) live in a folder column on wide screens (All documents · folders A–Z · + New folder · Archive ▸). ⌥⌘N new folder; Return renames; ⌘⌫ archives (again restores). Empty and archived folders are kept in meta `folderList`. Drag a document onto a folder to move it.
  - The sidebar opens with ⌘0 and stays while writing; ⌘0 from the Library closes it.
- **Chrome goes away when you write:** top bar (sidebar, back/forward, title, menu with Write/Edit/Read, focus unit, Find, New folder, Export, Keys; ▶ preview), sidebar and counts are visible until you type in the text, then fade; moving the mouse brings them back. Top bar not on touch screens.
- **iA's bars (Dec 18):** bottom bar with formats (Body, Heading ⌃, List ⌃, Blockquote, Bold, Italic, Strikethrough, Link, Wikilink, Footnote, Table, TOC) and a counter whose menu lists every figure; top-right ≡ menu with Focus (sentence/paragraph/off, typewriter), Show syntax and Style check switches that also work while writing. Footnotes render in Read. Marcelo dropped the no-preferences and separate-moments rules.
- **Right-click menus:** documents (Open, Rename, Move, Trash), folders (New document here, Rename, Archive, New folder), empty Library space, and the text (Cut/Copy/Paste, Markdown formats, moments). Each item shows its key so the mouse teaches the keyboard. A second right-click gives Chrome's menu (spelling).
- **Hanging marks:** on wide screens `#`, `- `, `> ` sit in the left margin so the text edge stays straight.
- **Write moment:** one centred column of about 64 characters in iA Writer Duo (open-source font). Focus on the current sentence, everything else faded. Typewriter scroll: the line you're typing stays at the vertical centre. Faded Markdown marks. No counters, no underlines, no chrome.
- **Edit moment:** the same text, now analysed. Parts of speech get colours (nouns, verbs, adjectives, adverbs, conjunctions). Style check marks fillers, clichés and redundancies. Word count and reading time show in a thin bottom line. Focus mode is off, the whole text visible.
- **Read moment:** the draft as a blog post. A serif reading face, big title from the first `#` line, date, generous margins, iA-blog-like measure and rhythm. Read-only. Print from here produces the same look.
- **Languages:** English and Portuguese. The app detects the language per document. English gets full part-of-speech colours. Portuguese gets a lighter version (suffix and word-list rules), plus full style check.
- **Old notes come across automatically:** on first launch the writer reads the old notes from the browser and converts each one to a Markdown document. Folders become a `folder` field (not shown in v1). Recently Deleted notes are skipped.
- **Same shipping as today:** offline-first, installs as an app, updates itself when he pauses typing. Push to `main` → Cloudflare deploys.

## Non-goals (v1)
Floating windows (⌘N float, ⌥⌘N rewrite), pinning, nested folders, checklists as interactive boxes, rich-text toolbar, text size control, themes, sync across devices, publishing online, AI features.

## Anti-goals (failure even if it works)
- Losing or garbling any old note.
- Anything that feels like "settings".
- Anything that moves the text under the cursor or nags while writing (counters, red lines, popups).
- Needing the mouse for any action.

## Keys
| Key | Action |
|---|---|
| ⌘E | Switch Write ⇄ Edit |
| ⌘R | Read (Esc or ⌘R returns) |
| ⌘0 | Library (kept from the notes app; he asked for it) |
| ⌘N | New document (opens in Write) |
| ⌘F | Filter library / find in document |
| ⌃⌘F | Full screen |
| ⌘W | Close the document, back to the library. Never closes the app |
| ⌘P | Print (from Read) |
| ⌘⌫ | Move document to trash (with undo toast) |
| ↑ ↓ Return | Move and open in the library |
| ⌘/ | Key cheat sheet |
| ⌘B ⌘I ⌘K | Wrap selection in `**`, `_`, `[]()` (still Markdown, just faster) |
| ⇧⌘P | Preview: Read's layout live beside the text (≥900px wide; remembered on this device) |
| ⌘↩ / ⌘-click | Open the `[[wikilink]]` or `/content block` under the cursor; a missing title becomes a new document in the same folder |
| ⌘[ ⌘] | Back / forward between documents opened by links |
| ⇧⌘M | Move the document to a folder (type a name; new names create it; empty = no folder) |
| ⌘D | Focus unit: sentence ⇄ paragraph (remembered on this device) |
| ⌘1–⌘5 (Edit) | Show only nouns, verbs, adjectives, adverbs or conjunctions; same key again shows all. Also pills in Edit's footer. |

## Data
- New IndexedDB database `writer`, store `docs`: `{ id, text (Markdown), created, updated, lang, folder?, deleted }`. Title = first line, stripped of `#`.
- The old `notes-app` database is **never written to or deleted**. It stays as a backup. Migration reads it once and sets `migrated` in `writer.meta`. Migration is idempotent (keyed by the old note id).
- TipTap JSON → Markdown conversion covers: headings 1–3 (`#`, `##`, `###`), paragraphs, bullet/dashed lists (`-`), numbered (`1.`), checklists (`- [ ]` / `- [x]`), blockquote (`>`), code block (```` ``` ````), divider (`---`), bold, italic, strike (`~~`), code, links, underline (dropped, text kept), the `indent` block attribute (two spaces per level for list items, `>`-free plain indent for paragraphs), hard breaks.
- Export all as a zip of `.md` files (from the library, ⇧⌘E). Same safety net the notes app had.

## Approaches considered
1. **Replace in place (chosen by Marcelo).** Same origin, so old notes migrate automatically and the installed app keeps working. Cost: the notes app is gone the moment this ships.
2. New address, new repo. Clean slate, but notes need manual export/import and two apps live side by side for a while.

**Editor engine (my call):** CodeMirror 6. Markdown is the source of truth, and CodeMirror is built for plain text with decorations (fading, focus, colours) and large documents. TipTap (used now) is rich text and would fight visible Markdown.

## How it ships (my calls)
- Rewrite `src/app.js`, `src/styles.css`, `src/index.html`. Keep `build.mjs`, `src/sw.js`, `wrangler.jsonc`, the manifest's `start_url`/`scope`, and the service-worker filename, so the installed app picks up the update by itself.
- Manifest name changes from "Notes" to "Writer". Chrome may take a few days to update the installed app's name and icon.
- English part-of-speech tagging: `compromise` (runs in the browser, no server).
- Reading face: a free serif from Fontsource (e.g. Source Serif 4). iA's own fonts are used for writing only.
- Tests in headless Chromium before each push: migration from a seeded old database, typing, focus/typewriter, Write/Edit/Read switch, every key above, reload persistence, offline reopen, iPhone width.

## Left to the builder
Exact colours (warm paper, no dirty grey, moderate colour in Edit), fade levels, the style-check word lists, the language detector, the cheat-sheet layout.
