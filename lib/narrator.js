// Read the book aloud, following along on the page.
//
// Three voice engines:
//   kokoro  Kokoro-82M on the GPU (WebGPU), in lib/narrator-worker.js: the most lifelike, ~326 MB once
//   piper   Piper voices on the CPU, same worker: natural and fast on phones, ~60 MB per voice once
//   device  the browser's own speech voices (speechSynthesis): instant, quality varies by device
// Both downloaded engines work offline afterwards and keep playing with the screen off.
//
// The reader hands us text one block at a time (a paragraph, or a PDF page's text layer) as
// DOM text nodes, so the sentence and word being spoken can be highlighted in place with the
// CSS Custom Highlight API (no changes to the book's DOM), plus a rail in the margin.

export const VOICES = [
  // Kokoro (needs WebGPU)
  { engine: "kokoro", id: "af_heart", name: "Heart", note: "US · warm" },
  { engine: "kokoro", id: "af_bella", name: "Bella", note: "US · bright" },
  { engine: "kokoro", id: "af_nicole", name: "Nicole", note: "US · soft, close" },
  { engine: "kokoro", id: "am_michael", name: "Michael", note: "US · calm" },
  { engine: "kokoro", id: "am_fenrir", name: "Fenrir", note: "US · deep" },
  { engine: "kokoro", id: "am_puck", name: "Puck", note: "US · lively" },
  { engine: "kokoro", id: "bf_emma", name: "Emma", note: "UK · clear" },
  { engine: "kokoro", id: "bf_isabella", name: "Isabella", note: "UK · gentle" },
  { engine: "kokoro", id: "bm_george", name: "George", note: "UK · classic" },
  { engine: "kokoro", id: "bm_fable", name: "Fable", note: "UK · storyteller" },
  // Piper (any device)
  { engine: "piper", id: "en_US-lessac-medium", name: "Lessac", note: "US · narrator" },
  { engine: "piper", id: "en_US-amy-medium", name: "Amy", note: "US · warm" },
  { engine: "piper", id: "en_US-kristin-medium", name: "Kristin", note: "US · bright" },
  { engine: "piper", id: "en_US-ryan-medium", name: "Ryan", note: "US · steady" },
  { engine: "piper", id: "en_US-joe-medium", name: "Joe", note: "US · relaxed" },
  { engine: "piper", id: "en_GB-alba-medium", name: "Alba", note: "UK · gentle" },
  { engine: "piper", id: "en_GB-cori-medium", name: "Cori", note: "UK · clear" },
  { engine: "piper", id: "en_GB-northern_english_male-medium", name: "Northern", note: "UK · male" },
];
const DEFAULT_VOICE = { kokoro: "af_heart", piper: "en_US-lessac-medium" };
let gpuP = null;
// Kokoro is for computers: on phones its 326 MB download is too big and mobile GPUs garble it.
export const isPhone = () => matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 820;
export const hasWebGPU = () => (gpuP ||= (async () => { if (isPhone()) return false; try { return !!(navigator.gpu && (await navigator.gpu.requestAdapter())); } catch { return false; } })());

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

// estimated word timings across a clip: longer words and punctuation pauses take longer
function wordTimes(text) {
  const words = [];
  const re = /[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu;
  let m, total = 0;
  while ((m = re.exec(text))) {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 2);
    const w = 2.2 + m[0].length + (/[.!?]/.test(after) ? 6 : /[,;:—]/.test(after) ? 3.5 : 0);
    words.push({ s: m.index, e: m.index + m[0].length, w, at: total });
    total += w;
  }
  for (const x of words) { x.from = x.at / total; x.to = (x.at + x.w) / total; }
  return words;
}

export class Narrator {
  // nextBlock(): Promise<{ nodes: Text[], joiner, where }> | null — the reader's text, in order
  constructor({ viewer, onState }) {
    this.viewer = viewer;
    this.onState = onState || (() => {});
    this.engine = localStorage.getItem("kodread:narrEngine2") || null; // null: pick on first use
    if (this.engine === "kokoro" && isPhone()) this.engine = null;
    this.voices = { kokoro: localStorage.getItem("kodread:voice:kokoro") || DEFAULT_VOICE.kokoro, piper: localStorage.getItem("kodread:voice:piper") || DEFAULT_VOICE.piper };
    this.pending = new Map();
    this.ready = new Set(); // "engine:voice" loaded in the worker
    this.speed = +(localStorage.getItem("kodread:narrSpeed") || 1);
    this.deviceVoice = localStorage.getItem("kodread:narrDevVoice") || "";
    this.state = "idle"; // idle | loading | playing | paused
    this.gen = 0;
    this.chunks = [];
    this.i = 0;
    this.audio = new Map(); // chunk index -> AudioBuffer | Promise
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

  get voice() { return this.voices[this.engine]; }
  async pickEngine() {
    if (!this.engine) this.engine = (await hasWebGPU()) ? "kokoro" : "piper";
    return this.engine;
  }
  get modelReady() { return this.ready.has(this.engine === "kokoro" ? "kokoro" : `piper:${this.voice}`); }

  // ---------------- downloaded voices (worker)
  worker() {
    if (this._worker) return this._worker;
    const w = (this._worker = new Worker(new URL("./narrator-worker.js", import.meta.url), { type: "module" }));
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") { if (this.state === "loading") this.set("loading", { progress: m.total ? m.loaded / m.total : null, loaded: m.loaded, total: m.total, what: m.what }); }
      else if (m.type === "ready") this.ready.add(m.engine === "kokoro" ? "kokoro" : `piper:${m.voice}`);
      else if (m.type === "audio") this.pending.get(m.id)?.res(m);
      else if (m.type === "error") {
        if (m.id != null) this.pending.get(m.id)?.rej(new Error(m.message));
        else { this.loadErr = m.message; this.onState({ state: this.state, error: m.message }); }
      }
    };
    return w;
  }
  synth(i) {
    if (this.audio.has(i)) return this.audio.get(i);
    const c = this.chunks[i];
    const id = `${this.gen}:${i}`;
    const p = new Promise((res, rej) => this.pending.set(id, { res, rej })).then((m) => {
      this.pending.delete(id);
      const duration = m.audio.length / m.rate;
      this.rtf = m.ms / 1000 / duration; // >1 means slower than real time
      const clip = { url: URL.createObjectURL(wav(m.audio, m.rate)), duration };
      if (this.audio.get(i) === p) this.audio.set(i, clip); else URL.revokeObjectURL(clip.url);
      return clip;
    });
    p.catch(() => {});
    this.audio.set(i, p);
    this.worker().postMessage({ type: "speak", id, gen: this.gen, engine: this.engine, text: this.textOf(c), voice: this.voice, speed: this.speed });
    return p;
  }
  // One <audio> element plays every clip. Unlike Web Audio, phones keep an <audio> element
  // playing with the screen off, and show its controls on the lock screen (Media Session).
  player() {
    if (this.el) return this.el;
    this.el = new Audio();
    this.el.preload = "auto";
    this.el.setAttribute("playsinline", "");
    return this.el;
  }
  // called from the click that starts narration: lets iOS/Android play later, after async work
  unlock() {
    const el = this.player();
    if (this.unlocked) return;
    el.src = URL.createObjectURL(wav(new Float32Array(2400), 24000));
    el.play().then(() => { el.pause(); this.unlocked = true; }, () => {});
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
    if (this.engine !== "device") this.unlock();
    await this.pickEngine();
    await this.playFrom(0);
  }

  async playFrom(i) {
    const g = ++this.gen;
    this.stopSound();
    this.dropClips();
    this._worker?.postMessage({ type: "reset", gen: this.gen });
    if (!(await this.ensure(i))) return this.finish();
    if (g !== this.gen) return;
    this.i = i;
    this.paint(i, null);
    if (this.engine === "device") return this.speakDevice(i, g);
    if (!this.modelReady) { this.set("loading", { progress: null }); this.worker().postMessage({ type: "load", engine: this.engine, voice: this.voice }); }
    for (let k = i; k < i + 1 + AHEAD; k++) if (await this.ensure(k)) this.synth(k);
    let clip;
    try { clip = await this.synth(i); } catch (e) { if (g === this.gen) this.set("idle", { error: e.message }); return; }
    if (g !== this.gen) return;
    this.playClip(i, clip, g);
  }

  playClip(i, clip, g) {
    const el = this.player();
    el.onended = el.ontimeupdate = null;
    el.src = clip.url;
    el.playbackRate = 1;
    el.play().then(() => g === this.gen && this.set("playing"), (e) => g === this.gen && this.set("paused", { error: e.name === "NotAllowedError" ? "Tap play to start the audio." : e.message }));
    this.playing = { i, el };
    const words = wordTimes(this.textOf(this.chunks[i]));
    const map = this.wordMap(i);
    const tick = () => {
      if (g !== this.gen || this.playing?.el !== el || el.src !== clip.url) return;
      const f = el.currentTime / (el.duration || clip.duration);
      const w = words.find((x) => f >= x.from && f < x.to);
      if (w) this.paintWord(i, map(w.s), map(w.e));
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
    // prepare what comes next
    for (let k = i + 1; k <= i + AHEAD; k++) this.ensure(k).then((ok) => ok && g === this.gen && this.synth(k));
    el.onended = async () => {
      if (g !== this.gen || el.src !== clip.url) return;
      el.onended = null;
      cancelAnimationFrame(this.raf);
      URL.revokeObjectURL(clip.url);
      this.audio.delete(i);
      if (!(await this.ensure(i + 1))) return this.finish();
      this.i = i + 1;
      this.paint(this.i, null);
      let next;
      try {
        const p = this.synth(this.i);
        if (!(this.audio.get(this.i)?.url)) { this.set("loading", { buffering: true }); }
        next = await p;
      } catch (e) { return this.set("idle", { error: e.message }); }
      if (g !== this.gen) return;
      this.playClip(this.i, next, g);
    };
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
    const v = speechSynthesis.getVoices().find((x) => x.voiceURI === this.deviceVoice);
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
    if (this.engine === "device") speechSynthesis.pause(); else this.el?.pause();
    this.set("paused");
  }
  resume() {
    if (this.state !== "paused") return;
    if (this.engine === "device") speechSynthesis.resume(); else this.el?.play();
    this.set("playing");
  }
  toggle() { this.state === "playing" ? this.pause() : this.state === "paused" ? this.resume() : null; }
  next() { if (this.state !== "idle") this.playFrom(this.i + 1); }
  prev() { if (this.state !== "idle") this.playFrom(Math.max(0, this.i - 1)); }
  setVoice(engine, v) {
    if (engine !== "device") { this.voices[engine] = v; localStorage.setItem("kodread:voice:" + engine, v); this.unlock(); }
    else this.deviceVoice = v, localStorage.setItem("kodread:narrDevVoice", v);
    this.engine = engine;
    localStorage.setItem("kodread:narrEngine2", engine);
    this.restartHere();
  }
  setDeviceVoice(v) { this.deviceVoice = v; localStorage.setItem("kodread:narrDevVoice", v); this.restartHere(); }
  setSpeed(s) { this.speed = s; localStorage.setItem("kodread:narrSpeed", String(s)); this.restartHere(); }

  restartHere() { if (this.state !== "idle") this.playFrom(this.i); }
  stopSound() {
    cancelAnimationFrame(this.raf);
    if (this.el) { this.el.onended = null; this.el.pause(); }
    this.playing = null;
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  }
  stop() {
    this.gen++;
    this._worker?.postMessage({ type: "reset", gen: this.gen });
    this.stopSound();
    this.dropClips();
    this.clearPaint();
    if (this.state !== "idle") this.set("idle");
  }
  dropClips() {
    for (const c of this.audio.values()) if (c?.url) URL.revokeObjectURL(c.url);
    this.audio.clear();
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

// Float32 mono samples -> a 16-bit WAV file
function wav(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, t) => { for (let k = 0; k < t.length; k++) v.setUint8(o + k, t.charCodeAt(k)); };
  str(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let k = 0, o = 44; k < samples.length; k++, o += 2) { const x = Math.max(-1, Math.min(1, samples[k])); v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  return new Blob([buf], { type: "audio/wav" });
}
