# State

Rewritten, never appended — this file is the present, not a log. It holds
status, blockers and next steps only. History goes to `docs/sessions/`; what has
or has not been seen working goes in `docs/VERIFY.md`. Keep it under
~2500 tokens; `/cairn:log` maintains it.

**Updated:** 2026-12-01 · **Last session:** 2026-12-01d

## Status
- **Live:** Kodread is at https://kodread.buildfahad.dev (D10).
  - GitHub Pages serves `main`; the service worker is `kodread-v10`.
  - App files are checked with the server on every load, and an open tab offers a reload when a new version arrives.
- **Books:** a general reader for PDF, EPUB, Markdown, HTML and text (D3).
  - Code tools appear only in books that have code (D6).
- **Running code:**
  - Go runs in the browser with GopherJS (about 0.2 s) and falls back to Compiler Explorer for generics, newer packages, stdin, networking and tests (D11).
  - Python/JS/TS/SQL run in the sandbox (D8); other languages on Compiler Explorer (D1).
- **Phones:**
  - PDF pages are trimmed to the text and fill the width.
  - Pinch zooms only the page.
  - Page turning has two modes, Scroll and Pages; Pages is the phone default (swipe, edge taps).
  - In reflowable books, Pages turns by whole lines.
- **Footnotes:** tapping a marker shows a bubble (EPUB/HTML markup and PDF small numbers); narration skips markers and notes.
- **Narration:**
  - Kokoro (computers with WebGPU only), Piper, or device voices (D9, D12).
  - No cloud voices (D12).
- **Themes:** Light, Sepia, Dark, E-ink. There's also a text sharpness setting.
- **Other:** Library, Discover, offline PWA, and a quiet terminal (output only) with real git and `go` (D2, D7, D8).

## Blocked
- **The relay** (`tools/kodread-relay.js`): the user hasn't deployed it.
  - Without it, Discover can't download Internet Archive EPUB/PDF files.
  - Go code GopherJS can't build still takes 10–30 s on Compiler Explorer.

## Next
- **Try on a real phone:**
  - Pages/Scroll, swipe, pinch, the trimmed margins;
  - Piper voices; screen-off narration;
  - e-ink.
- **Kokoro garble:** ask the user whether it happened on the phone or the desktop. If the desktop, investigate (D12 assumes the mobile GPU).
- **Cloud voices** (user's call, D12): Edge "Natural" device voices work now for free. Otherwise Google Cloud TTS through the relay `/tts` (about 1M chars/month free; needs billing and a key). Offered, not chosen.
- **More books:** try real publisher EPUBs and other PDFs (footnote detection, margin trimming).
- **Flow Pages mode:** watch it on real books, with narration and the code panel open.
- **Long-quote heuristic:** check `.bq-long` on books that mix short real quotes with long ones.
- **Optional:** collapse the "To make it runnable…" note above the editor into an ⓘ (offered to the user).
- **Optional:** per-voice download management.
