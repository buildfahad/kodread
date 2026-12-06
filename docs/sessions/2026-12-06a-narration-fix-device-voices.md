---
id: 2026-12-06a
kind: session
date: 2026-12-06
title: "Narration: PDF start bug fixed, Kokoro garble found, Kokoro and Piper removed for device voices"
status: active
tags: [narration, tts, pdf, highlight, deploy]
files: [lib/narrator.js, reader.js, reader.css, sw.js, README.md]
decisions: [D13]
summary: "Fixed tl scope bug stopping PDF narration; Kokoro garble found; Kokoro and Piper removed, device voices only (D13)"
---

## 2026-12-06 (a) — Narration

**Prompted by the user:** asked whether Edge's Ava voice could be improved or replaced by a free model, then reported "none of the voices are working" after a cloud session's highlight fixes ("it just stays there nothing plays"), then "it worked for 2 batches then third is again gargle", then "remove both models, keep the device voices".

**Not logged before (from a cloud session, dated today):** `a7e2f8f`, `779e1df`, `bf22586`.
- `a7e2f8f`: the PDF text layer's `color: transparent` rule for `::highlight(narr-word/narr-sentence)` out-ranks the dark-theme rule (`reader.css`), so the word is not drawn twice.
- `779e1df`: `Narrator.rebind(el)` re-points a block's text nodes after a theme change redraws a PDF page; `pdfBlocks` gives each block a `renew()` and `renderPage` calls `rebind` while narrating.
- `bf22586`: the spoken word gets `-webkit-text-stroke` (bolder).
I did not test these three; I only read the diffs.

**What changed**
- **Bug fix** (`b87e6b5`, `reader.js` `pdfBlocks`): `779e1df` used `tl`, declared with `const` inside an `if` block, outside it. Every PDF narration start threw `ReferenceError`, so nothing played. It now reads `page.el.querySelector(".textLayer")` (`tl0`). EPUB/Markdown (`flowBlocks`) were not affected.
- **Garble finding:** with Learning Go in the real app on the live site, Kokoro fp32 WebGPU gave a bad clip for "Installing the Go Tools To build Go code…": a 23.13 sample spike in the first millisecond and a flat body (peak 0.09 per second, crest factor ~4.9; good clips 7 to 11). The same text was bad again in a fresh worker, and a clip that had been fine turned bad after it. Eight identical requests were bit-identical, and eight varied book sentences were clean. Cause not found (text- or sequence-dependent).
- **Removal** (`b0c8f08`, D13): `lib/narrator-worker.js` deleted; `lib/narrator.js` is `speechSynthesis` only (no worker, `<audio>` player, WAV, `wordTimes`, engines); new `rankVoices()` orders device voices by language, then Ava, then "Natural"; `reader.js` `fillVoices`/`narrState` simplified and deletes the caches `kodread-voices`, `transformers-cache`, `kokoro-voices` on load; `sw.js` `kodread-v17`; README Listen line.
- Earlier this session `sw.js` went to `kodread-v16` with the bug fix.
- **Browser cleanup:** removed the Piper voice and Kokoro model my tests added to the live origin's caches; deleted scratch files.

**Verified** (Edge via the Chrome extension):
- Live site: Piper and Kokoro each synthesised audio in a worker; Kokoro clips in the real app on Learning Go were recorded and measured.
- Local build of the final code, test PDF, real click on Listen: Ava Multilingual selected by default, speaking, word highlight present, status "Finished." at the end, no errors. The earlier default (`William Multilingual`) gave `synthesis-failed` in this browser.
- Pre-removal local run: with the `tl0` fix Listen reached "Page 1", highlighted the sentence and began loading the model.

**Not verified:**
- the live site on v17 (pushed; I did not wait for Pages or reload it);
- device-voice narration on Learning Go itself, and PDF theme-redraw `rebind`;
- the three cloud-session highlight commits;
- any phone.

**Discussed, not done:** Ava itself can only be tuned through Azure Speech SSML (paid past the free tier, text leaves the device); Edge Read Aloud exposes no controls.
