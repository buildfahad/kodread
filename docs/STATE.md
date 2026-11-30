# State

Rewritten, never appended — this file is the present, not a log. It holds
status, blockers and next steps only. History goes to `docs/sessions/`; what has
or has not been seen working goes in `docs/VERIFY.md`. Keep it under
~2500 tokens; `/cairn:log` maintains it.

**Updated:** 2026-12-01 · **Last session:** 2026-12-01a

## Status
- **Kodread** (renamed from Forge Reader, D4). Static website, works locally (`python3 -m http.server`). Local git repo only, not on GitHub yet.
- Runs: Python/JS/TS/SQL in the browser; Go/C/C++/Rust/Java/… on Compiler Explorer (D1). Go is slow there (10–30 s new code).
- Terminal: simulated bash, real git, go build/run/test (D2).
- Formats: PDF, EPUB, Markdown, HTML, text. Search, bookmarks, highlights + notes, light/sepia/dark (D3).

## Blocked
- **On the user:** publish to GitHub as public `buildfahad/kodread`. Which commit email (their address or the GitHub noreply one)? Enable GitHub Pages?

## Next
- Try real publisher EPUBs and another PDF book; fix detection gaps.
- Optional: deploy tools/go-relay.js and document it with screenshots.
- Mobile layout pass (panel as a bottom sheet).
