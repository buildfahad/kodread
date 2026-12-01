---
id: 2026-12-01b
kind: session
date: 2026-12-01
title: "Kodread: terminal polish, any book, library + Discover, offline, phone UI, sharpness, custom domain, narration"
status: active
tags: [reader, terminal, library, discover, offline, mobile, narration, deploy]
files: [index.html, reader.js, reader.css, sw.js, lib/discover.js, lib/covers.js, lib/flowdoc.js, lib/narrator.js, lib/narrator-worker.js, lib/runners.js, sandbox.js, tools/kodread-relay.js, CNAME, README.md, icons/kodread.svg]
decisions: [D5, D6, D7, D8, D9, D10]
summary: "inline terminal, code tools per book, library/Discover, offline, phone UI, sharpness, domain, narration"
---

## 2026-12-01 (b) — From coding-book reader to a general reader

Prompted by the user, in order:
- terminal output under the editor, VS Code style, then "like a normal
  terminal";
- a better logo and the tagline "Read books. Run code.";
- the terminal button was useless on the home screen;
- read non-coding books;
- a library and books from archives;
- offline use, and a phone UI with app-like navigation;
- a right-side code drawer on phones;
- a text sharpness setting;
- launch at kodread.buildfahad.dev;
- narration with real voices, a highlight that isn't generic, and reading
  with the screen off.

**What changed:**
- **Panel:**
  - Editor on top, terminal below (`.p-split`, `reader:edH`).
  - The prompt runs inline after the output (`#p-console`, `busy()`).
  - Logo redrawn (D5).
- **Home screen:** the ⌨, 🔖 and ⚙ buttons are hidden there.
- **Code tools per book** (D6).
- **Library:**
  - `renderLibrary`, `bookCard`, `coverEl` with generated covers.
  - Covers from `lib/covers.js`: PDF page 1, or the EPUB cover that
    `openEpub` now returns.
  - Filters and sort.
- **Discover:** `lib/discover.js`, `discoverSearch`, `discoverCard` (D7).
- **Offline:** `sw.js`, and the sandbox moved to srcdoc (D8).
- **Phone layout** (≤760px media query):
  - Bottom tab bar.
  - Drawers: contents on the left, the code panel on the right with the
    `#code-handle`, settings as a bottom sheet.
  - `layerOpened`/`layerClosed`/`popstate` make the back button close
    drawers, then the book.
  - Edge swipes; `chrome-hidden` immersive reading.
- **Text sharpness:**
  - `sharpness` 0/1/2 → PDF render scale of 1/1.5/2× the device pixel ratio
    (capped at 16 MP).
  - Bolder, darker reflowed text.
- **Fixes:**
  - The flow-scroll callbacks are guarded against a closed book.
  - "Load more" false positive (`per-page=24` matched `page=2`).
  - The duplicate Open button on the home screen.
- **Domain:** `CNAME`, HTTPS enforced (D10).
- **Narration:**
  - `lib/narrator.js`: `Narrator`, `flowBlocks` and `pdfBlocks` in reader.js
    (they skip `pre` and the `.cblock` areas), player bar `#narr`,
    "▶ Read" on selected text.
  - `lib/narrator-worker.js` runs the two engines (D9).

**Verified:**
- **Playwright, desktop:**
  - The library shows covers.
  - Discover:
    - SE popular list and SE search;
    - adding *Pride and Prejudice* opens it with code-off;
    - IA search;
    - adding an IA text copy;
    - back returns to Discover.
  - The novel and the Marc Lou PDF are code-off; Learning Go shows 9 chips.
  - Sharpness canvas ratios 1.00/1.50/2.00.
- **Playwright, iPhone 13 emulation:**
  - Tabs, the TOC drawer, back closing the TOC, scrim closing settings,
    back to the library.
  - The `</>` handle opens the drawer and back closes it.
  - A Go run prints 10/20/30 in 2.3 s.
  - The service worker is active; after an offline reload, 2 books are listed
    and one opens.
  - Offline, `node a.js` → 1024, and Python shows the offline message.
- **The user's Chrome:**
  - Kokoro fp32 on WebGPU reads *Pride and Prejudice* chapter I.
  - The word highlight advances ("a", "acknowledged", … "wife", then the next
    sentence).
  - Rail and wash seen in a screenshot.
  - Timings in D9.
- **Live:** `kodread.buildfahad.dev` serves `sw.js` kodread-v5 and
  `lib/narrator.js` 200.

**Not verified:**
- Narration on a real phone: Piper speed there, screen-off playback, and the
  lock-screen controls.
- Narration through device voices (speechSynthesis).
- Narration in a PDF (`pdfBlocks`), and the "▶ Read" selection start.
- Discover downloads through the relay, which has never been deployed.
- Offline narration after the first download.
