---
id: 2026-12-01c
kind: session
date: 2026-12-01
title: "Phones: full-width pages, pinch, Scroll/Pages modes; footnote bubbles; Go via GopherJS; e-ink theme"
status: active
tags: [mobile, pdf, footnotes, go, narration, themes, settings, deploy]
files: [reader.js, reader.css, index.html, sw.js, sandbox.js, lib/runners.js, lib/narrator.js, lib/footnotes.js, lib/flowdoc.js, lib/darkpage.js]
decisions: [D11, D12]
summary: "trimmed PDF margins on phones, pinch zoom, Scroll vs Pages, footnote bubbles, GopherJS Go, Kokoro off phones, e-ink, live"
---

## 2026-12-01 (c) — Phone reading, footnotes, fast Go, e-ink

**Prompted by the user, testing on a phone:**
- big margins around a small page;
- pinch zoomed the whole app;
- no left/right page turning;
- Kokoro garbled after about two sentences;
- the 326 MB model downloaded on the phone;
- "use the gopher thing" for Go speed.

Later requests:
- footnotes as bubbles, and skipped in narration;
- the settings panel cut off on the PC;
- an e-ink look;
- swipe was mixed into vertical scrolling — "should be separate".

**What changed**
- **Phone PDFs** (`reader.js`):
  - `detectCrop()` renders 6 sample pages at 240 px and takes the union of the inked area (+2–2.5 % padding). It's stored on the book as `crop: { v: 1, box }`.
  - `crop()` applies it on phones only. `applySize()` trims with negative margins plus `clip-path`; the viewer becomes a flex column so the margins don't collapse.
  - `fitScale()` uses the trimmed width; `pageTop()`/`slotTop()` give the visible top.
- **Pinch:** the viewport meta now has `user-scalable=no`, plus `touch-action: pan-x pan-y` and an iOS `gesturestart` block.
  - On the viewer, a two-finger gesture previews with a CSS scale, then calls `zoomTo` (PDF) or `fontStep` (flow).
- **Scroll vs Pages** (⚙ "Page turning", `kodread:layout`; Pages is the default on phones):
  - In Pages, `applySize` centres each page in a screen-high slot (`p.pad`), and `fitScale` fits the whole page.
  - The viewer gets `overflow: hidden` while fitted.
  - Turning: swipe, the outer quarters of a tap, arrows/PageUp/PageDown, or the wheel, all through `turnPage()`.
  - `narrator.onFollow` turns pages instead of scrolling.
  - Scroll mode has no swipe.
- **Footnotes** (`lib/footnotes.js`, new):
  - `flowdoc.sanitize` maps epub:type/role noteref and footnote/endnote to `data-note`.
  - `flowNote()` resolves a link to its note.
  - PDF: `pdfNotes()` finds small-type lines in the lower half of the page that start with a marker. `pdfMarkerAt()` finds a small raised number at the click point.
  - The bubble is `showNote()`.
  - Narration skips markers and note bodies: `FLOW_SKIP_BLOCK`, `flowSkipText`, and `pdfSkipSpans` in `pdfBlocks`.
- **Go:** `runGo` in `sandbox.js` (GopherJS); `gopherRun` with the `GO_SKIP`/`GO_NEWER` fallbacks in `lib/runners.js` (D11).
- **Narration:** `isPhone()` hides Kokoro and makes `hasWebGPU()` false on phones. Cloud TTS was researched and rejected for now (D12).
- **E-ink theme:**
  - CSS variables for the paper and the whole app; no shadows or animations.
  - `THEMES.eink` in `lib/darkpage.js` does greyscale plus a contrast curve (L<80 → ink, >220 → paper).
  - `turnPage` doesn't animate in this theme.
- **Settings:** `max-height: calc(100dvh - 66px)` with scrolling; the relay note is shorter.
- **Service worker:** `kodread-v7`.
- **Deploy:** pushed `a5ee6eb` and `6a30f1c`; live at kodread.buildfahad.dev (curl saw sw `kodread-v7`).

**Verified** (Playwright with `python3 -m http.server`, Chromium):
- iPhone 13 / Pixel 7 emulation:
  - Learning Go p.60/80: text fills the width, 4 px gap between trimmed pages.
  - Swipe 60↔61; pinch → 213 %.
  - Pages mode: one page per screen, swipe and edge tap turn the page.
- Desktop: Scroll unchanged; Pages turns on the wheel and ArrowDown.
- Footnote bubbles:
  - HTML `<sup><a>` and epub:type noteref open bubbles with no jump.
  - Learning Go p.174 "1" shows its note; `pdfSkipSpans` drops the marker and the note.
- GopherJS: output, unused-variable error in gc wording, panic exit 2, deadlock exit 2.
- E-ink renders, including PDF recolouring, on the desktop.
- The settings panel scrolls in a 500 px-tall window.

**Not verified:**
- anything on a real phone (swipe/pinch feel, Piper speed, iOS `gesturestart`);
- that the Kokoro garble was the mobile GPU;
- PDF footnote detection on other books;
- GopherJS fallback on a real generics example from the book through the UI;
- e-ink on a phone.
