---
id: D7
kind: decision
date: 2026-12-01
title: "Discover = Standard Ebooks (full EPUBs) + Internet Archive (text copies, or EPUB/PDF through the user's relay)"
status: active
supersedes: []
superseded_by: []
tags: [discover, cors, relay]
files: [lib/discover.js, tools/kodread-relay.js, reader.js]
summary: "CORS picks the sources: SE search+EPUB work; IA search+text work, EPUB/PDF need the relay; Gutenberg blocked"
---

### D7 — Where free books come from

**What was decided.**
- **Standard Ebooks:** scrape the search HTML with DOMParser (it's inert) and
  download `…/downloads/<a>_<b>.epub?source=download`.
- **Internet Archive:**
  - Search with advancedsearch, filtered with `-access-restricted-item:true`
    so borrow-only books are excluded.
  - Fetch the plain-text copy: a clean `.txt` if there is one, otherwise
    `_djvu.txt` run through `cleanOcr`.
- **EPUB/PDF from the Internet Archive** go through the optional relay. It is
  now `tools/kodread-relay.js` (renamed from go-relay.js) and has a
  `GET /fetch?url=` route allow-listed to archive.org and gutenberg.org.
- **Covers** from both sites are stored as remote URLs (`coverRemote`). Their
  image servers send no CORS header, so the images can't be copied. The
  service worker caches them for offline use.

**Why.** Checked from a real page:

| Request | Readable from a website? |
|---|---|
| SE search page | yes (`access-control-allow-origin: *`) |
| SE EPUB download | yes |
| IA advancedsearch and metadata | yes |
| IA `_djvu.txt` | yes |
| IA `.epub` / `.pdf` (any server) | no |
| SE / IA cover images, fetched | no |
| gutenberg.org files | no |
| Gutendex | timed out |

**What this rules out.**
- Project Gutenberg as a direct source.
- Open Library, which is mostly lending.
- Copying covers into IndexedDB.
