// Narration voices, synthesised in this worker, fully in the browser. The book's text never
// leaves the device; only model files are downloaded, once, then kept for offline use.
//
//   kokoro  Kokoro-82M (Apache-2.0) on the GPU through WebGPU: the most lifelike voices.
//           The full-precision model (~326 MB) is needed: smaller ones run slowly on GPUs.
//   piper   Piper (MIT) voices on the CPU: ~60 MB each, fast enough for phones.

const KOKORO_JS = "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js";
const ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/";
const PHONEMIZE_JS = "https://cdn.jsdelivr.net/npm/@mintplex-labs/piper-tts-web@1.0.5/dist/piper-o91UDS6e.js";
const PHONEMIZE_WASM = "https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize";
const PIPER_VOICES = "https://huggingface.co/diffusionstudio/piper-voices/resolve/main/";

const progress = (loaded, total, what) => postMessage({ type: "progress", loaded, total, what });

// ---------------------------------------------------------------- Kokoro (WebGPU)
let kokoroP = null;
function kokoro() {
  return (kokoroP ||= (async () => {
    const { KokoroTTS } = await import(KOKORO_JS);
    const seen = {};
    return KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", {
      dtype: "fp32",
      device: "webgpu",
      progress_callback: (p) => {
        if (p.status !== "progress" || !p.total) return;
        seen[p.file] = [p.loaded, p.total];
        const [got, all] = Object.values(seen).reduce((a, [l, t]) => [a[0] + l, a[1] + t], [0, 0]);
        progress(got, all, "voice model");
      },
    });
  })().catch((e) => { kokoroP = null; throw e; }));
}

// ---------------------------------------------------------------- Piper (CPU)
async function cachedBlob(url, label) {
  const cache = await caches.open("kodread-voices");
  const hit = await cache.match(url);
  if (hit) return hit.blob();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't download the voice (${res.status}).`);
  const total = +res.headers.get("content-length") || 0;
  const reader = res.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (label) progress(got, total, label);
  }
  const blob = new Blob(parts);
  await cache.put(url, new Response(blob)).catch(() => {});
  return blob;
}

let ortP = null, phonP = null;
const piperModels = new Map();
function piperPath(id) {
  // en_US-lessac-medium -> en/en_US/lessac/medium/en_US-lessac-medium.onnx
  const [loc, name, quality] = id.split("-");
  return `${loc.split("_")[0]}/${loc}/${name}/${quality}/${id}.onnx`;
}
function piper(id) {
  if (!piperModels.has(id)) {
    const p = (async () => {
      const ort = await (ortP ||= import(ORT_BASE + "ort.wasm.min.mjs").then((m) => {
        const o = m.default || m;
        o.env.wasm.wasmPaths = ORT_BASE;
        o.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
        return o;
      }));
      const path = piperPath(id);
      const config = JSON.parse(await (await cachedBlob(PIPER_VOICES + path + ".json")).text());
      // the phonemizer data (~18 MB) is shared by all voices
      phonP ||= cachedBlob(PHONEMIZE_WASM + ".data", "pronunciation data").then(() => import(PHONEMIZE_JS));
      await phonP;
      const model = await cachedBlob(PIPER_VOICES + path, "voice");
      const session = await ort.InferenceSession.create(await model.arrayBuffer(), { executionProviders: ["wasm"] });
      return { ort, config, session };
    })();
    p.catch(() => piperModels.delete(id));
    piperModels.set(id, p);
  }
  return piperModels.get(id);
}
let dataUrl = null;
async function phonemes(text, voice) {
  const { createPiperPhonemize } = await phonP;
  // serve the data file from our cache so it loads offline too
  dataUrl ||= URL.createObjectURL(await cachedBlob(PHONEMIZE_WASM + ".data"));
  return new Promise((resolve, reject) => {
    createPiperPhonemize({
      print: (out) => { try { resolve(JSON.parse(out).phoneme_ids); } catch (e) { reject(e); } },
      printErr: (msg) => /warning/i.test(msg) || reject(new Error(msg)),
      locateFile: (f) => (f.endsWith(".wasm") ? PHONEMIZE_WASM + ".wasm" : f.endsWith(".data") ? dataUrl : f),
    }).then((m) => m.callMain(["-l", voice, "--input", JSON.stringify([{ text }]), "--espeak_data", "/espeak-ng-data"]), reject);
  });
}
async function piperSpeak(id, text, speed) {
  const { ort, config, session } = await piper(id);
  const ids = await phonemes(text, config.espeak.voice);
  const inf = config.inference || {};
  const feeds = {
    input: new ort.Tensor("int64", BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    input_lengths: new ort.Tensor("int64", BigInt64Array.from([BigInt(ids.length)])),
    scales: new ort.Tensor("float32", Float32Array.from([inf.noise_scale ?? 0.667, (inf.length_scale ?? 1) / speed, inf.noise_w ?? 0.8])),
  };
  if (Object.keys(config.speaker_id_map || {}).length) feeds.sid = new ort.Tensor("int64", BigInt64Array.from([0n]));
  const { output } = await session.run(feeds);
  return { audio: new Float32Array(output.data), rate: config.audio.sample_rate };
}

// ---------------------------------------------------------------- requests, one at a time
let chain = Promise.resolve();
let gen = 0; // bumped when playback jumps or stops: older requests are skipped
self.onmessage = (e) => {
  const m = e.data;
  if (m.type === "reset") { gen = m.gen; return; }
  if (m.type === "load") {
    const p = m.engine === "kokoro" ? kokoro() : piper(m.voice);
    p.then(() => postMessage({ type: "ready", engine: m.engine, voice: m.voice }), (err) => postMessage({ type: "error", message: String(err?.message || err) }));
    return;
  }
  if (m.type !== "speak") return;
  chain = chain.then(async () => {
    if (m.gen < gen) return;
    try {
      const t0 = performance.now();
      let audio, rate;
      if (m.engine === "kokoro") {
        const out = await (await kokoro()).generate(m.text, { voice: m.voice, speed: m.speed });
        audio = out.audio; rate = out.sampling_rate;
      } else ({ audio, rate } = await piperSpeak(m.voice, m.text, m.speed));
      postMessage({ type: "audio", id: m.id, audio, rate, ms: performance.now() - t0 }, [audio.buffer]);
    } catch (err) {
      postMessage({ type: "error", id: m.id, message: String(err?.message || err) });
    }
  });
};
