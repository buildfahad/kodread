---
id: D1
kind: decision
date: 2026-12-01
title: "A static website with no server: Compiler Explorer for compiled languages, browser sandbox for the rest"
status: active
supersedes: []
superseded_by: []
tags: [architecture, runners, go]
files: [lib/runners.js, sandbox.js, tools/go-relay.js]
summary: "go.dev blocks cross-origin calls, godbolt.org allows them; Go falls back to an optional user-deployed Playground relay"
---

### D1 — Static website, no server

**What was decided.**
- Compiled languages run on the Compiler Explorer API. It allows cross-origin
  requests, and the newest stable executing compiler is picked per language
  and cached for a week.
- Python, JS, TS and SQL run in the sandboxed iframe.
- Go imports are fixed locally (`goFixImports`), because the Playground's
  goimports isn't reachable from a website.
- Optional: the user can deploy `tools/go-relay.js` (a Cloudflare Worker) for
  ~1 s Go builds through the Go Playground.

**Why.**
- The user asked for a website instead of an extension.
- Checked: `go.dev/_/compile` answers OPTIONS with 405 and sends no CORS
  headers. godbolt sends `access-control-allow-origin: *`.
- Measured: Go on Compiler Explorer took 19–32 s for new code and ~1 s for
  repeats (its cache). The Playground takes ~1 s.

**What this rules out.** A backend of our own. Calling go.dev directly from the
page.
