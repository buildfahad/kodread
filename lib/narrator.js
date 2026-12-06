// Read the book aloud, following along on the page, using the browser's own speech voices
// (speechSynthesis): instant, nothing to download, quality varies by device.
//
// The reader hands us text one block at a time (a paragraph, or a PDF page's text layer) as
// DOM text nodes, so the sentence and word being spoken can be highlighted in place with the
// CSS Custom Highlight API (no changes to the book's DOM), plus a rail in the margin.

// device voices, best first: this language, then Ava, then other "Natural" (neural) voices, then the rest
export function rankVoices(list, lang = navigator.language || "en") {
  const l = lang.slice(0, 2), score = (v) => (v.lang.startsWith(l) ? 100 : 0) + (v.lang.replace("_", "-") === lang ? 20 : 0) + (/\bAva\b/.test(v.name) ? 10 : 0) + (/Natural/.test(v.name) ? 5 : 0);
  return [...list].sort((a, b) => score(b) - score(a));
}

const MAX_CHUNK = 260; // characters per spoken piece: whole sentences, grouped up to this
const AHEAD = 2;       // pieces synthesised ahead of the one playing

const seg = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "sentence" }) : null;

// a block of text nodes -> one string, with a map back to the nodes
function flatten(nodes, joiner) {
  let text = "";
  const map = [];
  for (const node of nodes) {
    const t = node.nodeValue;
    if (!t) continue;
    if (text && joiner && !/[\s-]$/.test(text) && !/^\s/.test(t)) text += joiner;
    map.push({ node, at: text.length, len: t.length });
    text += t;
  }
  return { text, map };
}
function pos(map, off) {
  let lo = 0, hi = map.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (map[mid].at <= off) lo = mid; else hi = mid - 1; }
  const m = map[lo];
  return { node: m.node, offset: Math.max(0, Math.min(m.len, off - m.at)) };
}
function rangeOf(map, s, e) {
  const a = pos(map, s), b = pos(map, e);
  const r = document.createRange();
  try { r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset); } catch { return null; }
  return r;
}

function sentences(text) {
  if (seg) return [...seg.segment(text)].map((x) => ({ s: x.index, e: x.index + x.segment.length }));
  const out = [];
  const re = /[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g;
  let m;
  while ((m = re.exec(text))) out.push({ s: m.index, e: m.index + m[0].length });
  return out;
}

// split a block into spoken pieces: whole sentences, grouped to ~MAX_CHUNK; very long sentences split at commas
function chunksOf(block) {
  const out = [];
  let cur = null;
  const push = (s, e) => {
    while (e > s && /\s/.test(block.text[e - 1])) e--;
    while (s < e && /\s/.test(block.text[s])) s++;
    if (e > s && /[\p{L}\p{N}]/u.test(block.text.slice(s, e))) out.push({ block, s, e });
  };
  for (const { s, e } of sentences(block.text)) {
    if (e - s > MAX_CHUNK * 1.6) {
      if (cur) { push(cur.s, cur.e); cur = null; }
      let a = s;
      const re = /[,;:—]\s+/g;
      re.lastIndex = s;
      let m;
      while ((m = re.exec(block.text)) && m.index < e) {
        if (m.index + m[0].length - a > MAX_CHUNK) { push(a, m.index + 1); a = m.index + m[0].length; }
      }
      push(a, e);
      continue;
    }
    if (cur && e - cur.s <= MAX_CHUNK) cur.e = e;
    else { if (cur) push(cur.s, cur.e); cur = { s, e }; }
  }
  if (cur) push(cur.s, cur.e);
  return out;
}

export class Narrator {
  // nextBlock(): Promise<{ nodes: Text[], joiner, where }> | null — the reader's text, in order
  constructor({ viewer, onState }) {
    this.viewer = viewer;
    this.onState = onState || (() => {});
    this.speed = +(localStorage.getItem("kodread:narrSpeed") || 1);
    this.deviceVoice = localStorage.getItem("kodread:narrDevVoice") || "";
    this.state = "idle"; // idle | playing | paused
    this.gen = 0;
    this.chunks = [];
    this.i = 0;
    this.rail = document.createElement("div");
    this.rail.className = "narr-rail";
    this.hl = typeof CSS !== "undefined" && CSS.highlights ? { s: new Highlight(), w: new Highlight() } : null;
    if (this.hl) { CSS.highlights.set("narr-sentence", this.hl.s); CSS.highlights.set("narr-word", this.hl.w); }
    this.userScrollAt = 0;
    viewer.addEventListener("wheel", () => (this.userScrollAt = performance.now()), { passive: true });
    viewer.addEventListener("touchmove", () => (this.userScrollAt = performance.now()), { passive: true });
    this.mediaSession();
  }

  set(state, extra = {}) {
    this.state = state;
    if (navigator.mediaSession) navigator.mediaSession.playbackState = state === "playing" ? "playing" : state === "paused" ? "paused" : "none";
    this.onState({ state, ...extra });
  }

  textOf(c) {
    // say "and" for "&", drop footnote markers like [12]
    return c.block.text.slice(c.s, c.e).replace(/\s+/g, " ").replace(/\[\d+\]/g, "").replace(/&/g, " and ");
  }

  // ---------------- reading position
  async ensure(i) {
    while (this.chunks.length <= i && !this.ended) {
      const b = await this.nextBlock();
      if (!b) { this.ended = true; break; }
      const flat = flatten(b.nodes, b.joiner);
      if (!flat.text.trim()) continue;
      const block = { ...flat, where: b.where, el: b.el, renew: b.renew };
      let cs = chunksOf(block);
      if (b.startNode) {
        // start mid-block: drop the pieces before the starting point
        const off = flat.map.find((m) => m.node === b.startNode);
        if (off) { const at = off.at + (b.startOffset || 0); cs = cs.filter((c) => c.e > at); if (cs[0] && cs[0].s < at) { const sents = sentences(flat.text).filter((x) => x.e > at); if (sents[0]) cs[0].s = Math.max(cs[0].s, sents[0].s); } }
      }
      this.chunks.push(...cs);
    }
    return i < this.chunks.length;
  }

  async start(nextBlock, title = "") {
    this.stop();
    this.nextBlock = nextBlock;
    this.title = title;
    this.ended = false;
    this.chunks = [];
    this.i = 0;
    if (navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({ title: title || "Kodread", artist: "Kodread narration" });
    await this.playFrom(0);
  }

  async playFrom(i) {
    const g = ++this.gen;
    this.stopSound();
    if (!(await this.ensure(i))) return this.finish();
    if (g !== this.gen) return;
    this.i = i;
    this.paint(i, null);
    this.speakDevice(i, g);
  }

  // offsets in the spoken text -> offsets in the block (the spoken text squeezes whitespace)
  wordMap(i) {
    const c = this.chunks[i];
    const raw = c.block.text.slice(c.s, c.e);
    const idx = [];
    let spoken = "";
    for (let k = 0; k < raw.length; k++) {
      if (/\s/.test(raw[k]) && /\s$/.test(spoken)) continue;
      idx[spoken.length] = k;
      spoken += /\s/.test(raw[k]) ? " " : raw[k];
    }
    idx[spoken.length] = raw.length;
    // footnote markers and "&" were changed: fall back to proportional mapping when lengths differ
    const said = this.textOf(c);
    return (o) => c.s + (said.length === spoken.length ? idx[o] ?? raw.length : Math.round((o / said.length) * raw.length));
  }

  // ---------------- device voices
  speakDevice(i, g) {
    const c = this.chunks[i];
    const u = new SpeechSynthesisUtterance(this.textOf(c));
    const all = speechSynthesis.getVoices(), v = all.find((x) => x.voiceURI === this.deviceVoice) || rankVoices(all)[0];
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = this.speed;
    const map = this.wordMap(i);
    u.onboundary = (e) => {
      if (g !== this.gen || e.name !== "word") return;
      const len = e.charLength || (this.textOf(c).slice(e.charIndex).match(/^\S+/) || [""])[0].length;
      this.paintWord(i, map(e.charIndex), map(e.charIndex + len));
    };
    u.onend = async () => {
      if (g !== this.gen) return;
      if (!(await this.ensure(i + 1))) return this.finish();
      this.i = i + 1;
      this.paint(this.i, null);
      this.speakDevice(this.i, g);
    };
    u.onerror = (e) => { if (g === this.gen && e.error !== "interrupted" && e.error !== "canceled") this.set("idle", { error: `Speech failed: ${e.error}` }); };
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
    this.utter = u;
    this.set("playing");
    for (let k = i + 1; k <= i + AHEAD; k++) this.ensure(k);
  }

  // ---------------- controls
  pause() {
    if (this.state !== "playing") return;
    speechSynthesis.pause();
    this.set("paused");
  }
  resume() {
    if (this.state !== "paused") return;
    speechSynthesis.resume();
    this.set("playing");
  }
  toggle() { this.state === "playing" ? this.pause() : this.state === "paused" ? this.resume() : null; }
  next() { if (this.state !== "idle") this.playFrom(this.i + 1); }
  prev() { if (this.state !== "idle") this.playFrom(Math.max(0, this.i - 1)); }
  setDeviceVoice(v) { this.deviceVoice = v; localStorage.setItem("kodread:narrDevVoice", v); this.restartHere(); }
  setSpeed(s) { this.speed = s; localStorage.setItem("kodread:narrSpeed", String(s)); this.restartHere(); }

  restartHere() { if (this.state !== "idle") this.playFrom(this.i); }
  stopSound() {
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  }
  stop() {
    this.gen++;
    this.stopSound();
    this.clearPaint();
    if (this.state !== "idle") this.set("idle");
  }
  finish() { this.stop(); this.onState({ state: "idle", finished: true }); }

  // ---------------- highlight + rail + follow
  clearPaint() {
    this.hl?.s.clear(); this.hl?.w.clear();
    this.rail.remove();
  }
  paint(i) {
    const c = this.chunks[i];
    if (!c) return;
    const r = rangeOf(c.block.map, c.s, c.e);
    this.hl?.w.clear();
    if (!r) return;
    if (this.hl) { this.hl.s.clear(); this.hl.s.add(r); }
    this.moveRail(r, c.block);
    this.follow(r);
    this.onState({ state: this.state, where: c.block.where, index: i });
  }
  // a page was re-drawn (e.g. theme change), so its text nodes are new: point the blocks at them and repaint
  rebind(el) {
    let hit = false;
    for (const b of new Set(this.chunks.map((c) => c.block))) {
      if (b.el !== el || !b.renew || b.map.every((m) => m.node.isConnected)) continue;
      const nodes = b.renew();
      if (nodes?.length !== b.map.length) continue;
      b.map.forEach((m, k) => { m.node = nodes[k]; });
      hit = true;
    }
    if (!hit || !this.chunks[this.i] || this.chunks[this.i].block.el !== el) return;
    this.paint(this.i);
    if (this.wordAt && this.wordAt[0] === this.i) { this.lastWord = null; this.paintWord(...this.wordAt); }
  }
  paintWord(i, s, e) {
    if (!this.hl) return;
    const c = this.chunks[i];
    if (this.lastWord === `${i}:${s}`) return;
    this.lastWord = `${i}:${s}`;
    this.wordAt = [i, s, e];
    const r = rangeOf(c.block.map, s, e);
    this.hl.w.clear();
    if (r) this.hl.w.add(r);
  }
  moveRail(r, block) {
    const rects = [...r.getClientRects()].filter((x) => x.width > 0 && x.height > 0);
    if (!rects.length) return this.rail.remove();
    const v = this.viewer.getBoundingClientRect();
    const top = Math.min(...rects.map((x) => x.top)), bottom = Math.max(...rects.map((x) => x.bottom));
    const col = block.el?.closest(".flow-col, .page") || block.el;
    const left = (col ? col.getBoundingClientRect().left : Math.min(...rects.map((x) => x.left))) - v.left + this.viewer.scrollLeft;
    if (!this.rail.isConnected) { this.rail.classList.add("fresh"); this.viewer.appendChild(this.rail); }
    this.rail.style.setProperty("--x", `${Math.max(4, left - 14)}px`);
    this.rail.style.setProperty("--y", `${top - v.top + this.viewer.scrollTop - 3}px`);
    this.rail.style.setProperty("--h", `${bottom - top + 6}px`);
    requestAnimationFrame(() => this.rail.classList.remove("fresh"));
  }
  follow(r) {
    if (performance.now() - this.userScrollAt < 6000) return; // the reader is looking elsewhere
    if (this.onFollow?.(r)) return; // the reader turns pages itself
    const b = r.getBoundingClientRect(), v = this.viewer.getBoundingClientRect();
    if (!b.height) return;
    if (b.top < v.top + 60 || b.bottom > v.bottom - 120) this.viewer.scrollTo({ top: this.viewer.scrollTop + (b.top - v.top) - v.height * 0.28, behavior: "smooth" });
  }

  mediaSession() {
    const ms = navigator.mediaSession;
    if (!ms) return;
    const h = { play: () => this.resume(), pause: () => this.pause(), nexttrack: () => this.next(), previoustrack: () => this.prev(), stop: () => this.stop() };
    for (const [k, fn] of Object.entries(h)) { try { ms.setActionHandler(k, fn); } catch {} }
  }
}
