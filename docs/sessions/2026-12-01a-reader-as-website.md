---
id: 2026-12-01a
kind: session
date: 2026-12-01
title: "Forge Reader becomes a static website: terminal, more languages, EPUB and friends, reader features"
status: active
tags: [reader, website, terminal, epub, annotations]
files: [index.html, reader.js, reader.css, sandbox.js, lib/runners.js, lib/shell.js, lib/vfs.js, lib/bookcode.js, lib/flowdoc.js, lib/flowview.js, lib/annotate.js, lib/darkpage.js, tools/go-relay.js, README.md]
decisions: [D1, D2, D3]
summary: "split out of the private Boot.dev extension; runs with no server; simulated bash + real git + go; EPUB/MD/HTML/TXT; search, bookmarks, highlights, themes"
---

## 2026-12-01 — Forge Reader becomes a static website

Prompted by the user:
- open-source the reader separately and keep the Boot.dev overlay private;
- make it a website, not an extension;
- add bash with git and `go build` "at least simulated";
- scan code better (split listings, more languages);
- open EPUB and other formats, with normal ebook features.

**What changed:**
- Runners moved off the extension (D1).
- Simulated terminal (D2).
- 17-language weighted guesser, with labels for data formats; YAML requires
  structure.
- Listings joined across text (`continues`/`joinBlocks`), with indentation
  from the text margin.
- EPUB, Markdown, HTML and text views.
- Sidebar tabs, search, bookmarks, highlights with notes, themes, settings
  (D3).

**Verified** (Playwright + `python3 -m http.server`, Chromium 131):
- **Learning Go PDF:**
  - p.120–121 Go program prints `2 1` on Compiler Explorer (29 s).
  - The p.121 `>>>` session matches the book.
  - Chapter 1 terminal flow: `mkdir`/`cd`/`go mod init`/`go build` (file
    created from p.28)/`./hello_world` → "Hello, world!", then `git init`,
    `add`, `commit`, `log`, `status`.
  - A green highlight on p.120 survives zoom.
  - Sepia page screenshot looks right.
- **Synthetic EPUB:**
  - script and `onclick` stripped, no dialogs, image shown.
  - 3-item table of contents; the internal link jumps.
  - The Go listing split by a paragraph is joined and prints 10/20/30.
  - Python 12.57; the console block runs in the terminal.
  - Search for "zebra" finds 2 hits.
  - A highlight with a note and a bookmark survive a reload.
  - Light and dark screenshots look right.
- **Markdown:** Rust prints 6 (Compiler Explorer); SQL prints its table.
- **Node:**
  - shell unit run: files, pipes, git branch and merge;
  - 23/23 language samples;
  - no false joins across text in Learning Go pp.60–260.

**Not verified:**
- Real EPUBs from publishers (only a synthetic one).
- Other PDF books.
- Mobile layout.
- The Go relay worker: written, never deployed.
- Dark/sepia recolour speed at DPR 2.
