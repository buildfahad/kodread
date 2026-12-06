---
id: D13
kind: decision
date: 2026-12-06
title: "Narration uses only the browser's own speech voices; Kokoro and Piper removed"
status: active
supersedes: [D9, D12]
superseded_by: []
tags: [narration, tts]
files: [lib/narrator.js, reader.js, sw.js, README.md]
summary: "Kokoro WebGPU garbled clips (23x spike, flat buzz, repeatable), Piper robotic; device voices (Edge Ava) are better, free, no download"
---

### D13 — Narration: device voices only

**What was decided.**
- `lib/narrator.js` speaks through `speechSynthesis` only. `lib/narrator-worker.js`
  (Kokoro, Piper, the `<audio>` clip player, WAV conversion) is deleted.
- **Default voice:** `rankVoices()` sorts the device's voices by language match,
  then Ava, then other "Natural" voices. A saved choice (`kodread:narrDevVoice`) wins.
- **Cleanup:** `reader.js` deletes the `kodread-voices`, `transformers-cache` and
  `kokoro-voices` caches on load, so the old 326 MB and 60 MB downloads are freed.
- `sw.js` VERSION is `kodread-v17`; README's Listen line no longer mentions models.

**Why.**
- Kokoro (fp32, WebGPU) returned bad clips in the real app on Learning Go.
  Clip "Installing the Go Tools To build Go code…" had a 23.13 sample spike in its
  first millisecond and a flat, buzzy body (peak 0.09 each second, crest factor
  about 4.9, against 7 to 11 for good clips). The same text gave the same bad clip
  again in a fresh worker, and one clip that had been fine turned bad after it.
  Eight identical requests in a row were bit-identical, so repeated calls alone
  are not the cause.
- Piper was clean but robotic (D9's own table).
- Edge's online "Natural" voices, Ava first, sound better, cost nothing and need
  no download. Text goes to Microsoft's voice service as it does in Edge's Read
  Aloud; nothing is sent by Kodread itself.

**What this rules out.**
- Downloaded or in-browser TTS models, and cloud TTS (still against D1).
- Anything that depends on an `<audio>` clip: lock-screen controls and
  screen-off playback are whatever the browser gives `speechSynthesis`.

**To revisit:** a local model with a garble check on its output (peak above 1,
or crest factor under about 5, then retry or split), or a paid opt-in voice in the relay.
