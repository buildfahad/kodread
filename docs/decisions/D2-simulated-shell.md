---
id: D2
kind: decision
date: 2026-12-01
title: "Terminal is a JS-simulated shell with real git (isomorphic-git), not an x86 emulator"
status: active
supersedes: []
superseded_by: []
tags: [terminal, git, go]
files: [lib/shell.js, lib/vfs.js, reader.js]
summary: "the user required git and go build to work at least simulated; v86 images have neither, so a JS shell + isomorphic-git + go via runners"
---

### D2 — Simulated shell with real git

**What was decided.**
- `lib/shell.js` parses a bash subset: pipes, `&&`/`||`, redirects, quotes,
  `$VAR`, `$(…)` and globs. It implements coreutils-like commands over
  `lib/vfs.js`, a filesystem saved per book in IndexedDB.
- `git` is isomorphic-git on the same filesystem.
- `go build/run/test` send files through the runners (D1). `go build` writes a
  "binary" (a `#!kodread-binary` JSON snapshot) that `./name` runs.
- When a command needs a missing source file, it's created from the nearest
  earlier example in the book.

**Why.** The user first picked an in-browser Linux (v86), with the caveat that
`git` and `go build` must at least work simulated. Small v86 images ship
neither, and the Go toolchain is too big and slow to run there. The JS shell
starts instantly, adds ~1 MB, and makes git real.

**What this rules out.**
- `if`/`for`/`while` scripts (rejected with a clear message).
- Network commands.
- Arbitrary Linux binaries.
