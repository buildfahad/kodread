---
id: 2026-12-01d
kind: session
date: 2026-12-01
title: "Fixes: nested quotes (Dracula), whole-line page turns, fresher updates, Listen on home, quieter terminal"
status: active
tags: [epub, layout, mobile, offline, pwa, terminal, ui, deploy]
files: [lib/flowview.js, reader.js, reader.css, sw.js, index.html, lib/runners.js]
decisions: []
summary: "Dracula quotes no longer squeeze text; flow Pages mode turns by whole lines; SW revalidates + reload prompt; terminal shows only output"
---

## 2026-12-01 (d) — Fixes after the user tried the live site

**Prompted by the user:**
- "instant go isn't there";
- Dracula from Discover "crammed into the right edge, cutting off";
- books without real pages "behave weird";
- what's the headphone icon doing in the navbar;
- "unnecessary clutter in terminal?".

**What changed**
- **Dracula:**
  - The cause was Standard Ebooks putting every diary entry and letter in `<blockquote>`, nested up to 4 deep. Each level added 1em of padding plus a bar, leaving paragraphs 208 px wide on a 412 px phone.
  - `FlowView` (`lib/flowview.js`) now tags long blockquotes (more than 2 `<p>` or more than 900 characters) as `.bq-long`, which renders as body text.
  - Nested blockquotes indent only 0.7em.
  - `.flow-col` breaks long words, and images and tables can't overflow.
- **Pages mode for reflowable books** (`reader.js`):
  - `flowTurn()` turns by whole lines. `lineAt(y)` finds the text line crossing a given height by scanning the client rects of the block's text nodes.
  - Going forward, the partly visible bottom line becomes the next page's top; if the edge falls in a paragraph gap, the turn moves exactly to the edge.
  - `#flow-mask` (`updateFlowMask`, kept up to date by scroll, a ResizeObserver and the bar transition) hides that partial line.
  - Bars no longer auto-hide on scroll in Pages mode; that was shifting text mid-turn.
- **Stale updates:**
  - The live site already ran GopherJS (1.6 s through the Run button in a fresh browser); the user's tab ran an old copy.
  - `sw.js` `appFile` now fetches with `cache: "no-cache"`. GitHub Pages' `max-age=600` had let it get stale files.
  - The `sandbox.js` fetch also uses `no-cache`.
  - An open tab shows a "Kodread was updated · tap to reload" toast on `controllerchange`.
  - Service worker `kodread-v10`.
- **Listen button:** `#btn-listen` is hidden when no book is open.
- **Terminal:**
  - `termIntro()` no longer prints a banner; the prompt has a placeholder that clears after the first command.
  - Success prints nothing extra (the `[done in …]` line is gone); failure prints `exit status N`.
  - `gopherRun` no longer forwards the compiler-loading notice. The Compiler Explorer notice stays.
- **Deploy:** pushed `26f2f31`, `9fa7d40`, `4fa446a`.

**Verified** (Playwright with `python3 -m http.server`; live site via curl and Playwright):
- Dracula on a Pixel 7: the narrowest paragraph is 315 px; nothing overflows.
- Pages mode: 25 forward turns and 1 back with no text line cut at the top or the masked bottom (checked twice).
- PDF Pages mode, footnotes and the GopherJS regression tests still pass.
- Run button on Learning Go p.119–120: GopherJS, 1.6–1.9 s, both locally and live; no Compiler Explorer requests.
- Listen is hidden on home and shown in a book.
- The terminal shows only the command, the output and the prompt.

**Not verified:**
- the update toast appearing in a real long-lived tab (it needs a live version change);
- flow Pages mode on a real phone, and with the code panel or narration running;
- the `.bq-long` heuristic on books that use blockquotes for real short quotes next to long ones.
