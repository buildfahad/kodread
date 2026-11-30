# Verify

What has and has not been seen working, kept out of `docs/STATE.md` so the
always-read file stays small. Grep it; do not read it whole.

One line per claim: `- STATUS · area · what · evidence · ref`.

## Unseen
- UNSEEN · epub · real publisher EPUBs (O'Reilly, Manning, Pragmatic) · only a synthetic EPUB tested · D3
- UNSEEN · pdf · books other than Learning Go · one PDF tried · D3
- UNSEEN · go · relay worker (tools/go-relay.js) · never deployed · D1
- UNSEEN · ui · phone-sized layout · desktop viewport only · 2026-12-01a
- UNSEEN · darkmode · recolour speed at devicePixelRatio 2 · tests at DPR 1 · D3

## Failed

## Verified
- VERIFIED · panel · VS Code layout: Run writes ~/examples/<slug>/main.<ext> and runs it in a persistent terminal; typed commands (cd, ls, head, go run) work there; book version shows read-only · Playwright on Learning Go p.120/121 · 2026-12-01a
- VERIFIED · pdf · pages re-fit when the code panel opens/closes (no overflow) · Playwright, viewer 1310→606→1310 px · 2026-12-01a
- VERIFIED · deploy · live GitHub Pages site: EPUB suite (sanitising, split listing 10/20/30, Python, search, highlight + bookmark after reload) and Learning Go p.120 `2 1` + p.121 `>>>` · Playwright against https://buildfahad.github.io/kodread/ · D1
- VERIFIED · go · Learning Go p.120–121 program prints `2 1` via Compiler Explorer · Playwright, 29 s · D1
- VERIFIED · python · `>>>` transcript on p.121 matches the book · Playwright · D3
- VERIFIED · terminal · ch.1 flow mkdir/cd/go mod init/go build/./hello_world + git init/add/commit/log/status · Playwright · D2
- VERIFIED · epub · sanitiser strips script/onclick, image via blob, TOC, internal link · Playwright on synthetic EPUB · D3
- VERIFIED · scan · Go listing split by a paragraph is joined, prints 10/20/30 · Playwright on synthetic EPUB · D3
- VERIFIED · annotations · highlight + note and bookmark survive reload (EPUB); PDF highlight survives zoom · Playwright · D3
- VERIFIED · search · "zebra" → 2 hits, hit highlighted (EPUB) · Playwright · D3
- VERIFIED · markdown · Rust prints 6 (Compiler Explorer), SQL table · Playwright · D1
- VERIFIED · scan · 23/23 language samples; no false joins across text in Learning Go pp.60–260 · Node · D3
- VERIFIED · themes · light/dark EPUB and sepia PDF screenshots · Playwright · D3
