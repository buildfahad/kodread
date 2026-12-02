# Kodread

A book reader for your browser that can also run the code in coding books.

**Try it: [kodread.buildfahad.dev](https://kodread.buildfahad.dev)**. Open a book you have, or add a free one from Discover.

![Kodread running a Go example from a book: the listing on the left, the editor and its output on the right](og.png)

Open a PDF, EPUB, Markdown, HTML or text file. Any book reads normally, with a table of contents, search, bookmarks, highlights, notes, themes, and a choice of font. In a coding book, every code block also gets a **▶ Run** button. The example opens in an editor beside the page, and its output shows underneath. There's also a terminal with a simulated bash, real git, and `go build` / `go run` / `go test`.

The code tools appear only once Kodread finds real code in the book, so novels and other books stay clean. You can force them on or off for each book in ⚙ Settings.

It's a static website: no server, no account, no install. Your books, notes and files stay in your browser.

## Library, Discover, offline, phones

- **Library:** your books as a shelf with covers and progress. Search, sort, and filter by reading, not started, finished, or coding.
- **Discover:** free books to add in one tap. Standard Ebooks gives you beautifully formatted public-domain classics. The Internet Archive has millions of free texts, as its text copy, or as EPUB/PDF if you set up the relay.
- **Offline:** once visited, the app works without internet (it's an installable PWA). Books are stored on your device. JavaScript and the terminal (shell, git) work offline too. Go, C, Java, Python, TypeScript and SQL need the internet to run.
- **Listen:** 🎧 reads the book aloud from where you are (or select text → ▶ Read). The sentence being read is washed in colour, the spoken word is underlined, and a rail in the margin follows along. Voices: Kokoro (most lifelike, on the GPU, 326 MB once), Piper (natural, any device including phones, ~60 MB per voice once), or the device's own voices. Downloaded voices work offline and keep playing with the screen off, with lock-screen controls. Code listings are skipped.
- **Phones:** bottom tabs on the home screen. While reading, the contents slide in from the left, the code panel from the right (the `</>` tab, or swipe in from the right edge), and settings rise from the bottom. The back button closes them. The bars hide while you read; tap to bring them back.

## What it does

**Running examples**
- **Code blocks are found automatically:**
  - In PDFs, from the book's monospace font.
  - In EPUB, Markdown and HTML, from `<pre>` blocks, using the language label publishers attach when there is one.
- **Many languages, detected automatically:** Go, Python, JavaScript, TypeScript, C, C++, Rust, Java, Kotlin, C#, Swift, Ruby, Dart, Scala, Haskell, Zig, Lua, Perl and SQL. JSON, YAML, HTML, CSS, Dockerfiles and Makefiles are labelled but not run.
- **Listings split across pages, or by a paragraph of explanation, are joined back together.** The panel says when it did that.
- **Book fragments are made runnable, and the panel lists what was added:**
  - **Go:** `package main` and imports are added, and loose statements are wrapped in `main()`. It also borrows functions, types and variables defined in earlier examples, and prints unused variables so they compile.
  - **C:** common `#include`s and a `main()`.
  - **Python `>>>` sessions** run like the interactive prompt.
- **Your edits are saved per example.** "reset" brings back the book's version.

**Terminal** (⌨ button, or ▶ Run on a shell block)
- **A simulated bash:**
  - pipes, `&&` / `||`, redirects, variables, `$(…)`, globs
  - the usual tools: `ls cat grep sed sort uniq wc head tail find tree mkdir cp mv rm`…
- **Real git:** `init`, `add`, `commit`, `status`, `log`, `diff`, `branch`, `checkout`/`switch`, `merge`, `tag`, `reset`. It's [isomorphic-git](https://isomorphic-git.org) on the same files, with no network.
- **go:** `mod init`, `build`, `run`, `test`, `fmt`, `vet`. A built program runs with `./name`.
- **Other languages:** `python3`, `node`, `gcc`, `g++`, `rustc`, `javac`/`java` and more use the same runners as the code panel.
- **Files come from the book when needed.** When a command needs a file that doesn't exist yet (`go run hello.go`), it's created from the nearest example in the book.
- **One workspace per book**, kept in your browser.

**Reading**
- Table of contents, search inside the book, bookmarks.
- **Highlights in 4 colours with notes:** select text to make one. Highlights stored in the PDF itself show up too, with their notes.
- **Light, sepia, dark and e-ink themes.** On PDFs the pages are recoloured, not inverted: text and code keep their colours, photos are left alone, and diagrams on white don't turn into white boxes.
- Font size and line width for EPUB, Markdown, HTML and text. Zoom for PDFs, with a text sharpness setting.
- **Footnotes:** tap a note marker to read the note in a bubble, without losing your place.
- **Scroll or Pages:** read as one long scroll, or turn page by page with a swipe, an edge tap or the arrow keys (the default on phones).
- Your place in every book is remembered.

## How code runs

| Language | Runs on |
|---|---|
| Python | [Pyodide](https://pyodide.org) (CPython in WebAssembly), in your browser |
| JavaScript, TypeScript | your browser, in a sandboxed frame; TypeScript is type-checked with the real compiler |
| SQL | SQLite ([sql.js](https://sql.js.org)), in your browser |
| Go | [GopherJS](https://github.com/gopherjs/gopherjs), in your browser, in about a second; Compiler Explorer for what GopherJS can't do (generics, newer packages, stdin, networking, tests) |
| C, C++, Rust, Java, Kotlin, C#, Swift, Zig, Haskell, Ruby, Dart, Scala, … | [Compiler Explorer](https://godbolt.org) (godbolt.org) |

Compiler Explorer is a free public service: please be considerate. Compiling new code there can take 10–30 seconds, and running the same code again is instant.

**Relay (optional).** `tools/kodread-relay.js` is a tiny Cloudflare Worker (free plan). It sends Go code that can't run in the browser to the Go Playground, so it builds in about 1 second instead of 10–30, and lets Discover download EPUB/PDF copies from the Internet Archive, which browsers can't fetch directly. Deploy it, then paste its URL into ⚙ Settings → *Relay*.

## Run it

It's plain HTML and JavaScript with no build step. Serve the folder with any static server:

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

Or host it on GitHub Pages, Netlify or Cloudflare Pages.

## Limits

- **Detection:** finding code in PDFs depends on the book setting code in a monospace font. Scanned books (photos of pages) have no text to find.
- **Kindle formats (MOBI/AZW):** they can't be read in a browser. Convert them to EPUB first, e.g. with Calibre: `ebook-convert book.azw3 book.epub`.
- **The terminal is a simulation:**
  - no network: no `curl`, `git clone`/`push`, `go get`, `pip`/`npm install`
  - no `if`/`for`/`while` scripts
  - Go uses the standard library only
- **Compiled languages need the internet** (Compiler Explorer). Python, JavaScript, TypeScript and SQL download their runtimes from jsDelivr the first time, and the browser usually keeps them cached.

## Licence

MIT, see [LICENSE](LICENSE).

Bundled libraries keep their own licences in `vendor/`:
- [PDF.js](https://github.com/mozilla/pdf.js): Apache-2.0
- [isomorphic-git](https://github.com/isomorphic-git/isomorphic-git): MIT
- [fflate](https://github.com/101arrowz/fflate): MIT
- [marked](https://github.com/markedjs/marked): MIT
