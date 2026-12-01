---
id: D6
kind: decision
date: 2026-12-01
title: "Kodread reads any book: code tools appear per book (Auto/On/Off), not always"
status: active
supersedes: []
superseded_by: []
tags: [reader, code, ui]
files: [reader.js, reader.css, index.html]
summary: "Auto shows Run chips + terminal once 8+ runnable lines are found (or bookLang set); body.code-off hides them; stored as book.code"
---

### D6 — Code tools per book

**What was decided.**
- Run chips, the terminal button and the `</>` drawer handle show only when
  the book has code. `codeMode()` / `codeOn()` / `applyCodeMode()` in
  reader.js toggle `body.code-off`.
- **Auto** (the default) turns them on at 8 or more runnable lines, or once
  `bookLang` is set. **On** and **Off** are per book, saved as `book.code`
  (⚙ Settings → "Code in this book").

**Why.** The user wants to read novels and other books too. A stray monospace
line in a novel shouldn't sprout Run buttons.

**What this rules out.**
- Kodread as a coding-books-only tool.
- Showing the terminal button on every book.
