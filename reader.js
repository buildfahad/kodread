// Kodread — read coding books (PDF, EPUB, Markdown, HTML, text) and run their examples.
import * as pdfjsLib from "./vendor/pdfjs/pdf.min.mjs";
import { detectBlocks, guessLang, replToCode, prepareGo, prepareC, printUnusedGo, continues, joinBlocks, FORMAT_NAMES } from "./lib/bookcode.js";
import { LANGS, RUNNABLE, ceRun, goRun, goFixImports, goRelay, goBrowser, Sandbox } from "./lib/runners.js";
import { VFS } from "./lib/vfs.js";
import { Shell } from "./lib/shell.js";
import { imageRects, recolor, THEMES } from "./lib/darkpage.js";
import { formatOf, openFlow } from "./lib/flowdoc.js";
import { FlowView } from "./lib/flowview.js";
import { SOURCES } from "./lib/discover.js";
import { Narrator, VOICES, hasWebGPU, isPhone } from "./lib/narrator.js";
import { showNote, closeNote, flowNote, FLOW_SKIP_BLOCK, flowSkipText, pdfNotes, pdfMarkerAt, pdfSkipSpans } from "./lib/footnotes.js";
import { pdfCover, imageCover, coverHue } from "./lib/covers.js";
import { anchor, quoteFromRange, wrapRange, unwrap, findAll, findInText } from "./lib/annotate.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;

const $ = (s) => document.querySelector(s);
const mobile = matchMedia("(max-width: 760px)");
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
    const r = indexedDB.open("kodread", 1);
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
let bookCrop = null; // PDF page margins to trim on phones: { x, y, w, h } as fractions of the page
// Page turning: "scroll" (one long column) or "pages" (one page per screen, turned sideways)
let layout = null;
const paged = () => (layout ||= ls.get("kodread:layout", null) || (mobile.matches ? "pages" : "scroll")) === "pages";
let pages = [];                 // { num, el, state, task, w, h }
let baseSize = { w: 612, h: 792 };
let currentPage = 1;
const detectCache = new Map();  // page number -> Promise<{ blocks }>
const langVotes = {};
let bookLang = null;
let codeLines = 0; // runnable lines found so far in this book (Auto code mode)

// Code tools per book: "auto" shows them once real code turns up, "on"/"off" force it.
// Novels and other non-coding books then read as a plain ebook reader.
function codeMode() { return book?.code || "auto"; }
function codeOn() {
  const m = codeMode();
  return m === "on" || (m === "auto" && (codeLines >= 8 || !!bookLang));
}
function applyCodeMode() {
  const on = !book || codeOn();
  document.body.classList.toggle("code-off", !on);
  if (!on && !panel.hidden) closePanel();
  for (const b of document.querySelectorAll("[data-code-btn]")) b.classList.toggle("on", b.dataset.codeBtn === codeMode());
  const hint = $("#set-code-hint");
  if (hint) hint.textContent = codeMode() !== "auto" ? (codeMode() === "on" ? "Run buttons and the terminal are always shown." : "Reading only: no Run buttons or terminal.")
    : codeOn() ? `Found ${bookLang ? (LANG_NAME[bookLang] || bookLang) + " " : ""}code, so Run buttons are shown.` : "No code found yet, so this reads as a plain book.";
}
let observer = null;
let theme = "light";            // light | sepia | dark
let kind = null;                // "pdf" | "flow"
let flow = null;                // FlowView for EPUB / Markdown / HTML / text

const viewer = $("#viewer");
for (const [id, L] of Object.entries(LANGS)) LANG_NAME[id] = L.name;
Object.assign(LANG_NAME, FORMAT_NAMES, { php: "PHP" });
// language menu: everything we can run, then plain text
{
  const sel = $("#p-lang");
  sel.textContent = "";
  for (const [id, L] of Object.entries(LANGS).sort((a, b) => a[1].name.localeCompare(b[1].name))) sel.add(new Option(L.name, id));
  sel.add(new Option("Shell (terminal)", "shell"));
  sel.add(new Option("Text (don't run)", "text"));
}

// ======================================================== library / opening
// The home screen: Library (your books) and Discover (free books online).
let homeView = "library";
async function showHome() {
  document.body.classList.add("no-book");
  document.body.classList.remove("code-off", "is-flow", "chrome-hidden");
  $("#home").hidden = false;
  $("#book-title").textContent = "";
  document.title = "Kodread";
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  setHomeView(homeView);
  await renderLibrary();
}
function setHomeView(v) {
  homeView = v;
  for (const b of document.querySelectorAll("[data-view]")) b.classList.toggle("on", b.dataset.view === v);
  $("#v-library").hidden = v !== "library";
  $("#v-discover").hidden = v !== "discover";
  if (v === "discover" && !discover.loaded) discoverSearch(true);
  $("#home").scrollTop = 0;
}
for (const b of document.querySelectorAll("[data-view]")) b.onclick = () => setHomeView(b.dataset.view);
for (const a of document.querySelectorAll("[data-goto]")) a.onclick = () => setHomeView(a.dataset.goto);

const libState = { q: "", sort: ls.get("kodread:libSort", "recent"), f: "all" };
$("#lib-sort").value = libState.sort;
$("#lib-sort").onchange = (e) => { libState.sort = e.target.value; ls.set("kodread:libSort", libState.sort); renderLibrary(); };
$("#lib-q").oninput = (e) => { libState.q = e.target.value.trim().toLowerCase(); renderLibrary(); };
for (const b of document.querySelectorAll("#lib-filter button")) b.onclick = () => {
  libState.f = b.dataset.f;
  for (const x of document.querySelectorAll("#lib-filter button")) x.classList.toggle("on", x === b);
  renderLibrary();
};
const progressOf = (b) => (b.progress != null ? b.progress : b.numPages ? ((b.lastPage || 1) - 1) / Math.max(1, b.numPages - 1) : 0);

let libTurn = 0;
async function renderLibrary() {
  const turn = ++libTurn;
  const all = await DB.list();
  if (turn !== libTurn) return; // a newer render is on its way
  const shelf = $("#shelf");
  shelf.textContent = "";
  $("#drop").classList.toggle("big", !all.length);
  $("#lib-filter").hidden = $("#lib-q").parentElement.hidden = !all.length;
  let books = all.filter((b) => {
    const p = progressOf(b);
    if (libState.f === "reading" && !(p > 0.005 && p < 0.97)) return false;
    if (libState.f === "new" && p > 0.005) return false;
    if (libState.f === "done" && p < 0.97) return false;
    if (libState.f === "code" && !(b.lang || b.code === "on")) return false;
    return !libState.q || `${b.title || ""} ${b.author || ""} ${b.name}`.toLowerCase().includes(libState.q);
  });
  const by = {
    recent: (a, b) => (b.openedAt || b.addedAt || 0) - (a.openedAt || a.addedAt || 0),
    added: (a, b) => (b.addedAt || 0) - (a.addedAt || 0),
    title: (a, b) => (a.title || a.name).localeCompare(b.title || b.name),
    progress: (a, b) => progressOf(b) - progressOf(a),
  }[libState.sort];
  books.sort(by);
  if (all.length && !books.length) shelf.innerHTML = `<p class="muted-line">No books match.</p>`;
  for (const b of books) shelf.appendChild(bookCard(b));
}

function coverEl(b) {
  const c = document.createElement("div");
  c.className = "cover";
  if (b.cover) {
    const img = document.createElement("img");
    img.src = b.cover; img.alt = ""; img.loading = "lazy";
    if (b.coverRemote) img.referrerPolicy = "no-referrer";
    img.onerror = () => { img.remove(); c.classList.add("gen"); };
    c.appendChild(img);
  } else c.classList.add("gen");
  const hue = coverHue(b.title || b.name);
  c.style.setProperty("--h", hue);
  const t = document.createElement("div");
  t.className = "gen-t";
  t.innerHTML = "<b></b><span></span>";
  t.firstChild.textContent = b.title || b.name;
  t.lastChild.textContent = b.author || "";
  c.appendChild(t);
  return c;
}

function bookCard(b) {
  const el = document.createElement("div");
  el.className = "card";
  el.tabIndex = 0;
  const pct = Math.round(progressOf(b) * 100);
  el.appendChild(coverEl(b));
  const fmt = (formatOf(b.name) || "").toUpperCase();
  const info = document.createElement("div");
  info.className = "info";
  info.innerHTML = `<b></b><span class="au"></span><div class="bar2"><i style="width:${pct}%"></i></div><span class="meta"></span>`;
  info.querySelector("b").textContent = b.title || b.name;
  info.querySelector(".au").textContent = b.author || "";
  info.querySelector(".meta").textContent = `${pct ? pct + "%" : "New"} · ${fmt === "MARKDOWN" ? "MD" : fmt}${b.lang ? " · " + (LANG_NAME[b.lang] || b.lang) : ""}`;
  el.appendChild(info);
  const del = document.createElement("button");
  del.className = "del";
  del.title = "Remove from library";
  del.textContent = "✕";
  del.onclick = async (e) => {
    e.stopPropagation();
    if (el.dataset.armed) { await DB.del(b.id); renderLibrary(); return; }
    el.dataset.armed = "1"; del.textContent = "Remove?";
    setTimeout(() => { delete el.dataset.armed; del.textContent = "✕"; }, 2500);
  };
  el.appendChild(del);
  el.onclick = async () => openBook(await DB.get(b.id), { push: true });
  el.onkeydown = (e) => { if (e.key === "Enter") el.click(); };
  return el;
}

// ---------- Discover: free books from Standard Ebooks and the Internet Archive
const discover = { src: ls.get("kodread:discSrc", "se"), q: "", page: 1, loaded: false, busy: false };
{
  const box = $("#disc-src");
  for (const s of SOURCES) {
    const b = document.createElement("button");
    b.dataset.src = s.id;
    b.textContent = s.name;
    b.onclick = () => { discover.src = s.id; ls.set("kodread:discSrc", s.id); discoverSearch(true); };
    box.appendChild(b);
  }
}
$("#disc-form").onsubmit = (e) => { e.preventDefault(); discover.q = $("#disc-q").value.trim(); discoverSearch(true); $("#disc-q").blur(); };
$("#disc-more").onclick = () => { discover.page++; discoverSearch(false); };

async function discoverSearch(fresh) {
  const src = SOURCES.find((s) => s.id === discover.src) || SOURCES[0];
  for (const b of document.querySelectorAll("#disc-src button")) b.classList.toggle("on", b.dataset.src === src.id);
  $("#disc-blurb").textContent = src.blurb;
  if (fresh) { discover.page = 1; $("#disc-grid").textContent = ""; }
  discover.loaded = true;
  const status = $("#disc-status");
  if (!navigator.onLine) { status.textContent = "You're offline. Discover needs the internet; your library works offline."; return; }
  status.textContent = fresh ? (discover.q ? "Searching…" : "Loading popular books…") : "Loading…";
  $("#disc-more").hidden = true;
  const myTurn = (discover.turn = (discover.turn || 0) + 1);
  try {
    const { items, more } = await src.search(discover.q, discover.page);
    const have = new Set((await DB.list()).map((b) => b.srcId).filter(Boolean));
    if (myTurn !== discover.turn) return;
    status.textContent = items.length || !fresh ? (discover.q ? "" : src.id === "se" ? "Most popular. Search for anything else." : "Most downloaded from Project Gutenberg's collection. Search for anything else.") : "Nothing found.";
    if (fresh) $("#disc-grid").textContent = "";
    for (const it of items) $("#disc-grid").appendChild(discoverCard(src, it, have.has(`${src.id}:${it.id}`)));
    $("#disc-more").hidden = !more;
  } catch (e) {
    if (myTurn === discover.turn) status.textContent = `Couldn't reach ${src.name}: ${e.message}`;
  }
}

function discoverCard(src, it, have) {
  const el = document.createElement("div");
  el.className = "card disc";
  el.appendChild(coverEl({ title: it.title, author: it.author, cover: it.cover, coverRemote: true }));
  const info = document.createElement("div");
  info.className = "info";
  info.innerHTML = `<b></b><span class="au"></span><div class="acts"><button class="get primary"></button><a class="ext" target="_blank" rel="noopener noreferrer">site ↗</a></div>`;
  info.querySelector("b").textContent = it.title;
  info.querySelector(".au").textContent = [it.author, it.year].filter(Boolean).join(" · ");
  info.querySelector(".ext").href = it.page;
  const get = info.querySelector(".get");
  get.textContent = have ? "Open" : "Add";
  get.onclick = async (e) => {
    e.stopPropagation();
    if (get.disabled) return;
    const srcId = `${src.id}:${it.id}`;
    const existing = (await DB.list()).find((b) => b.srcId === srcId);
    if (existing) return openBook(await DB.get(existing.id), { push: true });
    get.disabled = true;
    get.textContent = "0%";
    try {
      const f = await src.download(it, (p, n) => (get.textContent = p != null ? Math.round(p * 100) + "%" : (n / 1048576).toFixed(1) + " MB"), goRelay.url);
      const rec = { id: `${f.name}|${f.data.byteLength}`, name: f.name, size: f.data.byteLength, data: f.data, addedAt: Date.now(), lastPage: 1, title: f.title, author: f.author, srcId, srcPage: it.page };
      // the cover stays a link (these image servers don't allow copying); the offline cache keeps the image
      if (it.cover) { rec.cover = it.cover; rec.coverRemote = true; }
      await DB.put(rec);
      get.textContent = "Open";
      if (f.ocr) toast("This is the archive's text copy (scanned, so a few words may be off).", 4500);
      openBook(rec, { push: true });
    } catch (err) {
      get.textContent = "Add";
      toast(err.message, 7000);
    } finally { get.disabled = false; }
  };
  el.appendChild(info);
  el.onclick = () => get.click();
  return el;
}
async function addFile(file) {
  if (!file) return;
  const fmt = formatOf(file.name) || (file.type === "application/pdf" ? "pdf" : file.type === "application/epub+zip" ? "epub" : null);
  if (fmt === "kindle") return toast("Kindle files (MOBI/AZW) can't be read in a browser. Convert to EPUB first, e.g. with Calibre: ebook-convert book.azw3 book.epub", 7000);
  if (!fmt) return toast("Kodread opens PDF, EPUB, Markdown, HTML and text files.", 4000);
  const data = await file.arrayBuffer();
  const id = `${file.name}|${file.size}`;
  const existing = await DB.get(id);
  const rec = existing ? { ...existing, data } : { id, name: file.name, size: file.size, data, addedAt: Date.now(), lastPage: 1 };
  await DB.put(rec);
  openBook(rec, { push: true });
}

async function openBook(rec, { push = false } = {}) {
  if (!rec) return showHome();
  const hash = `#b=${encodeURIComponent(rec.id)}`;
  if (location.hash !== hash) history[push ? "pushState" : "replaceState"]({ book: rec.id, fromHome: push }, "", hash);
  closePanel();
  if (doc) { await doc.destroy().catch(() => {}); doc = null; }
  observer?.disconnect();
  viewer.textContent = "";
  viewer.classList.remove("flow");
  pages = [];
  flow = null;
  detectCache.clear();
  for (const k in langVotes) delete langVotes[k];
  bookLang = rec.lang || null;
  codeLines = 0;
  book = rec;
  applyCodeMode();
  book.bookmarks ||= [];
  book.highlights ||= [];
  $("#home").hidden = true;
  document.body.classList.remove("no-book");
  $("#book-title").textContent = rec.title || rec.name;
  kind = (formatOf(rec.name) || "pdf") === "pdf" ? "pdf" : "flow";
  document.body.classList.toggle("is-flow", kind === "flow");
  renderSidebarLists();
  if (kind === "flow") return openFlowBook(rec);

  doc = await pdfjsLib.getDocument({ data: new Uint8Array(rec.data.slice(0)), isEvalSupported: false }).promise;
  numPages = doc.numPages;
  const meta = await doc.getMetadata().catch(() => null);
  const title = (meta?.info?.Title || "").trim() || rec.name.replace(/\.pdf$/i, "");
  $("#book-title").textContent = title;
  document.title = `${title} · Kodread`;
  $("#page-count").textContent = `/ ${numPages}`;
  DB.patch(rec.id, { title, numPages, openedAt: Date.now() });

  if (!rec.cover) pdfCover(doc).then((c) => c && DB.patch(rec.id, { cover: c }));
  const first = await doc.getPage(1);
  const vp = first.getViewport({ scale: 1 });
  baseSize = { w: vp.width, h: vp.height };
  fit = rec.fit ?? true;
  bookCrop = rec.crop?.v === 1 ? rec.crop.box : null;
  scale = fit ? fitScale() : rec.scale || 1;
  buildPages();
  if (!rec.crop) detectCrop().then((box) => { if (book?.id !== rec.id) return; DB.patch(rec.id, { crop: { v: 1, box } }); bookCrop = box; if (box && mobile.matches) zoomTo(fit ? "fit" : scale); });
  buildToc();
  goToPage(rec.lastPage || 1);
}

// ======================================================== pages
function fitScale() {
  const c = crop();
  const avail = viewer.clientWidth - (mobile.matches ? 0 : 90);
  let s = avail / (baseSize.w * (c ? c.w : 1));
  // pages: the whole page fits on the screen
  if (paged()) s = Math.min(s, (viewer.clientHeight - (mobile.matches ? 0 : 24)) / (baseSize.h * (c ? c.h : 1)));
  return Math.max(0.3, Math.min(2.2, s));
}
// On phones the page's own white margins are trimmed away, so the text fills the screen.
const crop = () => (mobile.matches && kind === "pdf" ? bookCrop : null);
// The book's text area: the union of what's printed on a few sample pages
async function detectCrop() {
  const n = numPages, x = [1, 0], y = [1, 0];
  let got = 0;
  for (const num of new Set([0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((f) => Math.max(1, Math.min(n, Math.round(n * f)))))) {
    try {
      const page = await doc.getPage(num);
      const vp = page.getViewport({ scale: 240 / page.getViewport({ scale: 1 }).width });
      const c = document.createElement("canvas");
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let a = c.width, b = c.height, e = -1, f = -1;
      for (let j = 0; j < c.height; j++) for (let i = 0; i < c.width; i++) {
        const k = (j * c.width + i) * 4;
        if (d[k] + d[k + 1] + d[k + 2] < 660) { if (i < a) a = i; if (i > e) e = i; if (j < b) b = j; if (j > f) f = j; }
      }
      if (e < 0) continue;
      got++;
      x[0] = Math.min(x[0], a / c.width); x[1] = Math.max(x[1], (e + 1) / c.width);
      y[0] = Math.min(y[0], b / c.height); y[1] = Math.max(y[1], (f + 1) / c.height);
    } catch {}
  }
  if (!got) return null;
  const px = 0.025, py = 0.02;
  const box = { x: Math.max(0, x[0] - px), y: Math.max(0, y[0] - py) };
  box.w = Math.min(1, x[1] + px) - box.x;
  box.h = Math.min(1, y[1] + py) - box.y;
  return box.w < 0.95 || box.h < 0.95 ? box : null;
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
  const c = crop();
  // pages: each page sits centred in a screen-high slot
  p.pad = paged() ? Math.max(0, (viewer.clientHeight - (c ? c.h : 1) * h) / 2) : 0;
  if (c) {
    const left = Math.max(0, (viewer.clientWidth - c.w * w) / 2) - c.x * w;
    p.el.style.margin = `${-c.y * h + p.pad}px 0 ${-(1 - c.y - c.h) * h + (paged() ? p.pad : 4)}px ${left}px`;
    p.el.style.clipPath = `inset(${c.y * h}px ${(1 - c.x - c.w) * w}px ${(1 - c.y - c.h) * h}px ${c.x * w}px)`;
  } else {
    p.el.style.margin = paged() ? `${p.pad}px auto` : "";
    p.el.style.clipPath = "";
  }
  viewer.classList.toggle("cropped", !!c && fit);
  viewer.classList.toggle("fitted", fit);
}
// where a page's visible part starts in the viewer, and where its slot (screen) starts
function pageTop(p) { const c = crop(); return p.el.offsetTop + (c ? c.y * (p.h || baseSize.h) * scale : 0); }
function slotTop(p) { return pageTop(p) - (p.pad || 0); }
function applyLayout() {
  viewer.classList.toggle("paged", paged());
  for (const b of document.querySelectorAll("[data-layout-btn]")) b.classList.toggle("on", b.dataset.layoutBtn === (paged() ? "pages" : "scroll"));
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
    // Text sharpness renders PDF pages at a higher resolution (capped so huge pages stay within canvas limits)
    const boost = [1, 1.5, 2][sharpness] || 1;
    const dpr = Math.min((window.devicePixelRatio || 1) * boost, 4, Math.sqrt(16e6 / (vp.width * vp.height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    canvas.style.width = `${vp.width}px`;
    canvas.style.height = `${vp.height}px`;
    if (theme !== "light") canvas.style.visibility = "hidden"; // shown once recoloured: no white flash
    p.el.appendChild(canvas);
    p.task = page.render({ canvasContext: canvas.getContext("2d"), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null, annotationMode: pdfjsLib.AnnotationMode.ENABLE });
    await p.task.promise;
    p.task = null;
    if (g !== gen || p.state !== "rendering") return;
    if (theme !== "light") {
      try { recolor(canvas, await imageRects(page, vp, dpr, pdfjsLib.OPS), THEMES[theme]); }
      catch (e) { console.warn("[kodread] dark mode", p.num, e); }
      if (g !== gen || p.state !== "rendering") return;
      canvas.style.visibility = "";
    }

    const tdiv = document.createElement("div");
    tdiv.className = "textLayer";
    p.el.appendChild(tdiv);
    await new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent({ includeMarkedContent: true, disableNormalization: true }), container: tdiv, viewport: vp }).render();
    drawPdfHighlights(p);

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
    if (document.body.classList.contains("narrating")) narrator.rebind(p.el);
  } catch (e) {
    if (e?.name === "RenderingCancelledException") return;
    console.warn("[kodread] page", p.num, e);
    p.state = null;
  }
}

// ======================================================== code blocks
function getDetect(num) {
  if (!detectCache.has(num)) {
    detectCache.set(num, doc.getPage(num).then(detectBlocks).then((det) => {
      for (const b of det.blocks) if (RUNNABLE.has(b.lang)) { langVotes[b.lang] = (langVotes[b.lang] || 0) + b.lineCount; codeLines += b.lineCount; }
      const top = Object.entries(langVotes).sort((a, b) => b[1] - a[1])[0];
      if (top && top[1] >= 20 && top[0] !== bookLang) { bookLang = top[0]; DB.patch(book.id, { lang: bookLang }); }
      if (!document.body.classList.contains("code-off") !== codeOn()) applyCodeMode();
      return det;
    }).catch((e) => { console.warn("[kodread] detect", num, e); return { blocks: [] }; }));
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

// Code blocks in reading order, grouped into listings: pieces split by a page break or by a
// paragraph of explanation are joined back together (see continues() in lib/bookcode.js).
async function listingsAround(fromPage, toPage) {
  fromPage = Math.max(1, fromPage); toPage = Math.min(numPages, toPage);
  const listings = [];
  for (let n = fromPage; n <= toPage; n++) {
    const det = await getDetect(n);
    for (const b of det.blocks) {
      const piece = { ...b, page: n, lastOnPage: b.index === det.blocks.length - 1, lang: b.repl ? "python" : effectiveLang(b) };
      const prev = listings[listings.length - 1];
      if (prev) {
        const last = prev.parts[prev.parts.length - 1];
        const pageBreak = last.page === n - 1 && last.atBottom && last.lastOnPage && b.index === 0 && b.atTop;
        const near = n === last.page || n === last.page + 1;
        const a = { text: prev.text, lang: prev.lang, indent: prev.indent };
        if ((pageBreak && continues(a, piece)) || (!pageBreak && near && continues(a, piece, { gap: true }))) {
          prev.text = joinBlocks(a, piece).text;
          prev.parts.push({ page: n, index: b.index, atBottom: b.atBottom, lastOnPage: piece.lastOnPage });
          if (!pageBreak) prev.acrossText = true;
          continue;
        }
      }
      listings.push({ text: b.text, lang: piece.lang, repl: !!b.repl, indent: b.indent, parts: [{ page: n, index: b.index, atBottom: b.atBottom, lastOnPage: piece.lastOnPage }] });
    }
  }
  return listings;
}
const hasPart = (l, page, index) => l.parts.some((p) => p.page === page && p.index === index);

// A block plus the rest of its listing.
async function fullBlock(num, index) {
  const listings = await listingsAround(num - 3, num + 3);
  const l = listings.find((x) => hasPart(x, num, index)) || { text: (await getDetect(num)).blocks[index].text, parts: [{ page: num, index }], lang: "text" };
  const g = l.repl ? { lang: "python", repl: true } : guessLang(l.text, bookLang);
  const first = l.parts[0], last = l.parts[l.parts.length - 1];
  return {
    text: l.text, parts: l.parts, acrossText: !!l.acrossText,
    startPage: first.page, startIndex: first.index, endPage: last.page,
    pages: [...new Set(l.parts.map((p) => p.page))],
    lang: g.lang, repl: !!g.repl, id: `${first.page}:${first.index}`,
  };
}

// Nearby listings for pulling in definitions.
async function contextFor(full, lang) {
  const seq = await listingsAround(full.startPage - 10, full.endPage + 3);
  const i = seq.findIndex((l) => hasPart(l, full.startPage, full.startIndex));
  const where = (l) => `p.${l.parts[0].page}`;
  const pick = (arr) => arr.filter((l) => guessLang(l.text, bookLang).lang === lang).map((l) => ({ text: l.text, where: where(l) }));
  return { before: pick(seq.slice(Math.max(0, i - 14), Math.max(0, i))).reverse(), after: pick(seq.slice(i + 1, i + 4)) };
}

// ======================================================== code panel
const panel = $("#panel"), ta = $("#panel .ta"), hl = $("#panel .hl"), gutter = $("#panel .gutter"), activeLine = $("#panel .active");
const consoleEl = $("#p-console");
const outEl = $("#p-out"), notesEl = $("#p-notes"), langSel = $("#p-lang"), runBtn = $("#p-run"), stopBtn = $("#p-stop");
let active = null; // { full, lang, repl, code, notes, key }

KodreadEditor.bindKeys(ta, { getLang: () => active?.lang || "text", onRun: () => run(), onSave: () => saveActive(), stopPropagation: false });

function paint() {
  hl.innerHTML = KodreadEditor.highlight(ta.value, active?.lang || "text");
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
  if (!active || !book || active.terminalOnly || active.viewingOriginal) return;
  const { code, lang, repl, notes } = active;
  ls.set(active.key, { code, lang, repl, notes, at: Date.now() });
}

function out(kind, text) {
  const s = document.createElement("span");
  s.className = kind;
  s.textContent = text;
  outEl.appendChild(s);
  consoleEl.scrollTop = consoleEl.scrollHeight;
}
const clearOut = () => (outEl.textContent = "");

function showNotes(notes, extra = "") {
  if (extra) { notesEl.textContent = extra; notesEl.classList.add("show"); if (!notes?.length) return; notesEl.append(" "); }
  const html = notes?.length ? "To make it runnable, Kodread " + notes.join("; ") + "." : "";
  if (extra) notesEl.insertAdjacentHTML("beforeend", html); else notesEl.innerHTML = html;
  notesEl.classList.toggle("show", !!notes?.length || !!extra);
}

async function prepare(full, lang) {
  if (lang === "go") {
    const p = prepareGo(full.text, full.flow ? flow.contextFor(full, "go") : await contextFor(full, "go"));
    const withImports = goFixImports(p.code);
    const paths = (src) => [...src.matchAll(/^import\s*(?:\(([\s\S]*?)\)|((?:\w+\s+)?"[^"]+"))/gm)].flatMap((m) => [...(m[1] ?? m[2]).matchAll(/"([^"]+)"/g)].map((q) => q[1]));
    const before = new Set(paths(p.code));
    if (paths(withImports).some((x) => !before.has(x))) p.notes.push("added the <b>imports</b>");
    p.code = withImports;
    return p;
  }
  if (lang === "c") return prepareC(full.text);
  if (lang === "python" && full.repl) return { code: replToCode(full.text), notes: ["removed the <b>&gt;&gt;&gt;</b> prompts and printed results; it runs like the interactive prompt"] };
  return { code: full.text.replace(/\s+$/, "") + "\n", notes: [] };
}

async function openBlock(num, index, autoRun = false) {
  return openFull(await fullBlock(num, index), autoRun);
}
async function openFull(full, autoRun = false) {
  const key = storeKey(full);
  const saved = ls.get(key, null);
  let lang = saved?.lang || (full.lang === "text" || full.lang === "shell" ? full.lang : full.lang);
  active = { full, key, lang, repl: saved?.repl ?? full.repl, code: "", notes: [], edited: !!saved };
  panel.classList.remove("term-only");
  panel.hidden = false;
  document.body.classList.add("panel-open");
  lastFull = full;
  layerOpened("panel");
  $("#p-where").textContent = whereOf(full);
  langSel.value = LANG_NAME[lang] ? lang : "text";
  setTermMode(lang === "shell");
  leaveOriginal();
  updateFileTab();
  ensureShell().then(() => { if (!outEl.textContent) termIntro(); });
  if (saved) { active.notes = saved.notes || []; setCode(saved.code, false); showNotes(active.notes, "Your edited version (\"reset\" brings back the book's code)."); }
  else {
    setCode(full.text, false);
    if (RUNNABLE.has(lang)) {
      showNotes([], "Preparing…");
      const p = await prepare(full, lang);
      if (active?.full !== full) return;
      if (full.parts.length > 1) p.notes.unshift(`joined the ${full.parts.length} parts of this listing${full.flow ? "" : ` (${[...new Set(full.parts.map((x) => "p." + x.page))].join(", ")})`}${full.acrossText ? ", skipping the text between them" : ""}`);
      active.notes = p.notes;
      setCode(p.code, false);
      showNotes(p.notes);
    } else if (lang === "shell") {
      showNotes([], "Terminal commands: ▶ Run types them into the terminal below.");
      await ensureShell();
    } else {
      showNotes([], "This block doesn't look like code (often it's program output). Pick a language above to run it.");
    }
  }
  runBtn.disabled = !CAN_RUN(langSel.value);
  ta.scrollTop = 0;
  markActive();
  ls.set("reader:panel", true);
  if (autoRun && CAN_RUN(langSel.value)) run();
}
const whereOf = (full) => (full.flow ? full.where : `Page ${full.startPage}${full.endPage !== full.startPage ? "–" + full.endPage : ""}`);
function markActive() {
  if (kind === "flow") return flow?.markActive(active?.full);
  for (const el of viewer.querySelectorAll(".cblock.active")) el.classList.remove("active");
  if (!active?.full?.parts) return;
  for (const { page, index } of active.full.parts) pages[page - 1]?.el.querySelector(`.cblock[data-index="${index}"]`)?.classList.add("active");
}
function closePanel() {
  layerClosed("panel");
  panel.hidden = true;
  panel.classList.remove("term-only");
  document.body.classList.remove("panel-open");
  active = null;
  markActive();
}
$("#p-close").onclick = closePanel;
langSel.onchange = async () => {
  if (!active) return;
  leaveOriginal();
  const lang = langSel.value;
  setTimeout(updateFileTab);
  active.lang = lang;
  runBtn.disabled = !CAN_RUN(lang);
  setTermMode(lang === "shell");
  if (lang === "shell") await ensureShell();
  if (!active.edited && RUNNABLE.has(lang) && !active.terminalOnly) {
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
  if (active.full.flow) return openFull(flow.fullBlock(active.full.id));
  const { startPage, startIndex } = active.full;
  openBlock(startPage, startIndex);
};
$("#p-copy").onclick = () => navigator.clipboard.writeText(ta.value).then(() => toast("Copied"), () => toast("Couldn't copy"));
$("#p-clear").onclick = clearOut;
// "book version" shows the code as printed in the editor, read-only; click again to go back
function leaveOriginal() {
  if (!active?.viewingOriginal) return;
  const back = active.backup;
  active.viewingOriginal = false;
  ta.readOnly = false;
  panel.classList.remove("viewing-original");
  $("#p-original").textContent = "book version";
  setCode(back, false);
  runBtn.disabled = !CAN_RUN(langSel.value);
}
$("#p-original").onclick = () => {
  if (!active || active.terminalOnly) return;
  if (active.viewingOriginal) return leaveOriginal();
  active.backup = ta.value;
  active.viewingOriginal = true;
  ta.value = active.full.text;
  paint();
  ta.readOnly = true;
  panel.classList.add("viewing-original");
  $("#p-original").textContent = "back to your code";
  runBtn.disabled = true;
};

// drag the line between editor and terminal (remembered)
{
  const split = $("#panel .p-split"), ed = $("#panel .ed");
  const apply = (h) => { if (h) ed.style.flex = `0 0 ${Math.round(h)}px`; };
  apply(ls.get("reader:edH", null));
  split.addEventListener("pointerdown", (e) => {
    split.setPointerCapture(e.pointerId);
    const top = ed.getBoundingClientRect().top;
    const move = (ev) => apply(Math.max(80, Math.min(panel.getBoundingClientRect().bottom - 140, ev.clientY - top)));
    const up = () => { split.removeEventListener("pointermove", move); split.removeEventListener("pointerup", up); ls.set("reader:edH", ed.getBoundingClientRect().height); };
    split.addEventListener("pointermove", move);
    split.addEventListener("pointerup", up);
  });
}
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
// The sandbox page is built from sandbox.js fetched here (so the offline cache serves it):
// a sandboxed iframe has an opaque origin, which service workers don't serve.
{
  const f = $("#sandbox");
  fetch("sandbox.js", { cache: "no-cache" }).then((r) => (r.ok ? r.text() : Promise.reject()))
    .then((src) => { f.srcdoc = `<!doctype html><meta charset="utf-8"><script>${src.replace(/<\/script/gi, "<\\/script")}<\/script>`; })
    .catch(() => { f.src = "sandbox.html"; });
}
const sandbox = new Sandbox($("#sandbox"));
goBrowser.sandbox = sandbox;
stopBtn.onclick = () => sandbox.reset();

// Each example gets its own folder in the book's workspace; Run saves the editor there and
// runs it like you'd type it, so the terminal keeps the whole history (VS Code style).
const RUN_CMD = {
  go: "go run main.go", python: "python3 main.py", javascript: "node main.js", typescript: "tsx main.ts", sql: "sqlite3 < main.sql",
  c: "gcc main.c -o main && ./main", cpp: "g++ main.cpp -o main && ./main", rust: "rustc main.rs && ./main", java: "java Main.java",
  kotlin: "kotlin main.kt", csharp: "dotnet run", swift: "swift main.swift", zig: "zig run main.zig", haskell: "runghc main.hs",
  ruby: "ruby main.rb", dart: "dart run main.dart", scala: "scala main.scala", ocaml: "ocaml main.ml", lua: "lua main.lua",
  perl: "perl main.pl", julia: "julia main.jl", d: "rdmd main.d", fortran: "gfortran main.f90 -o main && ./main",
  pascal: "fpc main.pas && ./main", crystal: "crystal run main.cr",
};
const fileFor = (lang) => (lang === "java" ? "Main.java" : `main.${LANGS[lang]?.ext || "txt"}`);
function exampleDir(full) {
  const slug = full.flow ? full.id.replace(/[^\w-]+/g, "-") : `p${full.startPage}-${full.startIndex}`;
  return `/home/reader/examples/${slug}`;
}
function updateFileTab() {
  const lang = langSel.value;
  $("#p-file").textContent = active?.terminalOnly ? "terminal" : lang === "shell" ? "commands.sh" : RUNNABLE.has(lang) ? fileFor(lang) : "book.txt";
}

let running = false;
async function run() {
  if (running || !active || active.viewingOriginal) return;
  const lang = langSel.value;
  if (lang === "shell") return runShellBlock();
  if (!RUNNABLE.has(lang)) { showNotes([], "Pick a language above to run this block."); return; }
  running = true;
  runBtn.disabled = true;
  saveActive();
  const sh = await ensureShell();
  const dir = exampleDir(active.full), file = fileFor(lang);
  const remote = !LANGS[lang].local;
  stopBtn.hidden = remote;
  let code = 1;
  try {
    if (lang === "go") { const fixed = goFixImports(ta.value); if (fixed !== ta.value) { setCode(fixed); saveActive(); } }
    await sh.fs.mkdir(dir, { recursive: true });
    await sh.fs.writeFile(`${dir}/${file}`, ta.value);
    sh.cwd = dir; sh.env.PWD = dir;
    await sh.fs.writeFile("/home/reader/.kodread_cwd", dir);
    termEcho(sh, RUN_CMD[lang] || `run ${file}`);
    busy(true);
    if (lang === "go") code = await runGoBlock(termOut, sh, dir);
    else if (remote) code = await runRemote(lang, termOut);
    else {
      const m = await sandbox.run({ lang, files: { [file]: ta.value }, order: [file], tests: [], submit: false, stdin: "", repl: lang === "python" && active.repl }, termOut);
      code = m.text;
    }
  } catch (e) {
    out("stderr", String(e?.message || e) + "\n");
  }
  ensureNewline();
  if (code === "killed") out("bad", "■ stopped\n");
  else if (String(code) !== "0") out("bad", `exit status ${code}\n`); // like go run; success prints nothing
  sh.last = code === "killed" ? 130 : Number(code) || 0;
  termPrompt.textContent = sh.prompt();
  updateCwd();
  busy(false);
  running = false;
  runBtn.disabled = false;
  stopBtn.hidden = true;
}

function printResult(d, o) {
  if (!d.built) { o("stderr", (d.buildOutput || "build failed").trim() + "\n"); return 1; }
  if (d.buildOutput?.trim()) o("stderr", d.buildOutput.trim() + "\n");
  if (d.stdout) o("stdout", d.stdout.endsWith("\n") ? d.stdout : d.stdout + "\n");
  if (d.stderr) o("stderr", d.stderr.endsWith("\n") ? d.stderr : d.stderr + "\n");
  if (d.timedOut) o("stderr", "(timed out)\n");
  return d.code ?? 1;
}
async function runGoBlock(o, sh, dir) {
  let src = ta.value;
  const status = (m) => o("info", `(${m.replace(/^Compiling on/, "compiling on")})\n`);
  let d = await goRun([{ path: "main.go", text: src }], { onStatus: status });
  const errs = d.built ? "" : d.buildOutput;
  const unused = [...errs.matchAll(/declared and not used: (\w+)/g)].map((m) => m[1]);
  const other = errs.split("\n").filter((l) => l.trim() && !/declared and not used|^# /.test(l));
  if (unused.length && !other.length) {
    let again = printUnusedGo(src, [...new Set(unused)]);
    if (again) {
      again = goFixImports(again);
      setCode(again);
      if (sh) await sh.fs.writeFile(`${dir}/main.go`, again);
      active.notes = [...(active.notes || []), `printed <b>${[...new Set(unused)].join(", ")}</b>: Go doesn't compile unused variables`];
      showNotes(active.notes);
      saveActive();
      o("info", `(printed ${[...new Set(unused)].join(", ")} so it compiles: Go rejects unused variables)\n`);
      d = await goRun([{ path: "main.go", text: again }], { onStatus: status });
    }
  }
  return printResult(d, o);
}
async function runRemote(lang, o) {
  o("info", "(compiling on Compiler Explorer…)\n");
  const d = await ceRun(lang, ta.value);
  return printResult(d, o);
}
runBtn.onclick = () => run();

// ======================================================== terminal (simulated shell)
const termRow = $("#p-term"), termInput = $("#p-cmd"), termPrompt = $("#p-prompt");
// the hint disappears once you have typed a command
termInput.addEventListener("keydown", (e) => { if (e.key === "Enter" && termInput.value.trim()) termInput.placeholder = ""; });
let shell = null, shellFor = null;
async function ensureShell() {
  const id = book?.id || "scratch";
  if (shell && shellFor === id) return shell;
  if (shell) clearOut();
  const fs = await VFS.open(`book:${id}`);
  shell = new Shell({ fs, runners: { sandbox, goRun, ceRun, goFixImports, goRelay }, onMissingFile: findBookFile });
  shellFor = id;
  await shell.init();
  termPrompt.textContent = shell.prompt();
  updateCwd();
  return shell;
}
// When a command needs a file that doesn't exist yet (go run hello.go), take the nearest
// earlier example in that language from the book and save it as that file.
async function findBookFile(name, lang) {
  lang ||= Object.entries(LANGS).find(([, L]) => name.endsWith("." + L.ext))?.[0];
  if (lang && kind === "flow" && flow) {
    const l = flow.previousListing(lang, active?.full?.flow ? active.full.id : null);
    if (!l) return null;
    const p = await prepare({ text: l.text, lang, repl: l.repl, id: l.id, parts: l.parts, flow: true, where: l.where }, lang);
    return { text: p.code, where: l.where };
  }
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
  panel.classList.toggle("term", on);
  if (shell) { termPrompt.textContent = shell.prompt(); updateCwd(); }
}
function updateCwd() { if (shell) $("#p-cwd").textContent = shell.prompt().replace(/^[^:]+:/, "").replace(/\$ $/, ""); }
function ensureNewline() { if (outEl.textContent && !outEl.textContent.endsWith("\n")) out("stdout", "\n"); }
function termEcho(sh, line) { ensureNewline(); out("echo", sh.prompt() + line + "\n"); }
function termIntro() {} // no banner: the prompt's placeholder says what it is
function termOut(kind, text) {
  if (text.includes("\x0c")) { clearOut(); text = text.replace(/\x0c/g, ""); if (!text) return; }
  out(kind === "info" ? "info" : kind, text);
}
function busy(on) {
  termRow.hidden = on;
  termInput.disabled = on;
  if (!on) consoleEl.scrollTop = consoleEl.scrollHeight;
}
async function termRun(line) {
  const sh = await ensureShell();
  termEcho(sh, line);
  if (line.trim()) sh.history.push(line);
  busy(true);
  try { await sh.run(line, termOut); } finally { busy(false); }
  termPrompt.textContent = sh.prompt();
  updateCwd();
  consoleEl.scrollTop = consoleEl.scrollHeight;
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
  try { for (const cmd of shellCommands(ta.value)) await termRun(cmd); }
  catch (e) { out("stderr", String(e?.message || e) + "\n"); }
  running = false;
  runBtn.disabled = false;
  termInput.focus();
}
// click anywhere in the terminal to type at the prompt (unless you're selecting text)
consoleEl.addEventListener("mouseup", () => { if (!getSelection().toString() && !termRow.hidden) termInput.focus({ preventScroll: true }); });
const termHist = { i: -1 };
termInput.addEventListener("keydown", async (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    const line = termInput.value;
    termInput.value = "";
    termHist.i = -1;
    try { await termRun(line); } finally { termInput.focus({ preventScroll: true }); }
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
  document.body.classList.add("panel-open");
  layerOpened("panel");
  $("#p-where").textContent = "Terminal";
  langSel.value = "shell";
  setTermMode(true);
  updateFileTab();
  showNotes([]);
  const sh = await ensureShell();
  if (!outEl.textContent) termIntro();
  termPrompt.textContent = sh.prompt();
  updateCwd();
  termInput.focus();
  markActive();
}
$("#btn-term").onclick = () => (panel.classList.contains("term-only") && !panel.hidden ? closePanel() : openTerminal());

// ======================================================== navigation, zoom, toc
function goToPage(n, pdfTop = null) {
  n = Math.max(1, Math.min(numPages, n | 0));
  const p = pages[n - 1];
  if (!p) return;
  let y = paged() ? slotTop(p) : pageTop(p) - (crop() ? 0 : 12);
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
  if (kind === "flow") return onFlowScroll();
  if (!pages.length) return;
  cancelAnimationFrame(viewer._raf);
  viewer._raf = requestAnimationFrame(() => {
    const y = viewer.scrollTop + viewer.clientHeight * 0.3;
    let lo = 0, hi = pages.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (slotTop(pages[mid]) <= y) lo = mid; else hi = mid - 1; }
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
  if (p) viewer.scrollTop = paged() && fit ? slotTop(p) : p.el.offsetTop + within * p.el.offsetHeight;
  updateZoomLabel();
  book && DB.patch(book.id, { fit, scale });
  // re-trigger rendering of what's visible
  observer.disconnect();
  for (const pg of pages) observer.observe(pg.el);
}
function updateZoomLabel() { $("#btn-zoom").textContent = fit ? "Fit" : `${Math.round(scale * 100)}%`; }
$("#btn-zoom-in").onclick = () => (kind === "flow" ? fontStep(1) : zoomTo(scale * 1.15));
$("#btn-zoom-out").onclick = () => (kind === "flow" ? fontStep(-1) : zoomTo(scale / 1.15));
$("#btn-zoom").onclick = () => (kind === "flow" ? fontStep(0) : zoomTo("fit"));
// re-fit PDF pages whenever the reading area changes width (window, sidebar or code panel)
{
  let lastW = 0;
  new ResizeObserver(() => {
    const w = viewer.clientWidth;
    if (Math.abs(w - lastW) < 8) return;
    lastW = w;
    clearTimeout(zoomTo.t);
    zoomTo.t = setTimeout(() => fit && doc && kind === "pdf" && zoomTo("fit"), 150);
  }).observe(viewer);
}

async function buildToc(flowToc = null) {
  const tree = $("#toc-tree");
  tree.textContent = "";
  const outline = flowToc || (await doc.getOutline().catch(() => null));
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
      row.onclick = () => { if (mobile.matches) hideToc(); if (it.target && flow) flow.goTo(it.target); else if (it.dest) linkService.goToDestination(it.dest); else if (it.url) window.open(it.url, "_blank", "noopener"); };
      if (it.target) li.dataset.target = it.target.split("#")[0];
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
  $("#toc").hidden = mobile.matches || !ls.get("reader:toc", true);
  btn.classList.toggle("on", !$("#toc").hidden);
  await Promise.all(resolved);
  highlightToc();
  if (fit && kind === "pdf") zoomTo("fit");
}
function highlightToc(chapter) {
  let best = null;
  if (kind === "flow") {
    if (!chapter) return;
    best = [...document.querySelectorAll("#toc-tree li[data-target]")].reverse().find((li) => li.dataset.target === chapter) || null;
  } else {
    const items = [...document.querySelectorAll("#toc-tree li[data-page]")];
    for (const li of items) if (+li.dataset.page <= currentPage && (!best || +li.dataset.page >= +best.dataset.page)) best = li;
  }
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
  if (mobile.matches) return t.hidden ? layerClosed("toc") : layerOpened("toc");
  ls.set("reader:toc", !t.hidden);
  if (fit && kind === "pdf") zoomTo("fit");
};
// Themes: light, sepia, dark. PDF pages are recoloured after rendering (lib/darkpage.js),
// reflowable books just restyle. Re-render PDF pages when the theme changes.
const THEME_ORDER = ["light", "sepia", "dark", "eink"];
function setTheme(t) {
  theme = THEME_ORDER.includes(t) ? t : "light";
  for (const x of THEME_ORDER) document.body.classList.toggle("theme-" + x, x === theme);
  document.body.classList.toggle("dark", theme === "dark");
  $("#btn-night").classList.toggle("on", theme !== "light");
  $("#btn-night").title = `Theme: ${theme} (click to change)`;
  ls.set("reader:theme", theme);
  for (const b of document.querySelectorAll("[data-theme-btn]")) b.classList.toggle("on", b.dataset.themeBtn === theme);
}
function rerenderPdf() {
  if (kind !== "pdf" || !doc) return;
  gen++;
  for (const pg of pages) if (pg.state) unrender(pg);
  observer.disconnect();
  for (const pg of pages) observer.observe(pg.el);
}
$("#btn-night").onclick = () => { setTheme(THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length]); rerenderPdf(); };

// keyboard
document.addEventListener("keydown", (e) => {
  if (e.target === ta || e.target.tagName === "INPUT" || e.target.tagName === "SELECT") { if (e.key === "Escape" && e.target === ta) ta.blur(); return; }
  if ((e.ctrlKey || e.metaKey) && (e.key === "=" || e.key === "+")) { e.preventDefault(); $("#btn-zoom-in").click(); }
  else if ((e.ctrlKey || e.metaKey) && e.key === "-") { e.preventDefault(); $("#btn-zoom-out").click(); }
  else if ((e.ctrlKey || e.metaKey) && e.key === "0") { e.preventDefault(); $("#btn-zoom").click(); }
  else if ((e.ctrlKey || e.metaKey) && e.key === "f" && book) { e.preventDefault(); showTab("search"); $("#search-q").focus(); }
  else if (e.key === "Escape" && !panel.hidden) closePanel();
  else if (e.key === "t" && !e.ctrlKey && !e.metaKey && book) $("#btn-toc").click();
  else if (paged() && book && ["ArrowDown", "PageDown", "ArrowRight", "ArrowUp", "PageUp", "ArrowLeft"].includes(e.key) && !e.ctrlKey) { e.preventDefault(); turnPage(/Down|Right/.test(e.key) ? 1 : -1); }
  else if ((e.key === "ArrowRight" || e.key === "n") && !e.ctrlKey && kind === "flow") viewer.scrollBy({ top: viewer.clientHeight * 0.9, behavior: "smooth" });
  else if ((e.key === "ArrowLeft" || e.key === "p") && !e.ctrlKey && kind === "flow") viewer.scrollBy({ top: -viewer.clientHeight * 0.9, behavior: "smooth" });
  else if ((e.key === "ArrowRight" || e.key === "n") && doc && !e.ctrlKey) goToPage(currentPage + 1);
  else if ((e.key === "ArrowLeft" || e.key === "p") && doc && !e.ctrlKey) goToPage(currentPage - 1);
});

// ======================================================== reflowable books (EPUB, Markdown, HTML, text)
async function openFlowBook(rec) {
  let fb;
  try { fb = await openFlow(rec.name, rec.data); }
  catch (e) { toast(`Couldn't open this book: ${e.message}`, 6000); return showHome(); }
  doc = null; numPages = 0;
  const title = fb.title || rec.name.replace(/\.[^.]+$/, "");
  $("#book-title").textContent = title + (fb.author ? ` · ${fb.author}` : "");
  document.title = `${title} · Kodread`;
  flow = new FlowView({
    container: viewer,
    highlight: (src, lang) => (KodreadEditor.WORDS[lang] ? KodreadEditor.highlight(src, lang) : src.replace(/&/g, "&amp;").replace(/</g, "&lt;")),
    onRun: { canRun: CAN_RUN, name: (l) => LANG_NAME[l] || l, open: (id, auto) => openFull(flow.fullBlock(id), auto) },
    onCopy: (text) => navigator.clipboard.writeText(text).then(() => toast("Copied"), () => toast("Couldn't copy")),
  });
  flow.show(fb, bookLang);
  // the book's main language, for weak guesses
  const top = Object.entries(flow.langVotes || {}).filter(([l]) => RUNNABLE.has(l)).sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] >= 20) { bookLang = top[0]; }
  codeLines = Object.entries(flow.langVotes || {}).filter(([l]) => RUNNABLE.has(l)).reduce((n, [, c]) => n + c, 0);
  applyCodeMode();
  DB.patch(rec.id, { title, author: fb.author || rec.author || "", lang: bookLang, openedAt: Date.now() });
  if (!rec.cover && fb.cover) imageCover(fb.cover.bytes, fb.cover.type).then((c) => c && DB.patch(rec.id, { cover: c }));
  // links inside the book
  viewer.onclick = (e) => {
    const a = e.target.closest("a[data-target]");
    if (!a) return;
    e.preventDefault();
    const note = flowNote(a, flow.col);
    if (note) { e.stopPropagation(); showNote(a, note); } else flow.goTo(a.dataset.target);
  };
  applyFlowPrefs();
  applyFlowHighlights();
  await buildToc(fb.toc);
  requestAnimationFrame(() => { flow.restore(rec.lastLoc); onFlowScroll(); });
}
function onFlowScroll() {
  if (!flow) return;
  cancelAnimationFrame(viewer._raf);
  viewer._raf = requestAnimationFrame(() => {
    if (!flow) return;
    const pct = Math.round(flow.progress() * 100);
    $("#page-input").value = pct + "%";
    $("#page-count").textContent = "read";
    const loc = flow.location();
    highlightToc(loc?.chapter);
    clearTimeout(onFlowScroll.t);
    const f = flow, bk = book;
    onFlowScroll.t = setTimeout(() => bk && f && DB.patch(bk.id, { lastLoc: loc, progress: f.progress(), openedAt: Date.now() }), 700);
  });
}
// reading preferences for reflowable books
function applyFlowPrefs() {
  const fs = ls.get("reader:fontSize", 19), width = ls.get("reader:measure", 44), font = ls.get("reader:font", "serif");
  document.documentElement.style.setProperty("--flow-font", font === "sans" ? 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif' : '"Iowan Old Style", "Charter", "Georgia", "Cambria", serif');
  for (const b of document.querySelectorAll("[data-font-btn]")) b.classList.toggle("on", b.dataset.fontBtn === font);
  document.documentElement.style.setProperty("--flow-fs", fs + "px");
  document.documentElement.style.setProperty("--flow-measure", width + "em");
  if (kind === "flow") $("#btn-zoom").textContent = `${fs}px`;
}
function fontStep(d) {
  const loc = flow?.location();
  const fs = d === 0 ? 19 : Math.max(13, Math.min(30, ls.get("reader:fontSize", 19) + d));
  ls.set("reader:fontSize", fs);
  applyFlowPrefs();
  if (loc) requestAnimationFrame(() => flow.restore(loc));
}

// ======================================================== sidebar: contents / search / bookmarks / notes
function showTab(name) {
  $("#toc").hidden = false;
  layerOpened("toc");
  $("#btn-toc").classList.add("on");
  for (const t of document.querySelectorAll(".side-tabs button")) t.classList.toggle("on", t.dataset.tab === name);
  for (const pane of document.querySelectorAll(".side-pane")) pane.hidden = pane.dataset.pane !== name;
}
for (const t of document.querySelectorAll(".side-tabs button")) t.onclick = () => showTab(t.dataset.tab);

function renderSidebarLists() {
  // bookmarks
  const bl = $("#bm-list");
  bl.textContent = "";
  for (const bm of book?.bookmarks || []) {
    const li = document.createElement("li");
    li.innerHTML = `<div class="t"><b></b><span></span></div><button class="del" title="Remove">✕</button>`;
    li.querySelector("b").textContent = bm.label;
    li.querySelector("span").textContent = new Date(bm.at).toLocaleDateString();
    li.onclick = (e) => {
      if (e.target.closest(".del")) { book.bookmarks = book.bookmarks.filter((x) => x !== bm); DB.patch(book.id, { bookmarks: book.bookmarks }); return renderSidebarLists(); }
      if (bm.page) goToPage(bm.page); else if (bm.loc && flow) flow.restore(bm.loc);
    };
    bl.appendChild(li);
  }
  $("#bm-empty").hidden = !!book?.bookmarks?.length;
  // highlights & notes
  const nl = $("#notes-list");
  nl.textContent = "";
  for (const h of book?.highlights || []) {
    const li = document.createElement("li");
    li.innerHTML = `<div class="t"><q></q><span class="note"></span><span class="where"></span></div><button class="del" title="Delete highlight">✕</button>`;
    li.querySelector("q").textContent = h.quote.exact.length > 140 ? h.quote.exact.slice(0, 140) + "…" : h.quote.exact;
    li.querySelector(".note").textContent = h.note || "";
    li.querySelector(".where").textContent = h.page ? `p.${h.page}` : flow?.chapterTitle(h.chapter) || "";
    li.style.setProperty("--hl", HL_COLORS[h.color] || HL_COLORS.yellow);
    li.onclick = (e) => {
      if (e.target.closest(".del")) return deleteHighlight(h);
      goToHighlight(h);
    };
    nl.appendChild(li);
  }
  $("#notes-empty").hidden = !!book?.highlights?.length;
}
$("#btn-bm").onclick = () => {
  if (!book) return;
  let bm;
  if (kind === "pdf") bm = { page: currentPage, label: `Page ${currentPage}${tocLabel() ? " · " + tocLabel() : ""}`, at: Date.now() };
  else { const loc = flow.location(); bm = { loc, label: `${flow.chapterTitle(loc?.chapter)} · ${Math.round(flow.progress() * 100)}%`, at: Date.now() }; }
  const dup = book.bookmarks.find((x) => (bm.page ? x.page === bm.page : x.loc?.chapter === bm.loc?.chapter && Math.abs((x.loc?.frac || 0) - (bm.loc?.frac || 0)) < 0.02));
  if (dup) { book.bookmarks = book.bookmarks.filter((x) => x !== dup); toast("Bookmark removed"); }
  else { book.bookmarks.push(bm); toast("Bookmarked"); }
  DB.patch(book.id, { bookmarks: book.bookmarks });
  renderSidebarLists();
};
const tocLabel = () => document.querySelector("#toc-tree li.current > div span:last-child")?.textContent || "";

// ---------- search
let searchT = 0;
$("#search-q").addEventListener("keydown", (e) => { if (e.key === "Enter") runSearch(); e.stopPropagation(); });
$("#search-go").onclick = runSearch;
const textCache = new Map();
async function runSearch() {
  const q = $("#search-q").value.trim();
  const list = $("#search-list");
  list.textContent = "";
  clearSearchMarks();
  if (!q || !book) return;
  const my = ++searchT;
  const status = $("#search-status");
  let total = 0;
  const add = (label, snippet, go) => {
    const li = document.createElement("li");
    li.innerHTML = `<div class="t"><b></b><span></span></div>`;
    li.querySelector("b").textContent = label;
    const i = snippet.toLowerCase().indexOf(q.toLowerCase());
    li.querySelector("span").innerHTML = i < 0 ? escHtml(snippet) : `${escHtml(snippet.slice(0, i))}<mark>${escHtml(snippet.slice(i, i + q.length))}</mark>${escHtml(snippet.slice(i + q.length))}`;
    li.onclick = go;
    list.appendChild(li);
    total++;
  };
  if (kind === "flow") {
    for (const sec of flow.col.querySelectorAll("section.chapter")) {
      for (const m of findAll(sec, q, 100)) add(flow.chapterTitle(sec.id), m.snippet, () => flashQuote(sec, m));
      if (total >= 300) break;
    }
  } else {
    for (let n = 1; n <= numPages && my === searchT; n++) {
      if (!textCache.has(n)) textCache.set(n, (await (await doc.getPage(n)).getTextContent()).items.map((i) => i.str + (i.hasEOL ? "\n" : "")).join(""));
      for (const m of findInText(textCache.get(n), q, 20)) add(`Page ${n}`, m.snippet, () => { goToPage(n); waitPageText(n).then((tl) => tl && flashQuote(tl, m, pages[n - 1].el)); });
      if (n % 20 === 0) status.textContent = `Searching… page ${n} of ${numPages}`;
      if (total >= 300) break;
    }
  }
  if (my === searchT) status.textContent = total ? `${total >= 300 ? "300+" : total} result${total === 1 ? "" : "s"}` : "No results";
}
const escHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
let searchMarks = [];
function clearSearchMarks() { unwrap(searchMarks); searchMarks = []; for (const el of viewer.querySelectorAll(".hl-box.search")) el.remove(); }
function flashQuote(root, quote, pageEl = null) {
  clearSearchMarks();
  const r = anchor(root, quote);
  if (!r) return;
  if (pageEl) { drawBoxes(pageEl, r, "search"); r.startContainer.parentElement?.scrollIntoView({ block: "center" }); return; }
  searchMarks = wrapRange(r, { class: "search-hit" });
  searchMarks[0]?.scrollIntoView({ block: "center" });
}
function waitPageText(n) {
  return new Promise((res) => {
    let tries = 0;
    const t = setInterval(() => {
      const tl = pages[n - 1]?.el.querySelector(".textLayer");
      if ((tl && tl.childElementCount) || ++tries > 60) { clearInterval(t); res(tl); }
    }, 100);
  });
}

// ---------- highlights & notes
const HL_COLORS = { yellow: "rgba(255, 214, 64, .45)", green: "rgba(110, 220, 140, .4)", blue: "rgba(110, 170, 255, .4)", pink: "rgba(255, 120, 180, .4)" };
const hlUi = $("#hl-ui"), notePop = $("#note-pop");
// where a selection lives: a PDF text layer or a book chapter
function selectionRoot(sel) {
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  const el = (r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement);
  const tl = el?.closest(".textLayer");
  if (tl) return { root: tl, page: +tl.closest(".page").dataset.num, range: r };
  const sec = el?.closest("section.chapter");
  if (sec && !el.closest("pre")) return { root: sec, chapter: sec.id, range: r };
  if (sec) return { root: sec, chapter: sec.id, range: r };
  return null;
}
document.addEventListener("selectionchange", () => {
  clearTimeout(hlUi._t);
  hlUi._t = setTimeout(() => {
    const where = selectionRoot(getSelection());
    if (!where || !book || !where.range.toString().trim()) { hlUi.hidden = true; return; }
    const rect = where.range.getBoundingClientRect();
    hlUi.hidden = false;
    hlUi.style.left = `${Math.max(8, Math.min(window.innerWidth - hlUi.offsetWidth - 8, rect.left + rect.width / 2 - hlUi.offsetWidth / 2))}px`;
    hlUi.style.top = `${Math.max(56, rect.top - hlUi.offsetHeight - 8)}px`;
    hlUi._where = where;
  }, 180);
});
hlUi.addEventListener("mousedown", (e) => e.preventDefault()); // keep the selection
for (const b of hlUi.querySelectorAll("[data-color]")) b.onclick = () => createHighlight(b.dataset.color, false);
$("#hl-note").onclick = () => createHighlight("yellow", true);
$("#hl-copy").onclick = () => { const t = hlUi._where?.range.toString(); if (t) navigator.clipboard.writeText(t).then(() => toast("Copied")); hlUi.hidden = true; };

function createHighlight(color, withNote) {
  const where = hlUi._where;
  if (!where) return;
  const quote = quoteFromRange(where.root, where.range);
  const h = { id: Math.random().toString(36).slice(2, 10), color, note: "", quote, at: Date.now(), ...(where.page ? { page: where.page } : { chapter: where.chapter }) };
  book.highlights.push(h);
  DB.patch(book.id, { highlights: book.highlights });
  getSelection().removeAllRanges();
  hlUi.hidden = true;
  if (kind === "pdf") drawPdfHighlights(pages[h.page - 1]); else applyFlowHighlight(h);
  renderSidebarLists();
  if (withNote) openNote(h);
}
function deleteHighlight(h) {
  book.highlights = book.highlights.filter((x) => x !== h);
  DB.patch(book.id, { highlights: book.highlights });
  if (kind === "pdf") drawPdfHighlights(pages[h.page - 1]); else unwrap([...viewer.querySelectorAll(`mark.hl[data-hl="${h.id}"]`)]);
  notePop.hidden = true;
  renderSidebarLists();
}
function goToHighlight(h) {
  if (h.page) { goToPage(h.page); return; }
  viewer.querySelector(`mark.hl[data-hl="${h.id}"]`)?.scrollIntoView({ block: "center" });
}
// PDF: highlights are boxes over the text layer, rebuilt whenever the page renders
function drawBoxes(pageEl, range, cls, h) {
  const pr = pageEl.getBoundingClientRect();
  let layer = pageEl.querySelector(".hl-layer");
  if (!layer) { layer = document.createElement("div"); layer.className = "hl-layer"; pageEl.appendChild(layer); }
  for (const r of range.getClientRects()) {
    if (r.width < 1 || r.height < 1) continue;
    const box = document.createElement("div");
    box.className = "hl-box " + cls;
    Object.assign(box.style, { left: `${r.left - pr.left}px`, top: `${r.top - pr.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    if (h) { box.dataset.hl = h.id; box.style.background = HL_COLORS[h.color] || HL_COLORS.yellow; if (h.note) box.classList.add("has-note"); box.onclick = (e) => { e.stopPropagation(); openNote(h, box); }; }
    layer.appendChild(box);
  }
}
function drawPdfHighlights(p) {
  if (!p) return;
  p.el.querySelector(".hl-layer")?.remove();
  const tl = p.el.querySelector(".textLayer");
  if (!tl) return;
  for (const h of book?.highlights || []) if (h.page === p.num) { const r = anchor(tl, h.quote); if (r) drawBoxes(p.el, r, "mine", h); }
}
// reflowable: highlights are <mark> elements in the text
function applyFlowHighlight(h) {
  const sec = viewer.querySelector(`section.chapter#${CSS.escape(h.chapter)}`);
  const r = sec && anchor(sec, h.quote);
  if (!r) return;
  for (const m of wrapRange(r, { class: "hl" + (h.note ? " has-note" : ""), "data-hl": h.id })) {
    m.style.background = HL_COLORS[h.color] || HL_COLORS.yellow;
    m.onclick = (e) => { e.stopPropagation(); openNote(h, m); };
  }
}
function applyFlowHighlights() { for (const h of book?.highlights || []) applyFlowHighlight(h); }

function openNote(h, anchorEl) {
  notePop.hidden = false;
  const r = (anchorEl || viewer.querySelector(`[data-hl="${h.id}"]`))?.getBoundingClientRect() || { left: 200, bottom: 200 };
  notePop.style.left = `${Math.max(8, Math.min(window.innerWidth - 330, r.left))}px`;
  notePop.style.top = `${Math.min(window.innerHeight - 220, r.bottom + 8)}px`;
  $("#note-quote").textContent = h.quote.exact.length > 160 ? h.quote.exact.slice(0, 160) + "…" : h.quote.exact;
  const ta2 = $("#note-text");
  ta2.value = h.note || "";
  ta2.focus();
  notePop._h = h;
}
$("#note-save").onclick = () => {
  const h = notePop._h;
  if (!h) return;
  h.note = $("#note-text").value.trim();
  DB.patch(book.id, { highlights: book.highlights });
  for (const el of viewer.querySelectorAll(`[data-hl="${h.id}"]`)) el.classList.toggle("has-note", !!h.note);
  notePop.hidden = true;
  renderSidebarLists();
};
$("#note-del").onclick = () => notePop._h && deleteHighlight(notePop._h);
$("#note-close").onclick = () => (notePop.hidden = true);
$("#note-text").addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) $("#note-save").click(); if (e.key === "Escape") notePop.hidden = true; });

// ---------- settings
$("#btn-settings").onclick = () => {
  const pop = $("#settings");
  pop.hidden = !pop.hidden;
  if (pop.hidden) return layerClosed("settings");
  layerOpened("settings");
  $("#set-relay").value = goRelay.url;
  $("#set-fs").textContent = ls.get("reader:fontSize", 19) + "px";
  $("#set-measure").value = ls.get("reader:measure", 44);
  applyCodeMode();
};
for (const b of document.querySelectorAll("[data-code-btn]")) b.onclick = () => {
  if (!book) return;
  book.code = b.dataset.codeBtn === "auto" ? undefined : b.dataset.codeBtn;
  DB.patch(book.id, { code: book.code });
  applyCodeMode();
};
for (const b of document.querySelectorAll("[data-font-btn]")) b.onclick = () => {
  const loc = flow?.location();
  ls.set("reader:font", b.dataset.fontBtn);
  applyFlowPrefs();
  if (loc) requestAnimationFrame(() => flow.restore(loc));
};
for (const b of document.querySelectorAll("[data-theme-btn]")) b.onclick = () => { setTheme(b.dataset.themeBtn); rerenderPdf(); };
$("#set-fs-down").onclick = () => { fontStep(-1); $("#set-fs").textContent = ls.get("reader:fontSize", 19) + "px"; };
$("#set-fs-up").onclick = () => { fontStep(1); $("#set-fs").textContent = ls.get("reader:fontSize", 19) + "px"; };
$("#set-measure").oninput = (e) => { ls.set("reader:measure", +e.target.value); applyFlowPrefs(); };
$("#set-relay").onchange = (e) => { goRelay.url = e.target.value.trim(); toast(goRelay.url ? "Go builds will use your Go Playground relay" : "Go builds will use Compiler Explorer"); };
document.addEventListener("mousedown", (e) => {
  if (!$("#settings").hidden && !e.target.closest("#settings, #btn-settings")) { $("#settings").hidden = true; layerClosed("settings"); }
  if (!notePop.hidden && !e.target.closest("#note-pop, .hl-box, mark.hl")) notePop.hidden = true;
});

// ======================================================== opening files
$("#btn-open").onclick = $("#btn-open2").onclick = () => $("#file").click();
$("#file").onchange = (e) => { addFile(e.target.files[0]); e.target.value = ""; };
function closeBook() {
  stopNarration();
  $("#flow-mask")?.remove();
  if (doc) { doc.destroy(); doc = null; }
  closePanel();
  closeLayers();
  viewer.textContent = ""; viewer.classList.remove("flow");
  kind = null; book = null; flow = null;
  document.body.classList.remove("is-flow");
}
$("#btn-home").onclick = () => {
  // go back through history when the book was opened from the library, so the phone's back button stays in step
  if (history.state?.book && history.state.fromHome) return history.back();
  closeBook();
  showHome();
};
$("#btn-open3").onclick = $("#tab-add").onclick = () => $("#file").click();
for (const t of [document.body]) {
  t.addEventListener("dragover", (e) => { e.preventDefault(); $("#drop").classList.add("over"); });
  t.addEventListener("dragleave", (e) => { if (e.target === document.body || e.target.id === "drop") $("#drop").classList.remove("over"); });
  t.addEventListener("drop", (e) => { e.preventDefault(); $("#drop").classList.remove("over"); addFile(e.dataTransfer.files[0]); });
}

// ======================================================== narration (read aloud)
// The reader supplies text block by block from the reading position onwards: paragraphs in
// reflowable books, text-layer lines page by page in PDFs. Code blocks are skipped.
const narrUi = $("#narr");
const narrator = new Narrator({ viewer, onState: narrState });
const BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, blockquote, dt, dd, figcaption, td, th";
function textNodesIn(el, skip) {
  const out = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest(skip) ? NodeFilter.FILTER_REJECT : n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
  while (w.nextNode()) out.push(w.currentNode);
  return out;
}
function flowBlocks(start) {
  const all = [...flow.col.querySelectorAll(BLOCKS)].filter((el) => !el.closest("pre, .chip, " + FLOW_SKIP_BLOCK) && !el.querySelector(BLOCKS));
  let i = 0, startNode = null, startOffset = 0;
  if (start) {
    const hit = all.findIndex((el) => el.contains(start.node));
    i = hit >= 0 ? hit : 0;
    if (start.node.nodeType === 3) { startNode = start.node; startOffset = start.offset; }
  } else {
    const top = viewer.getBoundingClientRect().top + 8;
    i = Math.max(0, all.findIndex((el) => el.getBoundingClientRect().bottom > top));
  }
  return async () => {
    while (i < all.length) {
      const el = all[i++];
      const nodes = textNodesIn(el, "pre, .chip, sup, script, style, [data-note]").filter((n) => !flowSkipText(n));
      if (!nodes.length) continue;
      const sec = el.closest("section.chapter");
      const b = { nodes, el, where: flow.chapterTitle?.(sec?.id) || "" };
      if (startNode && el.contains(startNode)) { b.startNode = startNode; b.startOffset = startOffset; startNode = null; }
      return b;
    }
    return null;
  };
}
function pdfBlocks(start) {
  let n = start ? +start.node.parentElement.closest(".page").dataset.num : currentPage;
  let startNode = start?.node.nodeType === 3 ? start.node : null, startOffset = start?.offset || 0;
  let lines = null, li = 0, page = null;
  const top = viewer.getBoundingClientRect().top + 8;
  let firstPage = !start;
  return async () => {
    for (;;) {
      if (!lines || li >= lines.length) {
        if (n > numPages) return null;
        page = pages[n - 1];
        if (page.state !== "done") { await renderPage(page); for (let k = 0; k < 60 && page.state !== "done"; k++) await new Promise((r) => setTimeout(r, 100)); }
        const tl = page.el.querySelector(".textLayer");
        const code = [...page.el.querySelectorAll(".cblock")].map((c) => c.getBoundingClientRect());
        const notes = pdfSkipSpans(page.el); // footnote numbers and the notes themselves
        const spans = tl ? [...tl.querySelectorAll("span")].filter((sp) => !sp.querySelector("span") && sp.textContent.trim() && !notes.has(sp)) : [];
        // group spans into lines, skipping code listings and lone page numbers
        lines = [];
        let cur = null;
        for (const sp of spans) {
          const r = sp.getBoundingClientRect();
          const cy = r.top + r.height / 2;
          if (code.some((c) => cy > c.top && cy < c.bottom && r.left < c.right && r.right > c.left)) continue;
          if (/^\s*\d{1,4}\s*$/.test(sp.textContent)) continue;
          if (cur && Math.abs(cur.cy - cy) < r.height * 0.6) cur.spans.push(sp);
          else { cur = { cy, top: r.top, spans: [sp] }; lines.push(cur); }
        }
        li = 0;
        if (startNode) { const k = lines.findIndex((l) => l.spans.some((sp) => sp.contains(startNode))); li = Math.max(0, k); }
        else if (firstPage) { const k = lines.findIndex((l) => l.top > top - 4); li = k < 0 ? lines.length : k; }
        firstPage = false;
        n++;
        if (!lines.length || li >= lines.length) { lines = null; continue; }
      }
      // a block = the rest of this page's lines, so sentences can run across line breaks
      const ls = lines.slice(li);
      li = lines.length;
      const nodes = ls.flatMap((l) => l.spans.flatMap((sp) => textNodesIn(sp, ".chip")));
      const b = { nodes, joiner: " ", el: page.el, where: `Page ${page.num}` };
      // a theme change redraws the page; remember where these nodes sit in the text layer so they can be found again
      const tl0 = page.el.querySelector(".textLayer");
      const all0 = tl0 ? textNodesIn(tl0, ".chip") : [], pos0 = new Map(all0.map((n, k) => [n, k]));
      const idx = nodes.map((n) => pos0.get(n));
      b.renew = () => { const t2 = page.el.querySelector(".textLayer"); const all = t2 ? textNodesIn(t2, ".chip") : []; return idx.every((k) => k != null) && all.length === all0.length ? idx.map((k) => all[k]) : null; };
      if (startNode) { b.startNode = startNode; b.startOffset = startOffset; startNode = null; }
      return b;
    }
  };
}
function startNarration(start = null) {
  if (!book) return;
  narrUi.hidden = false;
  document.body.classList.add("narrating");
  fillVoices();
  narrator.start(kind === "flow" ? flowBlocks(start) : pdfBlocks(start), $("#book-title").textContent);
}
function narrState(st) {
  const play = $("#narr-play"), status = $("#narr-status"), bar = $("#narr-bar");
  if (st.where != null) $("#narr-where").textContent = st.where;
  if (st.error) { status.textContent = st.error; status.classList.add("err"); } else status.classList.remove("err");
  bar.style.width = "0";
  if (st.state === "loading") {
    play.textContent = "…";
    if (st.progress != null && !st.buffering) { status.textContent = `Loading the ${st.what || "voice"}: ${Math.round(st.progress * 100)}% of ${Math.round((st.total || 0) / 1e6)} MB (downloaded once, then offline)`; bar.style.width = `${st.progress * 100}%`; }
    else if (!st.error) status.textContent = st.buffering ? "Preparing the next sentence…" : narrator.modelReady ? "Preparing…" : "Starting the voice…";
  } else if (st.state === "playing") { play.textContent = "❚❚"; play.title = "Pause (Space)"; if (!st.error) status.textContent = narrator.engine === "device" ? "Device voice" : narrator.rtf > 1.05 ? "This device is slow for this voice, so there may be pauses. Try a Natural voice." : narrator.engine === "kokoro" ? "Lifelike voice · keeps playing with the screen off" : "Natural voice · keeps playing with the screen off"; }
  else if (st.state === "paused") { play.textContent = "▶"; play.title = "Play (Space)"; if (!st.error) status.textContent = "Paused"; }
  else if (st.state === "idle") { play.textContent = "▶"; if (st.finished) status.textContent = "Finished."; }
}
async function fillVoices() {
  const sel = $("#narr-voice");
  const dev = typeof speechSynthesis !== "undefined" ? speechSynthesis.getVoices() : [];
  const gpu = await hasWebGPU();
  const key = gpu + ":" + dev.length;
  if (sel.dataset.key !== key) {
    sel.dataset.key = key;
    sel.textContent = "";
    const group = (label, engine, disabled) => {
      const g = document.createElement("optgroup");
      g.label = label;
      for (const v of VOICES.filter((v) => v.engine === engine)) { const o = new Option(`${v.name} · ${v.note}`, `${engine}:${v.id}`); o.disabled = disabled; g.appendChild(o); }
      sel.appendChild(g);
    };
    if (!isPhone()) group(gpu ? "Most lifelike (GPU · 326 MB once)" : "Most lifelike (needs a GPU with WebGPU)", "kokoro", !gpu);
    group("Natural (any device · ~60 MB per voice once)", "piper", false);
    if (dev.length) {
      const g = document.createElement("optgroup");
      g.label = "This device's voices (instant)";
      const lang = (navigator.language || "en").slice(0, 2);
      for (const v of dev.filter((v) => v.lang.startsWith(lang)).concat(dev.filter((v) => !v.lang.startsWith(lang))).slice(0, 40)) g.appendChild(new Option(`${v.name} (${v.lang})`, "device:" + v.voiceURI));
      sel.appendChild(g);
    }
  }
  await narrator.pickEngine();
  sel.value = narrator.engine === "device" ? "device:" + narrator.deviceVoice : `${narrator.engine}:${narrator.voice}`;
  $("#narr-speed").value = String(narrator.speed);
}
if (typeof speechSynthesis !== "undefined") speechSynthesis.onvoiceschanged = () => !narrUi.hidden && fillVoices();
$("#narr-voice").onchange = (e) => {
  const v = e.target.value, k = v.indexOf(":");
  narrator.setVoice(v.slice(0, k), v.slice(k + 1));
};
$("#narr-speed").onchange = (e) => narrator.setSpeed(+e.target.value);
$("#narr-play").onclick = () => (narrator.state === "idle" ? startNarration() : narrator.toggle());
$("#narr-prev").onclick = () => narrator.prev();
$("#narr-next").onclick = () => narrator.next();
$("#narr-close").onclick = stopNarration;
function stopNarration() { narrator.stop(); narrUi.hidden = true; document.body.classList.remove("narrating"); }
$("#btn-listen").onclick = () => (narrUi.hidden ? startNarration() : stopNarration());
$("#hl-read").onclick = () => {
  const r = hlUi._where?.range;
  hlUi.hidden = true;
  if (!r) return;
  const start = { node: r.startContainer, offset: r.startOffset };
  getSelection().removeAllRanges();
  startNarration(start);
};
document.addEventListener("keydown", (e) => {
  if (e.key !== " " || narrUi.hidden || e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  e.preventDefault();
  narrator.toggle();
});

// ---------- text sharpness: 0 normal, 1 sharp, 2 extra sharp
let sharpness = ls.get("kodread:sharp", 0);
function applySharpness() {
  for (const x of [0, 1, 2]) document.body.classList.toggle("sharp-" + x, x === sharpness);
  for (const b of document.querySelectorAll("[data-sharp-btn]")) b.classList.toggle("on", +b.dataset.sharpBtn === sharpness);
}
for (const b of document.querySelectorAll("[data-sharp-btn]")) b.onclick = () => {
  sharpness = +b.dataset.sharpBtn;
  ls.set("kodread:sharp", sharpness);
  applySharpness();
  rerenderPdf();
};
applySharpness();

// ======================================================== phones: drawers, back button, immersive reading
// On a phone the contents list slides in from the left, the code panel from the right,
// settings rise from the bottom. Each one is a history entry, so the back button closes it.
const layers = [];
let skipPops = 0;
function layerOpened(name) {
  if (!mobile.matches || layers.includes(name)) return syncScrim();
  // only one drawer at a time on a small screen: swap it in place in history
  const swapping = layers.length > 0;
  for (const other of layers.splice(0)) closeLayer(other);
  layers.push(name);
  history[swapping ? "replaceState" : "pushState"]({ ...(history.state || {}), layer: name }, "");
  syncScrim();
}
function layerClosed(name) {
  const i = layers.indexOf(name);
  if (i < 0) return;
  layers.splice(i, 1);
  syncScrim();
  if (history.state?.layer === name) { skipPops++; history.back(); }
}
function closeLayer(name) {
  if (name === "toc") hideToc();
  else if (name === "panel") closePanel();
  else if (name === "settings") { $("#settings").hidden = true; layerClosed("settings"); }
}
function closeLayers() { for (const n of [...layers].reverse()) closeLayer(n); }
function hideToc() { $("#toc").hidden = true; $("#btn-toc").classList.remove("on"); layerClosed("toc"); }
function syncScrim() {
  $("#scrim").hidden = !(mobile.matches && layers.length);
  document.body.classList.toggle("drawer-open", mobile.matches && layers.length > 0);
}
$("#scrim").onclick = () => layers.length && closeLayer(layers[layers.length - 1]);
window.addEventListener("popstate", async (e) => {
  if (skipPops > 0) { skipPops--; return; }
  if (layers.length) {
    const name = layers.pop();
    syncScrim();
    if (name === "toc") { $("#toc").hidden = true; $("#btn-toc").classList.remove("on"); }
    else if (name === "panel") closePanel();
    else if (name === "settings") $("#settings").hidden = true;
    return;
  }
  const m = location.hash.match(/b=([^&]+)/);
  if (!m && book) { closeBook(); showHome(); }
  else if (m && (!book || book.id !== decodeURIComponent(m[1]))) openBook(await DB.get(decodeURIComponent(m[1])));
});
mobile.addEventListener("change", () => { closeLayers(); if (fit && kind === "pdf") zoomTo("fit"); });

// the code drawer handle on the right edge (coding books only)
let lastFull = null;
$("#code-handle").hidden = false;
$("#code-handle").onclick = () => (lastFull ? openFull(lastFull) : openTerminal());
{
  // swipe in from the right edge to open it, swipe it back to the right to close
  let sx = 0, sy = 0, from = null;
  document.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    sx = t.clientX; sy = t.clientY; from = null;
    if (!mobile.matches || !book) return;
    if (panel.hidden && sx > innerWidth - 22 && !document.body.classList.contains("code-off")) from = "edge";
    else if (!panel.hidden && e.target.closest(".p-head, .p-tabs, .p-out-head")) from = "panel";
    else if ($("#toc").hidden && panel.hidden && sx < 18) from = "left";
  }, { passive: true });
  document.addEventListener("touchend", (e) => {
    if (!from) return;
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = Math.abs(t.clientY - sy);
    if (dy > Math.abs(dx)) return;
    if (from === "edge" && dx < -50) $("#code-handle").click();
    else if (from === "panel" && dx > 70) closePanel();
    else if (from === "left" && dx > 50 && !$("#btn-toc").disabled) $("#btn-toc").click();
    from = null;
  }, { passive: true });
}

// immersive reading: bars slide away while you read down, come back when you scroll up or tap
{
  let lastY = 0;
  viewer.addEventListener("scroll", () => {
    if (!mobile.matches || paged()) return; // pages: only a tap in the middle shows/hides the bars
    const y = viewer.scrollTop, dy = y - lastY;
    if (Math.abs(dy) < 12) return;
    document.body.classList.toggle("chrome-hidden", dy > 0 && y > 80);
    lastY = y;
  }, { passive: true });
  viewer.addEventListener("click", (e) => {
    if (!mobile.matches || e.target.closest("a, button, .chip, mark.hl, .hl-box, .annotationLayer section") || String(getSelection())) return;
    // pages: tap the left or right quarter to turn, the middle to show/hide the bars
    if (paged() && (e.clientX < innerWidth * 0.25 || e.clientX > innerWidth * 0.75)) return turnPage(e.clientX < innerWidth / 2 ? -1 : 1);
    document.body.classList.toggle("chrome-hidden");
  });
}

// footnotes in PDFs: tap the small number to read the note in a bubble
viewer.addEventListener("click", (e) => {
  if (kind !== "pdf" || String(getSelection())) return;
  const m = pdfMarkerAt(e.clientX, e.clientY);
  const note = m && pdfNotes(m.page).find((n) => n.mark === m.mark);
  if (!note) return;
  e.preventDefault();
  e.stopPropagation();
  showNote(m.span, note.text);
}, true);
viewer.addEventListener("scroll", closeNote, { passive: true });

// phones: pinch zooms the page (not the app around it); swipe left/right turns the page
{
  let pinch = null, swipe = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  document.addEventListener("gesturestart", (e) => e.preventDefault()); // iOS Safari page zoom
  viewer.addEventListener("touchstart", (e) => {
    swipe = null;
    if (!book) return;
    if (e.touches.length === 2) {
      const r = viewer.getBoundingClientRect(), [a, b] = e.touches;
      pinch = { d: dist(e.touches), f: 1 };
      viewer.style.transformOrigin = `${(a.clientX + b.clientX) / 2 - r.left}px ${(a.clientY + b.clientY) / 2 - r.top}px`;
    } else if (e.touches.length === 1 && paged()) {
      const t = e.touches[0];
      if (t.clientX > 18 && t.clientX < innerWidth - 22) swipe = { x: t.clientX, y: t.clientY, at: performance.now(), sl: viewer.scrollLeft };
    }
  }, { passive: true });
  viewer.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    pinch.f = Math.max(0.5, Math.min(3, dist(e.touches) / pinch.d));
    viewer.style.transform = `scale(${pinch.f})`;
  }, { passive: false });
  viewer.addEventListener("touchend", (e) => {
    if (pinch && e.touches.length < 2) {
      const f = pinch.f;
      pinch = null;
      viewer.style.transform = "";
      if (Math.abs(f - 1) < 0.08) return;
      if (kind === "flow") return fontStep(Math.max(-4, Math.min(4, Math.round((f - 1) * 6))) || Math.sign(f - 1));
      const s = scale * f, fs = fitScale();
      return zoomTo(s < fs * 1.08 ? "fit" : s);
    }
    if (!swipe || e.touches.length) return;
    const t = e.changedTouches[0], dx = t.clientX - swipe.x, dy = t.clientY - swipe.y;
    const ok = Math.abs(dx) > 60 && Math.abs(dx) > 1.6 * Math.abs(dy) && performance.now() - swipe.at < 700 && !String(getSelection());
    // a zoomed-in page pans sideways first; it turns once you're at its edge
    const atEdge = viewer.scrollWidth <= viewer.clientWidth + 2 || viewer.classList.contains("cropped") || (dx < 0 ? swipe.sl + viewer.clientWidth >= viewer.scrollWidth - 2 : swipe.sl <= 1);
    swipe = null;
    if (ok && atEdge) turnPage(dx < 0 ? 1 : -1);
  }, { passive: true });
}
// pages: the mouse wheel turns pages (unless zoomed in, then it pans)
viewer.addEventListener("wheel", (e) => {
  if (!book || !paged() || e.ctrlKey || (kind === "pdf" && !fit) || Math.abs(e.deltaY) < 4) return;
  e.preventDefault();
  if (performance.now() - (turnPage.at || 0) < 350) return;
  turnPage(Math.sign(e.deltaY));
}, { passive: false });
for (const b of document.querySelectorAll("[data-layout-btn]")) b.onclick = () => {
  layout = b.dataset.layoutBtn;
  ls.set("kodread:layout", layout);
  applyLayout();
  if (kind === "pdf" && doc) zoomTo(fit ? "fit" : scale);
  updateFlowMask();
};
applyLayout();
// narration keeps its place by turning pages instead of scrolling
narrator.onFollow = (r) => {
  if (!paged()) return false;
  const b = r.getBoundingClientRect(), v = viewer.getBoundingClientRect();
  if (b.top >= v.top && b.bottom <= v.bottom) return true;
  const pg = kind === "pdf" && r.startContainer.parentElement?.closest(".page");
  if (pg) goToPage(+pg.dataset.num); else viewer.scrollTop += b.top - v.top - 16;
  return true;
};
// reflowable books in pages mode: turn by whole lines, so no line is ever cut in half
function lineAt(y) {
  const c = flow?.col.getBoundingClientRect();
  if (!c) return null;
  // the text line crossing height y: look at the text of the block element there
  for (const x of [c.left + c.width * 0.3, c.left + c.width * 0.6, c.left + 40]) {
    const el = document.elementFromPoint(x, y);
    if (!el || !flow.col.contains(el)) continue;
    const block = el.closest(BLOCKS) || el;
    const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const r = document.createRange();
    let n;
    while ((n = w.nextNode())) {
      r.selectNodeContents(n);
      for (const q of r.getClientRects()) if (q.height > 0 && q.top < y && q.bottom > y) return q;
    }
  }
  return null;
}
function flowTurn(dir) {
  const v = viewer.getBoundingClientRect();
  if (dir > 0) {
    // the part-visible line at the bottom starts the next page; in a gap between paragraphs nothing is cut
    const cut = lineAt(v.bottom - 2);
    const to = cut && cut.top > v.top + 40 ? cut.top - 2 : v.bottom - 2;
    viewer.scrollTop += to - v.top;
  } else {
    viewer.scrollTop -= viewer.clientHeight - 14;
    const cut = lineAt(v.top + 2);
    if (cut && cut.top < v.top) viewer.scrollTop += cut.bottom - v.top;
  }
  updateFlowMask();
}
function updateFlowMask() {
  let m = $("#flow-mask");
  if (!(kind === "flow" && paged() && book)) { m?.remove(); return; }
  const v = viewer.getBoundingClientRect(), cut = lineAt(v.bottom - 2);
  if (!m) { m = document.createElement("div"); m.id = "flow-mask"; document.body.appendChild(m); }
  const top = cut && cut.top > v.top + 40 ? cut.top - 2 : v.bottom;
  Object.assign(m.style, { left: `${v.left}px`, width: `${v.width}px`, top: `${top}px`, height: `${Math.max(0, v.bottom - top)}px` });
}
viewer.addEventListener("scroll", () => { cancelAnimationFrame(updateFlowMask.raf); updateFlowMask.raf = requestAnimationFrame(updateFlowMask); }, { passive: true });
new ResizeObserver(() => requestAnimationFrame(updateFlowMask)).observe(viewer);
$("#main").addEventListener("transitionend", updateFlowMask);
function turnPage(dir) {
  turnPage.at = performance.now();
  if (kind === "flow") flowTurn(dir);
  else if (pages.length) goToPage(currentPage + dir);
  if (theme !== "eink") viewer.animate([{ transform: `translateX(${dir * 36}px)`, opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 180, easing: "ease-out" });
}

// offline: cache the app with a service worker (not on localhost while developing)
if ("serviceWorker" in navigator && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname) || new URLSearchParams(location.search).has("sw")) {
  navigator.serviceWorker?.register("sw.js").catch((e) => console.warn("[kodread] offline cache", e));
  // a new version took over: this tab still runs the old code until it reloads
  if (navigator.serviceWorker?.controller) navigator.serviceWorker.addEventListener("controllerchange", () => {
    const t = document.createElement("button");
    t.className = "toast update";
    t.textContent = "Kodread was updated · tap to reload";
    t.onclick = () => location.reload();
    document.body.appendChild(t);
  }, { once: true });
}
addEventListener("offline", () => toast("You're offline. Your books still work; running Go/C/Java needs the internet."));

// ======================================================== start
setTheme(ls.get("reader:theme", ls.get("reader:dark", false) ? "dark" : "light"));
applyFlowPrefs();
(async () => {
  const m = location.hash.match(/b=([^&]+)/);
  if (m) {
    const rec = await DB.get(decodeURIComponent(m[1]));
    if (rec) return openBook(rec);
  }
  showHome();
})();
