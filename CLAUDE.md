# Forge Reader — CLAUDE.md

Durable law. Kept deliberately small: everything that accumulates lives in the
ledger, so this file does not grow with the project.

<!-- cairnkit:read docs/STATE.md -->
<!-- cairnkit:grep docs/INDEX.md -->
<!-- cairnkit:grep docs/VERIFY.md -->

## Session start
1. Read `docs/STATE.md` — where the project actually is right now.
2. For history, **grep `docs/INDEX.md`** and open only the entries you need.
3. End the session with `/cairn:log`.

## What this is
A static website for reading coding books (PDF, EPUB, Markdown, HTML, text) with
runnable examples, a simulated terminal (bash-like shell, real git, go), highlights,
notes and themes. No server: everything runs in the browser or on public compile
services.

## Stack
| Part | What |
|---|---|
| App | plain HTML/CSS/JS modules, no build step (`index.html`, `reader.js`, `lib/`) |
| PDF | PDF.js 4.10.38 (vendor/pdfjs) |
| EPUB/MD | fflate (unzip), marked (Markdown), own sanitiser in `lib/flowdoc.js` |
| Run code | Compiler Explorer API (compiled langs), sandboxed iframe (`sandbox.html`: Pyodide, JS/TS, sql.js) |
| git | isomorphic-git 1.27.1 (vendor) over `lib/vfs.js` |

Adding a dependency is a decision: record it with `/cairn:decide`.

## Architecture
- `reader.js`: app shell, PDF view, code panel, terminal UI, sidebar, themes.
- `lib/flowview.js`: reflowable view. `lib/flowdoc.js`: parsing and sanitising.
- `lib/bookcode.js`: detection, language guess, listing joins, Go/C fragment completion.
- `lib/runners.js`: Compiler Explorer, Go relay, goimports stand-in, sandbox bridge.
- `lib/shell.js` + `lib/vfs.js`: simulated terminal. `lib/annotate.js`: text-quote anchoring.
- `lib/darkpage.js`: PDF recolouring.
- External breakpoints: Compiler Explorer API (compiler ids are picked dynamically,
  `pickCompiler`) and the jsDelivr URLs in `sandbox.js`.

## Non-negotiables
- Never send book contents anywhere except the code being run (D1).
- Sanitise every book's HTML through the allow-list in `lib/flowdoc.js`: books are untrusted input.
- Run user code only in the sandboxed iframe (`sandbox="allow-scripts"`, opaque origin) or on Compiler Explorer.

## Conventions
- Test with Playwright against `python3 -m http.server` before claiming a feature works.
- The Learning Go PDF in ~/Downloads is the main real-world sample. Never commit books (.gitignore).
