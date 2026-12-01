// Reflowable book view (EPUB, Markdown, HTML, text): chapters in one scrolling column,
// code blocks (<pre>) get syntax colouring and Run chips.
import { guessLang, continues, joinBlocks } from "./bookcode.js";

// language hints publishers put on code blocks
const HINT = {
  go: "go", golang: "go", python: "python", py: "python", python3: "python", pycon: "python", javascript: "javascript", js: "javascript",
  node: "javascript", jsx: "javascript", typescript: "typescript", ts: "typescript", tsx: "typescript", c: "c", h: "c", cpp: "cpp",
  "c++": "cpp", cxx: "cpp", cc: "cpp", rust: "rust", rs: "rust", java: "java", kotlin: "kotlin", kt: "kotlin", csharp: "csharp",
  cs: "csharp", "c#": "csharp", swift: "swift", ruby: "ruby", rb: "ruby", php: "php", dart: "dart", scala: "scala", haskell: "haskell",
  hs: "haskell", zig: "zig", lua: "lua", perl: "perl", pl: "perl", sql: "sql", mysql: "sql", postgresql: "sql", sqlite: "sql",
  sh: "shell", bash: "shell", shell: "shell", console: "shell", zsh: "shell", terminal: "shell", "shell-session": "shell", powershell: "shell",
  json: "json", yaml: "yaml", yml: "yaml", html: "html", xml: "xml", css: "css", dockerfile: "dockerfile", docker: "dockerfile",
  makefile: "makefile", make: "makefile", toml: "toml", text: "text", txt: "text", plaintext: "text", output: "text",
};
function hintLang(pre) {
  const code = pre.querySelector("code");
  const attrs = [pre, code].filter(Boolean).flatMap((el) => [el.getAttribute("data-code-language"), el.getAttribute("data-lang"), el.getAttribute("data-language"), el.className]);
  for (const a of attrs) {
    if (!a) continue;
    for (const tok of a.toLowerCase().split(/[\s;:]+/)) {
      const m = tok.match(/^(?:language-|lang-|brush-?|highlight-|sourcecode-)?([\w+#-]+)$/);
      if (m && HINT[m[1]]) return HINT[m[1]];
    }
  }
  return null;
}

export class FlowView {
  constructor({ container, onRun, onCopy, highlight }) {
    this.container = container;
    this.onRun = onRun;
    this.onCopy = onCopy;
    this.highlight = highlight;
    this.blocks = [];
    this.byId = new Map();
  }

  show(book, bookLang) {
    this.book = book;
    const root = this.container;
    root.textContent = "";
    root.classList.add("flow");
    const col = document.createElement("article");
    col.className = "flow-col";
    for (const ch of book.chapters) {
      const sec = document.createElement("section");
      sec.className = "chapter";
      sec.id = ch.id;
      sec.innerHTML = ch.html;
      // long quotes (diary entries, letters: Standard Ebooks nests them 3-4 deep) read as body text
      for (const q of sec.querySelectorAll("blockquote")) if (q.querySelectorAll("p").length > 2 || q.textContent.length > 900) q.classList.add("bq-long");
      col.appendChild(sec);
    }
    root.appendChild(col);
    this.col = col;
    this.scanBlocks(bookLang);
    return col;
  }

  scanBlocks(bookLang) {
    this.blocks = [];
    this.byId.clear();
    const counts = {};
    for (const sec of this.col.querySelectorAll("section.chapter")) {
      let k = 0;
      let prevEl = null;
      for (const pre of sec.querySelectorAll("pre")) {
        const text = pre.textContent.replace(/ /g, " ").replace(/\s+$/, "");
        if (!text.trim()) continue;
        const hint = hintLang(pre);
        const g = hint ? { lang: hint, repl: hint === "python" && /^>>>\s/m.test(text) } : guessLang(text, bookLang);
        if (/^>>>\s/m.test(text)) { g.lang = "python"; g.repl = true; }
        const id = `${sec.id}:${k++}`;
        // prose between this block and the previous one?
        const gap = prevEl ? !onlyCodeBetween(prevEl, pre) : true;
        const b = { id, el: pre, text, lang: g.lang, repl: !!g.repl, hinted: !!hint, chapter: sec.id, gapBefore: gap, indent: 0 };
        this.blocks.push(b);
        this.byId.set(id, b);
        counts[b.lang] = (counts[b.lang] || 0) + text.split("\n").length;
        this.decorate(b);
        prevEl = pre;
      }
    }
    this.langVotes = counts;
  }

  decorate(b) {
    const pre = b.el;
    pre.classList.add("codeblock");
    pre.dataset.block = b.id;
    if (this.highlight && b.lang !== "text") {
      const code = document.createElement("code");
      code.innerHTML = this.highlight(b.text, b.lang);
      pre.textContent = "";
      pre.appendChild(code);
    }
    const chip = document.createElement("div");
    chip.className = "chip flowchip";
    const runnable = this.onRun.canRun(b.lang);
    chip.innerHTML = `<button class="${runnable ? "go" : "muted"}"></button><button title="Copy">⧉</button>`;
    chip.children[0].textContent = runnable ? `▶ ${this.onRun.name(b.lang)}${b.repl ? " >>>" : ""}` : `✎ ${this.onRun.name(b.lang)}`;
    chip.children[0].onclick = (e) => { e.stopPropagation(); this.onRun.open(b.id, runnable); };
    chip.children[1].onclick = (e) => { e.stopPropagation(); this.onCopy(this.fullBlock(b.id).text); };
    pre.appendChild(chip);
  }

  // listings: consecutive blocks that continue each other (possibly with prose between)
  listings() {
    const out = [];
    for (const b of this.blocks) {
      const prev = out[out.length - 1];
      if (prev && prev.chapter === b.chapter) {
        const a = { text: prev.text, lang: prev.lang, indent: 0 };
        const piece = { text: b.text, lang: b.lang, indent: 0 };
        if (!b.gapBefore ? continues(a, piece) : continues(a, piece, { gap: true })) {
          prev.text = joinBlocks(a, piece).text;
          prev.parts.push(b.id);
          if (b.gapBefore) prev.acrossText = true;
          continue;
        }
      }
      out.push({ text: b.text, lang: b.lang, repl: b.repl, chapter: b.chapter, parts: [b.id] });
    }
    return out;
  }
  fullBlock(id) {
    const l = this.listings().find((x) => x.parts.includes(id)) || { text: this.byId.get(id).text, lang: this.byId.get(id).lang, parts: [id] };
    const first = this.byId.get(l.parts[0]);
    return {
      text: l.text, lang: l.lang, repl: !!l.repl, parts: l.parts, acrossText: !!l.acrossText,
      id: l.parts[0], where: this.chapterTitle(first.chapter), flow: true,
    };
  }
  contextFor(full, lang) {
    const seq = this.listings();
    const i = seq.findIndex((l) => l.parts.includes(full.id));
    const pick = (arr) => arr.filter((l) => l.lang === lang).map((l) => ({ text: l.text, where: this.chapterTitle(l.chapter) }));
    return { before: pick(seq.slice(Math.max(0, i - 14), Math.max(0, i))).reverse(), after: pick(seq.slice(i + 1, i + 4)) };
  }
  // nearest earlier listing in a language (for the terminal's "create the file from the book")
  previousListing(lang, fromId) {
    const seq = this.listings();
    let i = fromId ? seq.findIndex((l) => l.parts.includes(fromId)) : this.listingIndexAtScroll(seq);
    for (let k = i - (fromId ? 1 : 0); k >= 0 && k >= i - 20; k--) if (seq[k].lang === lang) return { ...seq[k], where: this.chapterTitle(seq[k].chapter), id: seq[k].parts[0] };
    return null;
  }
  listingIndexAtScroll(seq) {
    const top = this.container.getBoundingClientRect().top + this.container.clientHeight * 0.5;
    let idx = 0;
    seq.forEach((l, i) => { const el = this.byId.get(l.parts[0])?.el; if (el && el.getBoundingClientRect().top < top) idx = i; });
    return idx;
  }
  markActive(full) {
    for (const el of this.col?.querySelectorAll("pre.codeblock.active") || []) el.classList.remove("active");
    for (const id of full?.parts || []) this.byId.get(id)?.el.classList.add("active");
  }
  chapterTitle(chId) {
    const find = (items) => { for (const it of items) { if (it.target && it.target.split("#")[0] === chId) return it.title; const r = find(it.items || []); if (r) return r; } return null; };
    return find(this.book.toc) || `Section ${+chId.slice(1) + 1}`;
  }

  // ---------- navigation / position ----------
  goTo(target) {
    if (!target) return;
    const [ch, anchor] = target.split("#");
    const el = (anchor && this.col.querySelector(`#${CSS.escape(anchor)}`)) || this.col.querySelector(`#${CSS.escape(ch)}`);
    if (el) this.container.scrollTop += el.getBoundingClientRect().top - this.container.getBoundingClientRect().top - 16;
  }
  location() {
    const secs = [...this.col.querySelectorAll("section.chapter")];
    // the chapter at a third of the way down the screen (short last chapters never reach the top)
    const top = this.container.getBoundingClientRect().top + this.container.clientHeight * 0.33;
    let cur = secs[0];
    for (const s of secs) if (s.getBoundingClientRect().top <= top) cur = s;
    if (!cur) return null;
    const r = cur.getBoundingClientRect();
    return { chapter: cur.id, frac: Math.max(0, Math.min(1, (top - r.top) / Math.max(1, r.height))) };
  }
  restore(loc) {
    if (!loc?.chapter) return;
    const sec = this.col.querySelector(`#${CSS.escape(loc.chapter)}`);
    if (!sec) return;
    this.container.scrollTop += sec.getBoundingClientRect().top - this.container.getBoundingClientRect().top + sec.offsetHeight * (loc.frac || 0) - this.container.clientHeight * 0.33;
  }
  progress() {
    const c = this.container;
    return c.scrollHeight <= c.clientHeight ? 1 : c.scrollTop / (c.scrollHeight - c.clientHeight);
  }
}

// true if only whitespace / empty elements separate two code blocks
function onlyCodeBetween(a, b) {
  const range = document.createRange();
  range.setStartAfter(a);
  range.setEndBefore(b);
  return !range.toString().trim();
}
