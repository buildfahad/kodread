---
id: D8
kind: decision
date: 2026-12-01
title: "Offline via a service worker; the code sandbox is built as srcdoc from the cached sandbox.js"
status: active
supersedes: []
superseded_by: []
tags: [offline, pwa, sandbox, security]
files: [sw.js, reader.js, lib/runners.js, index.html]
summary: "SWs skip opaque-origin iframes, so src=sandbox.html hung offline; srcdoc from cached sandbox.js fixes it"
---

### D8 — Offline, and how the sandbox loads

**What was decided.**
- **`sw.js` caching:**
  - App files: network first, falling back to the cache after 3 s.
  - CDN files (jsDelivr, unpkg, cdnjs): cache first.
  - Cover images: cache first.
  - Bump `VERSION` whenever the app changes.
  - Not registered on localhost unless the URL has `?sw`.
- **Sandbox:** reader.js fetches `sandbox.js` and sets it as the iframe's
  `srcdoc`, with `sandbox="allow-scripts"` (still an opaque origin).
  `Sandbox.reset` re-assigns `srcdoc`. sandbox.html stays only as the fallback
  if that fetch fails.

**Why.** Offline, the `src=sandbox.html` iframe never loaded, so its ready
ping never came and every JS/Python run hung. Service workers don't serve an
opaque-origin iframe. With srcdoc, JS and the shell work offline (Playwright:
`node a.js` → 1024 offline).

**What this rules out.**
- Switching back to `<iframe src>`: it looks like a harmless cleanup, but it
  breaks offline.
- Adding `allow-same-origin` to make the service worker apply: that breaks
  the sandbox's isolation.

**Known limits.**
- Pyodide, TypeScript and sql.js load inside the iframe, so the service worker
  doesn't cache them and they need the internet. Offline they fail with a
  clear message (`loadScript` onerror).
