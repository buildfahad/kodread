# State

Rewritten, never appended — this file is the present, not a log. It holds
status, blockers and next steps only. History goes to `docs/sessions/`; what has
or has not been seen working goes in `docs/VERIFY.md`. Keep it under
~2500 tokens; `/cairn:log` maintains it.

**Updated:** 2026-12-01 · **Last session:** 2026-12-01a

## Status
- **Kodread** (renamed from Forge Reader, D4). Live at https://buildfahad.github.io/kodread/ (GitHub Pages from `main` of the public repo buildfahad/kodread). Commits use the GitHub noreply email.
- Runs: Python/JS/TS/SQL in the browser; Go/C/C++/Rust/Java/… on Compiler Explorer (D1). Go is slow there (10–30 s new code).
- Terminal: simulated bash, real git, go build/run/test (D2).
- Formats: PDF, EPUB, Markdown, HTML, text. Search, bookmarks, highlights + notes, light/sepia/dark (D3).

## Blocked
- Nothing blocked on the user.

## Next
- Go runs are slow (Compiler Explorer: 20–30 s for new code; gccgo can't execute there). The user declined downloading a Go toolchain. Candidate: GopherJS in the browser from jsDelivr (`@live-codes/go2js@0.5.3`, ~5 MB + packages, real goimports). Untested: the permission check blocked running it until the user OKs loading third-party code. Check its Go version (`slices`, `min` need 1.21).
- Try real publisher EPUBs and another PDF book; fix detection gaps.
- Optional: deploy tools/go-relay.js and document it with screenshots.
- Mobile layout pass (panel as a bottom sheet).
