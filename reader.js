// Forge Reader — read coding books (PDF) and run their examples.
import * as pdfjsLib from "./vendor/pdfjs/pdf.min.mjs";
import { detectBlocks, guessLang, replToCode, prepareGo, prepareC, printUnusedGo } from "./lib/bookcode.js";
import { LANGS, RUNNABLE, ceRun, goRun, goFixImports, goRelay, Sandbox } from "./lib/runners.js";
import { VFS } from "./lib/vfs.js";
import { Shell } from "./lib/shell.js";
import { imageRects, recolor, THEMES } from "./lib/darkpage.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;

const $ = (s) => document.querySelector(s);
const LANG_NAME = { text: "Text", shell: "Shell" };
const CAN_RUN = (l) => RUNNABLE.has(l) || l === "shell";
const ls = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
function toast(msg, ms = 2200) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

// ======================================================== book storage (IndexedDB, this browser only)
const DB = (() => {
  let dbp = null;
  const open = () => (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open("forge-reader", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("books", { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction("books", mode);
      const out = fn(t.objectStore("books"));
      t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    put: (rec) => tx("readwrite", (s) => s.put(rec)),
    get: (id) => tx("readonly", (s) => s.get(id)),
    del: (id) => tx("readwrite", (s) => s.delete(id)),
    // metadata only (no file data) for the library list
    list: () => tx("readonly", (s) => {
      const out = [];
      s.openCursor().onsuccess = (e) => {
        const c = e.target.result;
        if (!c) return;
        const { data, ...meta } = c.value;
        out.push(meta);
        c.continue();
      };
      return out;
    }),
    patch: async (id, patch) => {
      const rec = await DB.get(id);
      if (rec) await DB.put({ ...rec, ...patch });
    },
  };
})();

// ======================================================== state
let doc = null, book = null, numPages = 0;
let scale = 1, fit = true, gen = 0;
let pages = [];                 // { num, el, state, task, w, h }
let baseSize = { w: 612, h: 792 };
let currentPage = 1;
const detectCache = new Map();  // page number -> Promise<{ blocks }>
const langVotes = {};
let bookLang = null;
let observer = null;
let dark = false;

const viewer = $("#viewer");
for (const [id, L] of Object.entries(LANGS)) LANG_NAME[id] = L.name;
// language menu: everything we can run, then plain text
{
  const sel = $("#p-lang");
  sel.textContent = "";
  for (const [id, L] of Object.entries(LANGS).sort((a, b) => a[1].name.localeCompare(b[1].name))) sel.add(new Option(L.name, id));
  sel.add(new Option("Shell (terminal)", "shell"));
  sel.add(new Option("Text (don't run)", "text"));
}

// ======================================================== library / opening
async function showHome() {
  document.body.classList.add("no-book");
  $("#home").hidden = false;
  $("#book-title").textContent = "";
  history.replaceState(null, "", location.pathname);
  const books = (await DB.list()).sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0));
  const ul = $("#recent");
  ul.textContent = "";
  $("#recent-h").hidden = !books.length;
  for (const b of books) {
    const li = document.createElement("li");
    const pct = b.numPages ? Math.round(((b.lastPage || 1) / b.numPages) * 100) : 0;
    li.innerHTML = `<div class="t"><b></b><span></span></div><div class="bar2"><i style="width:${pct}%"></i></div><button class="del" title="Remove from library">✕</button>`;
    li.querySelector("b").textContent = b.title || b.name;
    li.querySelector("span").textContent = `page ${b.lastPage || 1}${b.numPages ? " of " + b.numPages : ""} · ${b.name}`;
    li.onclick = async (e) => {
      if (e.target.closest(".del")) {
        e.stopPropagation();
        if (li.dataset.armed) { await DB.del(b.id); showHome(); }
        else { li.dataset.armed = "1"; e.target.textContent = "remove?"; setTimeout(() => { delete li.dataset.armed; e.target.textContent = "✕"; }, 2500); }
        return;
      }
      openBook(await DB.get(b.id));
    };
    ul.appendChild(li);
  }
}

async function addFile(file) {
  if (!file || !/\.pdf$/i.test(file.name) && file.type !== "application/pdf") return toast("That isn't a PDF.");
  const data = await file.arrayBuffer();
  const id = `${file.name}|${file.size}`;
  const existing = await DB.get(id);
  const rec = existing ? { ...existing, data } : { id, name: file.name, size: file.size, data, addedAt: Date.now(), lastPage: 1 };
  await DB.put(rec);
  openBook(rec);
}

async function openBook(rec) {
  if (!rec) return showHome();
  closePanel();
  if (doc) { await doc.destroy().catch(() => {}); doc = null; }
  observer?.disconnect();
  viewer.textContent = "";
  detectCache.clear();
  for (const k in langVotes) delete langVotes[k];
  bookLang = rec.lang || null;
  book = rec;
  $("#home").hidden = true;
  document.body.classList.remove("no-book");
  $("#book-title").textContent = rec.title || rec.name;

  doc = await pdfjsLib.getDocument({ data: new Uint8Array(rec.data.slice(0)), isEvalSupported: false }).promise;
  numPages = doc.numPages;
  const meta = await doc.getMetadata().catch(() => null);
  const title = (meta?.info?.Title || "").trim() || rec.name.replace(/\.pdf$/i, "");
  $("#book-title").textContent = title;
  document.title = `${title} · Forge Reader`;
  $("#page-count").textContent = `/ ${numPages}`;
  DB.patch(rec.id, { title, numPages, openedAt: Date.now() });
  history.replaceState(null, "", `#b=${encodeURIComponent(rec.id)}`);

  const first = await doc.getPage(1);
  const vp = first.getViewport({ scale: 1 });
  baseSize = { w: vp.width, h: vp.height };
  fit = rec.fit ?? true;
  scale = fit ? fitScale() : rec.scale || 1;
  buildPages();
  buildToc();
  goToPage(rec.lastPage || 1);
}

// ======================================================== pages
function fitScale() {
  const avail = viewer.clientWidth - 90;
  return Math.max(0.5, Math.min(2.2, avail / baseSize.w));
}
function sizeOf(p) {
  return { w: (p.w || baseSize.w) * scale, h: (p.h || baseSize.h) * scale };
}
function buildPages() {
  viewer.textContent = "";
  pages = [];
  observer?.disconnect();
  observer = new IntersectionObserver(onIntersect, { root: viewer, rootMargin: "900px 0px" });
  const frag = document.createDocumentFragment();
  for (let n = 1; n <= numPages; n++) {
    const el = document.createElement("div");
    el.className = "page";
    el.dataset.num = n;
    const p = { num: n, el, state: null };
    applySize(p);
    el.innerHTML = `<div class="pnum">${n}</div>`;
    pages.push(p);
    frag.appendChild(el);
    observer.observe(el);
  }
  viewer.appendChild(frag);
  updateZoomLabel();
}
function applySize(p) {
  const { w, h } = sizeOf(p);
  p.el.style.width = `${Math.round(w)}px`;
  p.el.style.height = `${Math.round(h)}px`;
  p.el.style.setProperty("--scale-factor", scale);
  p.el.style.setProperty("--user-unit", 1);
  p.el.style.setProperty("--total-scale-factor", scale);
}
function onIntersect(entries) {
  for (const e of entries) {
    const p = pages[+e.target.dataset.num - 1];
    if (e.isIntersecting) renderPage(p);
  }
  // keep memory in check: drop pages far from the reading position
  const rendered = pages.filter((p) => p.state);
  if (rendered.length > 24) for (const p of rendered) if (Math.abs(p.num - currentPage) > 10) unrender(p);
}
function unrender(p) {
  p.task?.cancel();
  p.task = null;
  p.state = null;
  p.el.innerHTML = `<div class="pnum">${p.num}</div>`;
}

const linkService = {
  externalLinkEnabled: true,
  get pagesCount() { return numPages; },
  get page() { return currentPage; },
  set page(n) { goToPage(n); },
  rotation: 0,
  isInPresentationMode: false,
  async goToDestination(dest) {
    const explicit = typeof dest === "string" ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(explicit)) return;
    const ref = explicit[0];
    const idx = typeof ref === "object" && ref !== null ? await doc.getPageIndex(ref) : Number.isInteger(ref) ? ref : null;
    if (idx === null) return;
    let top = null;
    if (explicit[1]?.name === "XYZ" && typeof explicit[3] === "number") top = explicit[3];
    else if ((explicit[1]?.name === "FitH" || explicit[1]?.name === "FitBH") && typeof explicit[2] === "number") top = explicit[2];
    goToPage(idx + 1, top);
  },
  goToPage(n) { goToPage(n); },
  addLinkAttributes(link, url) { link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer nofollow"; },
  getDestinationHash() { return "#"; },
  getAnchorUrl() { return "#"; },
  setHash() {},
  executeNamedAction(a) { if (a === "NextPage") goToPage(currentPage + 1); else if (a === "PrevPage") goToPage(currentPage - 1); else if (a === "FirstPage") goToPage(1); else if (a === "LastPage") goToPage(numPages); },
  executeSetOCGState() {},
  cachePageRef() {},
  navigateTo(dest) { return this.goToDestination(dest); },
};

async function renderPage(p) {
  if (p.state) return;
  p.state = "rendering";
  const g = gen;
  try {
    const page = await doc.getPage(p.num);
    if (g !== gen || p.state !== "rendering") return;
    const base = page.getViewport({ scale: 1 });
    if (Math.abs(base.width - (p.w || baseSize.w)) > 1 || Math.abs(base.height - (p.h || baseSize.h)) > 1) { p.w = base.width; p.h = base.height; applySize(p); }
    const vp = page.getViewport({ scale });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    canvas.style.width = `${vp.width}px`;
    canvas.style.height = `${vp.height}px`;
    if (dark) canvas.style.visibility = "hidden"; // shown once recoloured: no white flash
    p.el.appendChild(canvas);
    p.task = page.render({ canvasContext: canvas.getContext("2d"), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null, annotationMode: pdfjsLib.AnnotationMode.ENABLE });
    await p.task.promise;
    p.task = null;
    if (g !== gen || p.state !== "rendering") return;
    if (dark) {
      try { recolor(canvas, await imageRects(page, vp, dpr, pdfjsLib.OPS), THEMES.dark); }
      catch (e) { console.warn("[forge reader] dark mode", p.num, e); }
      if (g !== gen || p.state !== "rendering") return;
      canvas.style.visibility = "";
    }

    const tdiv = document.createElement("div");
    tdiv.className = "textLayer";
    p.el.appendChild(tdiv);
    await new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent({ includeMarkedContent: true, disableNormalization: true }), container: tdiv, viewport: vp }).render();

    const anns = await page.getAnnotations({ intent: "display" });
    if (anns.length) {
      const adiv = document.createElement("div");
      adiv.className = "annotationLayer";
      p.el.appendChild(adiv);
      const avp = vp.clone({ dontFlip: true });
      const layer = new pdfjsLib.AnnotationLayer({ div: adiv, accessibilityManager: null, annotationCanvasMap: null, annotationEditorUIManager: null, page, viewport: avp, structTreeLayer: null });
      await layer.render({ annotations: anns, viewport: avp, page, linkService, annotationStorage: doc.annotationStorage, renderForms: false, imageResourcesPath: "", enableScripting: false, hasJSActions: false, fieldObjects: null });
    }
    const det = await getDetect(p.num);
    if (g !== gen || p.state !== "rendering") return;
    drawBlocks(p, det, vp);
    p.state = "done";
  } catch (e) {
    if (e?.name === "RenderingCancelledException") return;
    console.warn("[forge reader] page", p.num, e);
    p.state = null;
  }
}

// ======================================================== code blocks
function getDetect(num) {
  if (!detectCache.has(num)) {
    detectCache.set(num, doc.getPage(num).then(detectBlocks).then((det) => {
      for (const b of det.blocks) if (RUNNABLE.has(b.lang)) langVotes[b.lang] = (langVotes[b.lang] || 0) + b.lineCount;
      const top = Object.entries(langVotes).sort((a, b) => b[1] - a[1])[0];
      if (top && top[1] >= 20 && top[0] !== bookLang) { bookLang = top[0]; DB.patch(book.id, { lang: bookLang }); }
      return det;
    }).catch((e) => { console.warn("[forge reader] detect", num, e); return { blocks: [] }; }));
  }
  return detectCache.get(num);
}

function drawBlocks(p, det, vp) {
  p.el.querySelector(".blocks")?.remove();
  if (!det.blocks.length) return;
  const layer = document.createElement("div");
  layer.className = "blocks";
  for (const b of det.blocks) {
    const [x0, y0, x1, y1] = vp.convertToViewportRectangle([b.rect[0], b.rect[3], b.rect[2], b.rect[1]]);
    const left = Math.min(x0, x1) - 8, top = Math.min(y0, y1) - 6;
    const width = Math.abs(x1 - x0) + 16, height = Math.max(Math.abs(y1 - y0) + 12, 24);
    const div = document.createElement("div");
    div.className = "cblock";
    div.dataset.index = b.index;
    Object.assign(div.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    const lang = effectiveLang(b);
    const chip = document.createElement("div");
    chip.className = "chip";
    if (CAN_RUN(lang)) {
      chip.innerHTML = `<button class="go" title="Open in the code panel and run">▶ Run</button><button title="Copy">⧉</button>`;
      chip.firstChild.textContent = `▶ ${LANG_NAME[lang]}${b.repl ? " >>>" : ""}`;
    } else {
      chip.innerHTML = `<button class="muted" title="Open in the code panel">✎ ${LANG_NAME[lang] || "Text"}</button><button title="Copy">⧉</button>`;
    }
    chip.children[0].onclick = (e) => { e.stopPropagation(); openBlock(p.num, b.index, CAN_RUN(lang)); };
    chip.children[1].onclick = async (e) => {
      e.stopPropagation();
      const full = await fullBlock(p.num, b.index);
      await navigator.clipboard.writeText(full.text).then(() => toast("Copied"), () => toast("Couldn't copy"));
    };
    div.appendChild(chip);
    layer.appendChild(div);
  }
  p.el.appendChild(layer);
  if (active && active.full.pages.includes(p.num)) markActive();
}
function effectiveLang(b) {
  if (b.lang === "text" || b.lang === "shell") return b.lang;
  // weak guesses lean towards the book's language
  if (bookLang && b.lang !== bookLang && !b.repl) {
    const again = guessLang(b.text, bookLang);
    return again.lang;
  }
  return b.lang;
}

// hover highlight for blocks
viewer.addEventListener("mousemove", (e) => {
  const pageEl = e.target.closest?.(".page");
  for (const el of viewer.querySelectorAll(".cblock.hover")) if (!pageEl || !pageEl.contains(el)) el.classList.remove("hover");
  if (!pageEl) return;
  const r = pageEl.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  for (const el of pageEl.querySelectorAll(".cblock")) {
    const inside = x >= el.offsetLeft && x <= el.offsetLeft + el.offsetWidth && y >= el.offsetTop - 14 && y <= el.offsetTop + el.offsetHeight;
    el.classList.toggle("hover", inside);
  }
});

const braceDepth = (t) => {
  let d = 0;
  for (const ch of t.replace(/\/\/[^\n]*|#[^\n]*/g, "").replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`[^`]*`/g, "")) { if ("{([".includes(ch)) d++; else if ("})]".includes(ch)) d--; }
  return d;
};
const continues = (a, b) => a.lang !== "text" && a.lang !== "shell" && (braceDepth(a.text) > 0 || (/^\s/.test(b.text) && b.lang !== "text"));

// A block plus its continuations across page breaks.
async function fullBlock(num, index) {
  let det = await getDetect(num);
  let b = det.blocks[index];
  let text = b.text, startPage = num, startIndex = index, endPage = num;
  // backwards: this block may continue one from the previous page
  let cur = b, curPage = num;
  while (cur.index === 0 && cur.atTop && curPage > 1) {
    const prev = await getDetect(curPage - 1);
    const last = prev.blocks[prev.blocks.length - 1];
    if (!last || !last.atBottom || !continues(last, { text, lang: b.lang })) break;
    text = last.text + "\n" + text;
    startPage = curPage - 1; startIndex = last.index;
    cur = last; curPage--;
  }
  // forwards
  cur = b; curPage = num;
  let lastDet = det;
  while (cur.index === lastDet.blocks.length - 1 && cur.atBottom && curPage < numPages) {
    const next = await getDetect(curPage + 1);
    const first = next.blocks[0];
    if (!first || !first.atTop || !continues({ text, lang: b.lang }, first)) break;
    text = text + "\n" + first.text;
    endPage = curPage + 1;
    cur = first; curPage++; lastDet = next;
  }
  const g = b.repl ? { lang: "python", repl: true } : guessLang(text, bookLang);
  const pagesList = [];
  for (let n = startPage; n <= endPage; n++) pagesList.push(n);
  return { text, startPage, startIndex, endPage, pages: pagesList, lang: g.lang, repl: !!g.repl, id: `${startPage}:${startIndex}` };
}

// Nearby blocks (merged across pages) for pulling in definitions.
async function contextFor(full, lang) {
  const from = Math.max(1, full.startPage - 10), to = Math.min(numPages, full.endPage + 3);
  const seq = [];
  for (let n = from; n <= to; n++) {
    const det = await getDetect(n);
    for (const b of det.blocks) {
      const prev = seq[seq.length - 1];
      if (prev && b.index === 0 && b.atTop && prev.page === n - 1 && prev.atBottom && prev.lastOnPage && continues(prev, b)) { prev.text += "\n" + b.text; continue; }
      seq.push({ text: b.text, page: n, index: b.index, atBottom: b.atBottom, lastOnPage: b.index === det.blocks.length - 1, lang: guessLang(b.text, bookLang).lang });
    }
  }
  const i = seq.findIndex((s) => s.page === full.startPage && s.index === full.startIndex);
  const pick = (arr) => arr.filter((s) => s.lang === lang).map((s) => ({ text: s.text, where: `p.${s.page}` }));
  return { before: pick(seq.slice(Math.max(0, i - 14), Math.max(0, i))).reverse(), after: pick(seq.slice(i + 1, i + 4)) };
}

// ======================================================== code panel
const panel = $("#panel"), ta = $("#panel .ta"), hl = $("#panel .hl"), gutter = $("#panel .gutter"), activeLine = $("#panel .active");
const outEl = $("#p-out"), notesEl = $("#p-notes"), langSel = $("#p-lang"), runBtn = $("#p-run"), stopBtn = $("#p-stop");
let active = null; // { full, lang, repl, code, notes, key }

ForgeEditor.bindKeys(ta, { getLang: () => active?.lang || "text", onRun: () => run(), onSave: () => saveActive(), stopPropagation: false });

function paint() {
  hl.innerHTML = ForgeEditor.highlight(ta.value, active?.lang || "text");
  const n = ta.value.split("\n").length;
  if (gutter.dataset.n !== String(n)) { gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join("\n"); gutter.dataset.n = n; }
  sync();
}
function sync() {
  hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; gutter.scrollTop = ta.scrollTop;
  const line = ta.value.slice(0, ta.selectionStart).split("\n").length - 1;
  activeLine.style.top = `${8 + line * 19.6 - ta.scrollTop}px`;
  activeLine.style.display = document.activeElement === ta ? "" : "none";
}
ta.addEventListener("scroll", sync);
for (const ev of ["keyup", "click", "focus", "blur", "select"]) ta.addEventListener(ev, () => setTimeout(sync));
let saveT;
ta.addEventListener("input", () => {
  if (!active) return;
  active.code = ta.value;
  active.edited = true;
  paint();
  clearTimeout(saveT);
  saveT = setTimeout(saveActive, 400);
});
function setCode(code, keepScroll = true) {
  const st = ta.scrollTop, a = ta.selectionStart;
  ta.value = code;
  if (keepScroll) { ta.scrollTop = st; ta.setSelectionRange(Math.min(a, code.length), Math.min(a, code.length)); }
  if (active) active.code = code;
  paint();
}

const storeKey = (full) => `reader:${book.id}:${full.id}`;
function saveActive() {
  if (!active || !book || active.terminalOnly) return;
  const { code, lang, repl, notes } = active;
  ls.set(active.key, { code, lang, repl, notes, at: Date.now() });
}

function out(kind, text) {
  const s = document.createElement("span");
  s.className = kind;
  s.textContent = text;
  outEl.appendChild(s);
  outEl.scrollTop = outEl.scrollHeight;
}
const clearOut = () => (outEl.textContent = "");

function showNotes(notes) {
  notesEl.innerHTML = notes?.length ? "To make it runnable, Forge " + notes.join("; ") + "." : "";
  notesEl.classList.toggle("show", !!notes?.length);
}

async function prepare(full, lang) {
  if (lang === "go") {
    const p = prepareGo(full.text, await contextFor(full, "go"));
    const withImports = goFixImports(p.code);
    if (withImports !== p.code && /^import/m.test(withImports)) p.notes.push("added the <b>imports</b>");
    p.code = withImports;
    return p;
  }
  if (lang === "c") return prepareC(full.text);
  if (lang === "python" && full.repl) return { code: replToCode(full.text), notes: ["removed the <b>&gt;&gt;&gt;</b> prompts and printed results; it runs like the interactive prompt"] };
  return { code: full.text.replace(/\s+$/, "") + "\n", notes: [] };
}

async function openBlock(num, index, autoRun = false) {
  const full = await fullBlock(num, index);
  const key = storeKey(full);
  const saved = ls.get(key, null);
  let lang = saved?.lang || (full.lang === "text" || full.lang === "shell" ? full.lang : full.lang);
  active = { full, key, lang, repl: saved?.repl ?? full.repl, code: "", notes: [], edited: !!saved };
  panel.classList.remove("term-only");
  panel.hidden = false;
  document.body.classList.add("panel-open");
  $("#p-where").textContent = `Page ${full.startPage}${full.endPage !== full.startPage ? "–" + full.endPage : ""}`;
  langSel.value = LANG_NAME[lang] ? lang : "text";
  setTermMode(lang === "shell");
  clearOut();
  if (saved) { active.notes = saved.notes || []; setCode(saved.code, false); showNotes(active.notes); out("info", "Your edited version of this example. \"reset\" brings back the book's code.\n"); }
  else {
    setCode(full.text, false);
    if (RUNNABLE.has(lang)) {
      out("info", "Preparing…\n");
      const p = await prepare(full, lang);
      if (active?.full !== full) return;
      active.notes = p.notes;
      setCode(p.code, false);
      showNotes(p.notes);
      clearOut();
    } else if (lang === "shell") {
      showNotes([]);
      await ensureShell();
      out("info", "Terminal commands run in Forge's simulated shell (your browser, no real Linux). Type more below; 'help' lists the commands.\n");
    } else {
      showNotes([]);
      out("info", "This block doesn't look like code (often it's program output). Pick a language above if you want to run it.\n");
    }
  }
  runBtn.disabled = !CAN_RUN(langSel.value);
  ta.scrollTop = 0;
  markActive();
  ls.set("reader:panel", true);
  if (autoRun && CAN_RUN(langSel.value)) run();
}
function markActive() {
  for (const el of viewer.querySelectorAll(".cblock.active")) el.classList.remove("active");
  if (!active) return;
  const { full } = active;
  for (const n of full.pages) {
    const pg = pages[n - 1];
    if (!pg) continue;
    for (const el of pg.el.querySelectorAll(".cblock")) {
      const i = +el.dataset.index;
      const isStart = n === full.startPage && i >= full.startIndex;
      const isMiddle = n > full.startPage && n < full.endPage;
      const isEnd = n === full.endPage && n !== full.startPage && i === 0;
      if (full.pages.length === 1 ? i === full.startIndex : isStart || isMiddle || isEnd) el.classList.add("active");
    }
  }
}
function closePanel() {
  panel.hidden = true;
  panel.classList.remove("term-only");
  document.body.classList.remove("panel-open");
  active = null;
  markActive();
}
$("#p-close").onclick = closePanel;
langSel.onchange = async () => {
  if (!active) return;
  const lang = langSel.value;
  active.lang = lang;
  runBtn.disabled = !CAN_RUN(lang);
  setTermMode(lang === "shell");
  if (lang === "shell") await ensureShell();
  if (!active.edited && RUNNABLE.has(lang)) {
    const p = await prepare({ ...active.full, repl: lang === "python" && active.full.repl }, lang);
    active.notes = p.notes;
    setCode(p.code, false);
    showNotes(p.notes);
  } else paint();
  saveActive();
};
$("#p-reset").onclick = async () => {
  if (!active) return;
  try { localStorage.removeItem(active.key); } catch {}
  const { startPage, startIndex } = active.full;
  openBlock(startPage, startIndex);
};
$("#p-copy").onclick = () => navigator.clipboard.writeText(ta.value).then(() => toast("Copied"), () => toast("Couldn't copy"));
$("#p-clear").onclick = clearOut;
$("#p-original").onclick = () => { if (!active) return; clearOut(); out("info", `The book's version (page ${active.full.startPage}):\n\n`); out("stdout", active.full.text + "\n"); };

// resize the panel
{
  const handle = $("#panel .resize");
  const w = ls.get("reader:panelW", null);
  if (w) panel.style.width = `${w}px`;
  handle.addEventListener("pointerdown", (e) => {
    handle.setPointerCapture(e.pointerId);
    const move = (ev) => { const nw = Math.max(340, Math.min(window.innerWidth * 0.75, window.innerWidth - ev.clientX)); panel.style.width = `${nw}px`; };
    const up = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", up); ls.set("reader:panelW", panel.offsetWidth); if (fit) zoomTo("fit"); };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  });
}

// ======================================================== running
const sandbox = new Sandbox($("#sandbox"));
stopBtn.onclick = () => sandbox.reset();

let running = false;
async function run() {
  if (running || !active) return;
  const lang = langSel.value;
  if (lang === "shell") return runShellBlock();
  if (!RUNNABLE.has(lang)) { clearOut(); out("info", "Pick a language above to run this block.\n"); return; }
  running = true;
  runBtn.disabled = true;
  saveActive();
  clearOut();
  const remote = !LANGS[lang].local;
  stopBtn.hidden = remote;
  out("info", remote ? "Compiling…\n" : "Running…\n");
  const t0 = performance.now();
  let first = true;
  const o = (k, t) => { if (first) { clearOut(); first = false; } out(k, t); };
  let code = 1;
  try {
    if (lang === "go") code = await runGoBlock(o);
    else if (remote) code = await runRemote(lang, o);
    else {
      const name = `main.${LANGS[lang].ext}`;
      o("info", `$ ${{ python: "python", javascript: "node", typescript: "tsc && node", sql: "sqlite3 <" }[lang]} ${name}\n\n`);
      const m = await sandbox.run({ lang, files: { [name]: ta.value }, order: [name], tests: [], submit: false, stdin: "", repl: lang === "python" && active.repl }, o);
      code = m.text;
    }
  } catch (e) {
    o("stderr", String(e?.message || e) + "\n");
  }
  if (first) clearOut();
  const ms = Math.round(performance.now() - t0);
  if (code === "killed") out("bad", "\n■ stopped\n");
  else if (String(code) === "0") out("ok", `\n✔ done (${ms} ms)\n`);
  else out("bad", `\n✘ exit status ${code} (${ms} ms)\n`);
  running = false;
  runBtn.disabled = false;
  stopBtn.hidden = true;
}

function printResult(d, o) {
  if (!d.built) { o("stderr", (d.buildOutput || "build failed").trim() + "\n"); return 1; }
  if (d.buildOutput?.trim()) o("stderr", d.buildOutput.trim() + "\n\n");
  if (d.stdout) o("stdout", d.stdout.endsWith("\n") ? d.stdout : d.stdout + "\n");
  if (d.stderr) o("stderr", d.stderr.endsWith("\n") ? d.stderr : d.stderr + "\n");
  if (d.timedOut) o("stderr", "(timed out)\n");
  return d.code ?? 1;
}
async function runGoBlock(o) {
  // like an IDE on save: fix the imports, then run
  let src = ta.value;
  const fixed = goFixImports(src);
  if (fixed !== src) { src = fixed; setCode(src); saveActive(); }
  o("info", "$ go run main.go\n\n");
  let d = await goRun([{ path: "main.go", text: src }], { onStatus: (m) => o("info", m + "\n\n") });
  const errs = d.built ? "" : d.buildOutput;
  const unused = [...errs.matchAll(/declared and not used: (\w+)/g)].map((m) => m[1]);
  const other = errs.split("\n").filter((l) => l.trim() && !/declared and not used|^# /.test(l));
  if (unused.length && !other.length) {
    let again = printUnusedGo(src, [...new Set(unused)]);
    if (again) {
      again = goFixImports(again);
      setCode(again);
      active.notes = [...(active.notes || []), `printed <b>${[...new Set(unused)].join(", ")}</b>: Go doesn't compile unused variables`];
      showNotes(active.notes);
      saveActive();
      d = await goRun([{ path: "main.go", text: again }], { onStatus: (m) => o("info", m + "\n\n") });
    }
  }
  return printResult(d, o);
}
async function runRemote(lang, o) {
  const L = LANGS[lang];
  o("info", `$ run main.${L.ext}   (on Compiler Explorer)\n\n`);
  const d = await ceRun(lang, ta.value);
  return printResult(d, o);
}
runBtn.onclick = () => run();

// ======================================================== terminal (simulated shell)
const termRow = $("#p-term"), termInput = $("#p-cmd"), termPrompt = $("#p-prompt");
let shell = null, shellFor = null;
async function ensureShell() {
  const id = book?.id || "scratch";
  if (shell && shellFor === id) return shell;
  const fs = await VFS.open(`book:${id}`);
  shell = new Shell({ fs, runners: { sandbox, goRun, ceRun, goFixImports, goRelay }, onMissingFile: findBookFile });
  shellFor = id;
  await shell.init();
  termPrompt.textContent = shell.prompt();
  return shell;
}
// When a command needs a file that doesn't exist yet (go run hello.go), take the nearest
// earlier example in that language from the book and save it as that file.
async function findBookFile(name, lang) {
  lang ||= Object.entries(LANGS).find(([, L]) => name.endsWith("." + L.ext))?.[0];
  if (!lang || !doc) return null;
  const from = active?.full?.startPage || currentPage;
  for (let n = from; n >= Math.max(1, from - 12); n--) {
    const det = await getDetect(n);
    const blocks = [...det.blocks].reverse();
    for (const b of blocks) {
      if (n === from && active?.full && b.index >= active.full.startIndex) continue;
      if (effectiveLang(b) !== lang) continue;
      if (lang === "go" && !/\bfunc\s+main\s*\(/.test(b.text) && name === "main.go") continue;
      const full = await fullBlock(n, b.index);
      const p = await prepare(full, lang);
      return { text: p.code, where: `p.${full.startPage}` };
    }
  }
  return null;
}
function setTermMode(on) {
  termRow.hidden = !on;
  panel.classList.toggle("term", on);
  if (on && shell) termPrompt.textContent = shell.prompt();
}
function termOut(kind, text) {
  if (text.includes("\x0c")) { clearOut(); text = text.replace(/\x0c/g, ""); if (!text) return; }
  out(kind === "info" ? "info" : kind, text);
}
async function termRun(line) {
  const sh = await ensureShell();
  if (outEl.textContent && !outEl.textContent.endsWith("\n")) out("stdout", "\n");
  out("echo", sh.prompt() + line + "\n");
  if (line.trim()) sh.history.push(line);
  await sh.run(line, termOut);
  termPrompt.textContent = sh.prompt();
  outEl.scrollTop = outEl.scrollHeight;
}
// Book shell blocks mix commands ("$ go run .") and their output: run only the commands.
function shellCommands(text) {
  const ls_ = text.split("\n");
  const prompted = ls_.filter((l) => /^\s*[$%]\s/.test(l));
  const cmds = prompted.length ? prompted.map((l) => l.replace(/^\s*[$%]\s+/, "")) : ls_;
  // join backslash continuations
  const out = [];
  for (const c of cmds) { if (out.length && out[out.length - 1].endsWith("\\")) out[out.length - 1] = out[out.length - 1].slice(0, -1) + c.trim(); else if (c.trim()) out.push(c); }
  return out;
}
async function runShellBlock() {
  if (running) return;
  running = true;
  runBtn.disabled = true;
  saveActive();
  clearOut();
  try { for (const cmd of shellCommands(ta.value)) await termRun(cmd); }
  catch (e) { out("stderr", String(e?.message || e) + "\n"); }
  running = false;
  runBtn.disabled = false;
  termInput.focus();
}
const termHist = { i: -1 };
termInput.addEventListener("keydown", async (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    const line = termInput.value;
    termInput.value = "";
    termHist.i = -1;
    termInput.disabled = true;
    try { await termRun(line); } finally { termInput.disabled = false; termInput.focus(); }
  } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    const h = shell?.history || [];
    if (!h.length) return;
    termHist.i = e.key === "ArrowUp" ? (termHist.i < 0 ? h.length - 1 : Math.max(0, termHist.i - 1)) : termHist.i < 0 ? -1 : termHist.i + 1;
    if (termHist.i >= h.length) termHist.i = -1;
    termInput.value = termHist.i < 0 ? "" : h[termHist.i];
  } else if (e.key === "l" && e.ctrlKey) { e.preventDefault(); clearOut(); }
});
// open a terminal without a book block
async function openTerminal() {
  active = { full: { text: "", startPage: currentPage, startIndex: -1, endPage: currentPage, pages: [], id: "terminal" }, key: "reader:terminal", lang: "shell", code: "", notes: [], edited: true, terminalOnly: true };
  panel.hidden = false;
  panel.classList.add("term-only");
  $("#p-where").textContent = "Terminal";
  langSel.value = "shell";
  setTermMode(true);
  showNotes([]);
  clearOut();
  const sh = await ensureShell();
  out("info", `Simulated terminal for ${book ? "this book" : "your scratch space"} (runs in your browser). Files you make stay here. Type 'help'.\n`);
  termPrompt.textContent = sh.prompt();
  termInput.focus();
  markActive();
}
$("#btn-term").onclick = () => (panel.classList.contains("term-only") && !panel.hidden ? closePanel() : openTerminal());

// ======================================================== navigation, zoom, toc
function goToPage(n, pdfTop = null) {
  n = Math.max(1, Math.min(numPages, n | 0));
  const p = pages[n - 1];
  if (!p) return;
  let y = p.el.offsetTop - 12;
  if (pdfTop !== null) y = p.el.offsetTop + Math.max(0, ((p.h || baseSize.h) - pdfTop) * scale) - 20;
  viewer.scrollTop = y;
  setCurrent(n);
}
function setCurrent(n) {
  if (n === currentPage && $("#page-input").value === String(n)) return;
  currentPage = n;
  $("#page-input").value = n;
  clearTimeout(setCurrent.t);
  setCurrent.t = setTimeout(() => book && DB.patch(book.id, { lastPage: n, openedAt: Date.now() }), 600);
  highlightToc();
}
viewer.addEventListener("scroll", () => {
  if (!pages.length) return;
  cancelAnimationFrame(viewer._raf);
  viewer._raf = requestAnimationFrame(() => {
    const y = viewer.scrollTop + viewer.clientHeight * 0.3;
    let lo = 0, hi = pages.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (pages[mid].el.offsetTop <= y) lo = mid; else hi = mid - 1; }
    setCurrent(lo + 1);
  });
});
$("#page-input").addEventListener("keydown", (e) => { if (e.key === "Enter") { goToPage(parseInt(e.target.value, 10) || 1); viewer.focus(); } });
$("#btn-prev").onclick = () => goToPage(currentPage - 1);
$("#btn-next").onclick = () => goToPage(currentPage + 1);

function zoomTo(z) {
  if (!doc) return;
  const anchor = currentPage;
  const p = pages[anchor - 1];
  const within = p ? (viewer.scrollTop - p.el.offsetTop) / p.el.offsetHeight : 0;
  if (z === "fit") { fit = true; scale = fitScale(); }
  else { fit = false; scale = Math.max(0.4, Math.min(4, z)); }
  gen++;
  for (const pg of pages) { unrender(pg); applySize(pg); }
  if (p) viewer.scrollTop = p.el.offsetTop + within * p.el.offsetHeight;
  updateZoomLabel();
  book && DB.patch(book.id, { fit, scale });
  // re-trigger rendering of what's visible
  observer.disconnect();
  for (const pg of pages) observer.observe(pg.el);
}
function updateZoomLabel() { $("#btn-zoom").textContent = fit ? "Fit" : `${Math.round(scale * 100)}%`; }
$("#btn-zoom-in").onclick = () => zoomTo(scale * 1.15);
$("#btn-zoom-out").onclick = () => zoomTo(scale / 1.15);
$("#btn-zoom").onclick = () => zoomTo("fit");
window.addEventListener("resize", () => { clearTimeout(zoomTo.t); zoomTo.t = setTimeout(() => fit && doc && zoomTo("fit"), 200); });

async function buildToc() {
  const tree = $("#toc-tree");
  tree.textContent = "";
  const outline = await doc.getOutline().catch(() => null);
  const btn = $("#btn-toc");
  btn.disabled = !outline?.length;
  if (!outline?.length) { $("#toc").hidden = true; return; }
  const resolved = [];
  const build = (items, depth) => {
    const ul = document.createElement("ul");
    for (const it of items) {
      const li = document.createElement("li");
      const row = document.createElement("div");
      const tw = document.createElement("span");
      tw.className = "tw";
      tw.textContent = it.items?.length ? "▸" : "";
      const label = document.createElement("span");
      label.textContent = it.title;
      row.append(tw, label);
      li.appendChild(row);
      if (it.items?.length) { li.classList.add("closed"); li.appendChild(build(it.items, depth + 1)); }
      tw.onclick = (e) => { e.stopPropagation(); li.classList.toggle("closed"); tw.textContent = li.classList.contains("closed") ? "▸" : "▾"; };
      row.onclick = () => { if (it.dest) linkService.goToDestination(it.dest); else if (it.url) window.open(it.url, "_blank", "noopener"); };
      if (it.dest) resolved.push((async () => {
        try {
          const d = typeof it.dest === "string" ? await doc.getDestination(it.dest) : it.dest;
          const ref = d?.[0];
          const idx = typeof ref === "object" && ref ? await doc.getPageIndex(ref) : ref;
          li.dataset.page = idx + 1;
        } catch {}
      })());
      ul.appendChild(li);
    }
    return ul;
  };
  tree.appendChild(build(outline, 0));
  $("#toc").hidden = !ls.get("reader:toc", true);
  btn.classList.toggle("on", !$("#toc").hidden);
  await Promise.all(resolved);
  highlightToc();
  if (fit) zoomTo("fit");
}
function highlightToc() {
  const items = [...document.querySelectorAll("#toc-tree li[data-page]")];
  let best = null;
  for (const li of items) if (+li.dataset.page <= currentPage && (!best || +li.dataset.page >= +best.dataset.page)) best = li;
  for (const li of document.querySelectorAll("#toc-tree li.current")) li.classList.remove("current");
  if (!best) return;
  best.classList.add("current");
  // open the chapter that contains the current section
  for (let el = best.parentElement?.closest("li"); el; el = el.parentElement?.closest("li")) {
    if (el.classList.contains("closed")) { el.classList.remove("closed"); const tw = el.querySelector(":scope > div .tw"); if (tw) tw.textContent = "▾"; }
  }
}
$("#btn-toc").onclick = () => {
  const t = $("#toc");
  t.hidden = !t.hidden;
  $("#btn-toc").classList.toggle("on", !t.hidden);
  ls.set("reader:toc", !t.hidden);
  if (fit) zoomTo("fit");
};
// Dark mode: pages are recoloured after rendering (see lib/darkpage.js), so re-render them on toggle.
function setDark(on) {
  dark = on;
  document.body.classList.toggle("dark", on);
  $("#btn-night").classList.toggle("on", on);
  $("#btn-night").title = on ? "Light pages" : "Dark pages";
  ls.set("reader:dark", on);
}
$("#btn-night").onclick = () => {
  setDark(!dark);
  if (!doc) return;
  gen++;
  for (const pg of pages) if (pg.state) unrender(pg);
  observer.disconnect();
  for (const pg of pages) observer.observe(pg.el);
};

// keyboard
document.addEventListener("keydown", (e) => {
  if (e.target === ta || e.target.tagName === "INPUT" || e.target.tagName === "SELECT") { if (e.key === "Escape" && e.target === ta) ta.blur(); return; }
  if ((e.ctrlKey || e.metaKey) && (e.key === "=" || e.key === "+")) { e.preventDefault(); zoomTo(scale * 1.15); }
  else if ((e.ctrlKey || e.metaKey) && e.key === "-") { e.preventDefault(); zoomTo(scale / 1.15); }
  else if ((e.ctrlKey || e.metaKey) && e.key === "0") { e.preventDefault(); zoomTo("fit"); }
  else if (e.key === "Escape" && !panel.hidden) closePanel();
  else if (e.key === "t" && !e.ctrlKey && !e.metaKey && doc) $("#btn-toc").click();
  else if ((e.key === "ArrowRight" || e.key === "n") && doc && !e.ctrlKey) goToPage(currentPage + 1);
  else if ((e.key === "ArrowLeft" || e.key === "p") && doc && !e.ctrlKey) goToPage(currentPage - 1);
});

// ======================================================== opening files
$("#btn-open").onclick = $("#btn-open2").onclick = () => $("#file").click();
$("#file").onchange = (e) => { addFile(e.target.files[0]); e.target.value = ""; };
$("#btn-home").onclick = () => { if (doc) { doc.destroy(); doc = null; } closePanel(); viewer.textContent = ""; showHome(); };
for (const t of [document.body]) {
  t.addEventListener("dragover", (e) => { e.preventDefault(); $("#drop").classList.add("over"); });
  t.addEventListener("dragleave", (e) => { if (e.target === document.body || e.target.id === "drop") $("#drop").classList.remove("over"); });
  t.addEventListener("drop", (e) => { e.preventDefault(); $("#drop").classList.remove("over"); addFile(e.dataTransfer.files[0]); });
}

// ======================================================== start
setDark(ls.get("reader:dark", false));
(async () => {
  const m = location.hash.match(/b=([^&]+)/);
  if (m) {
    const rec = await DB.get(decodeURIComponent(m[1]));
    if (rec) return openBook(rec);
  }
  showHome();
})();
