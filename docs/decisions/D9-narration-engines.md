---
id: D9
kind: decision
date: 2026-12-01
title: "Narration: Kokoro fp32 on WebGPU where a GPU exists, Piper voices on the CPU elsewhere, played through an <audio> element"
status: superseded
supersedes: []
superseded_by: [D13]
tags: [narration, tts, webgpu, mobile]
files: [lib/narrator.js, lib/narrator-worker.js, reader.js, reader.css, index.html]
summary: "Kokoro q8 ran 2.5-3.4x slower than real time; fp32 WebGPU 0.23x, Piper 0.19x; <audio> keeps playing screen-off"
---

### D9 — Narration engines

**What was decided** (the user picked "Kokoro + Piper").
- **`kokoro`:** kokoro-js 1.2.1 with `device: "webgpu"`, `dtype: "fp32"`
  (326 MB once). The default when `navigator.gpu.requestAdapter()` succeeds.
- **`piper`:**
  - onnxruntime-web 1.20.1 on wasm, plus the piper phonemizer
    (`@mintplex-labs/piper-tts-web@1.0.5` chunk and
    `@diffusionstudio/piper-wasm@1.0.0` data).
  - Voices from the `diffusionstudio/piper-voices` repo on Hugging Face,
    about 60 MB each, cached in the `kodread-voices` Cache.
  - The default without WebGPU.
- **`device`:** speechSynthesis, an instant option with no download.
- **Playback:** clips become WAV blobs played by one reused `<audio>`
  element, which is unlocked on the click that starts narration. Media Session
  provides the lock-screen controls.
- **Highlight:**
  - `::highlight(narr-sentence)` for the sentence and `::highlight(narr-word)`
    for the word, via the CSS Custom Highlight API (no changes to the book's DOM).
  - A `.narr-rail` bar in the margin.
  - Word timing is estimated from word length and punctuation (`wordTimes`).

**Why** (measured in the user's Chrome; 8 cores, NVIDIA Pascal, no shader-f16):

| Setup | Speech generated | Time taken |
|---|---|---|
| Kokoro q8, wasm, single thread | 10.4 s | 35 s |
| Kokoro q8, wasm, cross-origin isolated | 10.4 s | 26 s |
| Kokoro q8, WebGPU | 11.5 s | 26 s |
| Kokoro fp32, WebGPU | 10.6 s | 2.5 s |
| Piper lessac-medium, CPU | 8.2 s | 1.6 s |

Web Audio gets suspended with the screen off, especially on iOS; an `<audio>`
element keeps playing.

**What this rules out.**
- Kokoro q8 (the 92 MB model) anywhere.
- Kokoro on CPU.
- Cloud TTS: it costs money and would send the book's text to a third party,
  against D1.
- Cross-origin-isolation headers added by the service worker: they gave too
  little to justify the risk.

**Known limits.**
- Hugging Face's bot check (AWS WAF, 405 "Human Verification") blocks
  headless test browsers. Narration can only be tested in a real browser.
