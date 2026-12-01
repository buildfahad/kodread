---
id: D11
kind: decision
date: 2026-12-01
title: "Go runs in the browser with GopherJS first, Compiler Explorer as the fallback"
status: active
supersedes: []
superseded_by: []
tags: [go, runners, sandbox, dependency]
files: [sandbox.js, lib/runners.js, reader.js]
summary: "GopherJS (go2js 0.5.3, Go 1.19) in the sandbox: 1.9 s first run, 0.16 s after; falls back to CE for generics/slices/stdin/net/tests"
---

### D11 — Go in the browser (GopherJS)

**What was decided** (the user said "use the gopher thing, as long as it produces what's expected").
- **Order in `goRun`:** the relay (if set, D1), then GopherJS, then Compiler Explorer.
- **GopherJS:** `@live-codes/go2js@0.5.3` from jsDelivr (`build/go2js-compile.js`
  plus `build/pkg/*.a.js`). It compiles and runs inside the sandbox iframe
  (`runGo` in `sandbox.js`), so user code stays in the opaque origin.
- **Skipped up front (`GO_SKIP`):** generics, `slices`/`maps`/`cmp`/`iter`/`log/slog`,
  `os.Stdin`, `net`, `os/exec`, `syscall`, `unsafe`, and `go test`.
- **Falls back after trying (`GO_NEWER`):** a compile error from those features,
  a missing package, `min`/`max`/`clear`, or range over an int or a func.
- **Messages:** compile errors are reworded to gc's wording
  (`declared and not used: x`, `./main.go:`), so the unused-variable auto-fix still works.
- **Timeout:** 20 s, then the sandbox is reset.

**Why — evidence** (Playwright, Chromium):
- The first run took 1.9 s, including the ~5 MB compiler download; later runs took 0.16 s.
  Compiler Explorer takes 10–30 s for new code.
- Output, the `x declared and not used` error, an index-out-of-range panic (exit 2)
  and a deadlock (exit 2) all came out right.
- go2js is stuck on Go 1.19: a generic `Sum[T Num]` failed with "compile error",
  and `slices` failed with "failed to load package". That's why those go to CE.

**Rules out:** treating GopherJS as the authoritative Go. Anything it can't do
goes to Compiler Explorer, never to a "not supported" message.
