# Verify

What has and has not been seen working, kept out of `docs/STATE.md` so the
always-read file stays small. Grep it; do not read it whole.

One line per claim: `- STATUS · area · what · evidence · ref`.

## Unseen
- UNSEEN · narration · device voices on Learning Go (PDF), live site on kodread-v17, theme-redraw `rebind` · pushed, not reloaded or tried · 2026-12-06a
- UNSEEN · narration · device voices on a real phone · desktop Edge only · D13
- UNSEEN · narration · "▶ Read" from a selection with device voices · not run · D13
- UNSEEN · highlight · cloud-session commits a7e2f8f, 779e1df, bf22586 (dark-theme double word, bolder word) · diffs read only · 2026-12-06a
- UNSEEN · share · X card preview of kodread.buildfahad.dev after deploy · needs X's card fetch · 2026-12-03
- UNSEEN · pwa · "updated · tap to reload" toast in a long-lived tab · needs a real version change · 2026-12-01d
- UNSEEN · flow · Pages-mode whole-line turns on a real phone / with narration following · emulation only · 2026-12-01d
- UNSEEN · mobile · swipe/pinch/Pages mode on a real phone (iOS gesturestart, Android Chrome) · emulation only · 2026-12-01c
- UNSEEN · footnotes · PDF detection beyond Learning Go; EPUBs with real epub:type notes · one PDF + synthetic HTML · 2026-12-01c
- UNSEEN · go · GopherJS → Compiler Explorer fallback on a book generics example via the Run button · fallback path not run end to end · D11
- UNSEEN · epub · real publisher EPUBs (O'Reilly, Manning, Pragmatic) · only a synthetic EPUB tested · D3
- UNSEEN · pdf · books other than Learning Go · one PDF tried · D3
- UNSEEN · relay · tools/kodread-relay.js (Go + IA EPUB/PDF fetch) · never deployed · D7
- UNSEEN · darkmode · recolour speed at devicePixelRatio 2 · tests at DPR 1 · D3

## Failed
- FAILED · narration · Kokoro fp32 WebGPU gave a bad clip (23x spike, flat buzz) for the same book text every time; cause unknown; engine removed · measured on Learning Go, live site · D13

## Verified
- VERIFIED · narration · device voices: Ava default, speaks, word highlight follows, ends with "Finished." · Edge, test PDF, real click on Listen, local build · 2026-12-06a
- VERIFIED · home · GitHub link: header button (desktop) + footer line (desktop and phone) · Playwright 1280×800 + Pixel 7 · 2026-12-03
- VERIFIED · share · og/twitter summary_large_image tags + og.png (real screenshot, sample Markdown Go book prints `sum of squares: 29`) · Playwright 1200×630 · 2026-12-03
- VERIFIED · go · "added the imports" note only when a package is really added (not when `import "fmt"` is regrouped) · Playwright, both cases · 2026-12-03
- VERIFIED · epub · Dracula (Standard Ebooks) narrowest paragraph 208 → 315 px on Pixel 7, nothing overflows · Playwright · 2026-12-01d
- VERIFIED · flow · Pages mode: 25 forward + 1 back turns, no line cut at top or mask edge · Playwright Pixel 7 · 2026-12-01d
- VERIFIED · go · Run button on Learning Go p.119–120 uses GopherJS on the live site, 1.6 s, no Compiler Explorer requests · Playwright · D11
- VERIFIED · terminal · run shows only command, output, prompt; Listen hidden on home · Playwright · 2026-12-01d
- VERIFIED · mobile · phone PDF margins trimmed (Learning Go, 4 px page gap), pinch → 213 %, Pages mode one page/screen, swipe + edge tap turn · Playwright iPhone 13 / Pixel 7 · 2026-12-01c
- VERIFIED · layout · desktop Scroll unchanged; Pages turns on wheel and ArrowDown · Playwright 1366×800 · 2026-12-01c
- VERIFIED · footnotes · HTML sup/noteref bubbles without jumping; Learning Go p.174 marker → note bubble; narration skips marker + note · Playwright · 2026-12-01c
- VERIFIED · go · GopherJS 1.9 s first / 0.16 s after; gc-worded unused error; panic + deadlock exit 2 · Playwright · D11
- VERIFIED · eink · e-ink theme incl. greyscale PDF recolour; settings scrolls in a 500 px window · Playwright desktop · 2026-12-01c
- VERIFIED · deploy · live site serves sw kodread-v7 (6a30f1c) · curl · 2026-12-01c
- VERIFIED · narration · Kokoro fp32 WebGPU reads P&P ch. I, word highlight advances, rail + wash visible; 10.6 s audio in 2.5 s; Piper 8.2 s in 1.6 s · user's Chrome (NVIDIA Pascal) · D9
- VERIFIED · ui · phone layout: tabs, TOC drawer, settings sheet, back-button closes drawers then book, </> drawer, Go run 2.3 s · Playwright iPhone 13 emulation · 2026-12-01b
- VERIFIED · offline · SW active; offline reload lists books and opens one; node runs offline, Python shows the offline message · Playwright · D8
- VERIFIED · discover · SE popular/search/add (EPUB), IA search/add (text copy), back returns to Discover · Playwright · D7
- VERIFIED · code-mode · novel + Marc Lou PDF code-off; Go EPUB/Learning Go code-on; Off hides chips · Playwright · D6
- VERIFIED · sharpness · PDF canvas px ratio 1.00/1.50/2.00 for Normal/Sharp/Extra · Playwright · 2026-12-01b
- VERIFIED · deploy · kodread.buildfahad.dev serves sw kodread-v5, HTTPS enforced · curl + gh api · D10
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
