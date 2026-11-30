---
id: D3
kind: decision
date: 2026-12-01
title: "Two views (PDF pages, reflowable column) sharing one code panel; annotations anchored by text quotes"
status: active
supersedes: []
superseded_by: []
tags: [reader, epub, annotations, darkmode]
files: [reader.js, lib/flowview.js, lib/flowdoc.js, lib/annotate.js, lib/darkpage.js, lib/bookcode.js]
summary: "EPUB/MD/HTML/TXT render as sanitised chapters in one column; highlights = {exact,prefix,suffix}; PDF themes recolour pixels"
---

### D3 — Reading model

**What was decided.**
- **PDF:** keeps the page view. Code is found by monospace font, and listings
  are joined across page breaks and across text when unfinished
  (`continues()`).
- **EPUB, Markdown, HTML and text:** become sanitised chapters in one
  scrolling column. Code is `<pre>`, using the language hint publishers attach
  (`data-code-language`, `language-*`).
- **Highlights and search hits:** stored and found as text quotes
  (`lib/annotate.js`). They're boxes over the text layer on PDFs and `<mark>`
  elements in reflowable books.
- **Themes:** light, sepia and dark. PDF pages are recoloured: dark flips
  lightness and keeps hue; sepia maps white→paper, black→ink. Photos are kept.

**Why.**
- One panel and one runner path for both views.
- Quotes survive re-rendering, zoom and font changes.
- Pixel recolouring keeps code colours and photos intact, which CSS filters
  don't.

**What this rules out.**
- Paginated EPUB layouts (it's a scrolling column).
- MOBI/AZW: the reader shows a Calibre conversion hint instead.
- Using the book's own CSS (dropped for safe, consistent theming).
