# State

Rewritten, never appended — this file is the present, not a log. It holds
status, blockers and next steps only. History goes to `docs/sessions/`; what has
or has not been seen working goes in `docs/VERIFY.md`. Keep it under
~2500 tokens; `/cairn:log` maintains it.

**Updated:** 2026-12-01 · **Last session:** 2026-12-01b

## Status
- **Kodread** is live at https://kodread.buildfahad.dev (D10). GitHub Pages
  serves `main` of the public repo buildfahad/kodread; commits use the GitHub
  noreply email.
- **A general reader:** PDF, EPUB, Markdown, HTML and text (D3). Code tools
  appear only in books that have code (D6).
- **Running code:** Python/JS/TS/SQL in the sandbox (srcdoc, D8);
  Go/C/Rust/Java/… on Compiler Explorer (D1). Go is slow: 10–30 s for new
  code.
- **Terminal:** simulated bash, real git, `go` (D2). The editor sits above
  the terminal, with the prompt inline.
- **Library and Discover:** Standard Ebooks and the Internet Archive (D7).
- **Offline:** PWA, service worker `kodread-v5` (D8). JS and the shell work
  offline; the other languages need the internet.
- **Phones:** drawers, the back button and the `</>` code drawer.
- **Narration:** Kokoro on WebGPU, Piper on the CPU, or device voices (D9).
- **Settings:** text sharpness.

## Blocked
- **The relay** (`tools/kodread-relay.js`): the user hasn't deployed it.
  Without it, Go stays slow and Discover can't download Internet Archive
  EPUB/PDF files.

## Next
- Try narration on a real phone: Piper speed, screen-off playback,
  lock-screen controls. Also try it in a PDF.
- **Go speed, the user's open choice:** GopherJS from jsDelivr
  (`@live-codes/go2js@0.5.3`, untested, needs the user's OK to load
  third-party code) vs the relay vs leaving it.
- Try real publisher EPUBs and another PDF book; fix detection gaps.
- Optional: per-voice download management (list and delete cached voices).
