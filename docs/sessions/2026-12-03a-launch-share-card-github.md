---
id: 2026-12-03a
kind: session
date: 2026-12-03
title: "Launch prep: share card for X, README refresh, imports-note fix, GitHub repo setup and home-screen link"
status: active
tags: [launch, share, readme, go, github, home, deploy]
files: [index.html, reader.css, reader.js, sw.js, README.md, og.png, docs/VERIFY.md]
decisions: []
summary: "Share card (og.png), README refresh, imports-note fix, repo homepage/topics/preview, GitHub link on home; thread posted on X"
---

## 2026-12-03 (a) — Launch prep

**Prompted by the user:** "is it at a good place to post on x?", then "get it post ready", "update readme too", "what about github", "can you add repo link to the site?". The user posted a thread on X linking kodread.buildfahad.dev.

**What changed**
- **Share card** (`index.html`): `og:*` and `twitter:card` = `summary_large_image` tags, image `https://kodread.buildfahad.dev/og.png` (2400×1260).
  - `og.png` is a real Playwright screenshot of Kodread running a sample Markdown book written for it ("Go in a Weekend": goroutines squaring 2, 3, 4 → `sum of squares: 29`). No copyrighted book pages.
- **README:** live link and `og.png` at the top; Go row in "How code runs" now says GopherJS in the browser with Compiler Explorer as fallback; relay paragraph reworded (Go Playground only for code the browser can't run); e-ink theme, text sharpness, footnote bubbles, Scroll/Pages added under Reading.
- **Go imports note** (`reader.js` `prepare()`): it said "added the imports" whenever `goFixImports` changed the text, including just regrouping `import "fmt"` into a block. It now compares the imported package paths before and after and notes only a new one.
- **Home screen** (`index.html`, `reader.css`): `.gh-link` GitHub button beside the wordmark (desktop; `.home-head` is hidden on phones) and a `.home-foot` "Kodread is open source. Code and issues on GitHub" line shown on all sizes.
- **Service worker** `kodread-v11`, then `kodread-v12`.
- **GitHub repo settings** (via `gh repo edit` and the settings page): homepage `https://kodread.buildfahad.dev`; topics browser, code-runner, ebook-reader, epub, golang, javascript, learn-to-code, pdf, pwa, static-site; custom social preview = `og.png`.
- **Deploy:** pushed `b137915`, `6165a7d`; live site confirmed serving `kodread-v12`, `og.png` (200, image/png) and both GitHub links.

**Discussed, not done**
- Scale: Pages is fine for a spike (≈3 MB app, CDN, 100 GB/month soft limit); Compiler Explorer rate limits are the first thing to strain. Cloudflare Pages is the move if traffic stays very high.
- Relay: it only helps Go (and Discover downloads), and its URL is a per-browser setting (`localStorage` `kodread:goRelay`), so visitors get nothing from it unless the site ships a default relay URL with `ALLOWED_ORIGIN` locked to the domain. Not built; waits on the user deploying the Worker.

**Verified** (Playwright against `python3 -m http.server`; live via curl):
- Sample Go book runs and prints `sum of squares: 29`; no imports note when imports are only regrouped; the note appears when `fmt`/`strings` are missing.
- Home GitHub links: header button shown on desktop 1280×800, hidden on Pixel 7; footer link shown on both.
- Live: `kodread-v12`, card tags and `og.png` served; `gh` reports the custom social preview in use.

**Not verified:**
- how X actually renders the card (the user posted; not inspected);
- the README image rendering on github.com (relative `og.png`, expected to work).
