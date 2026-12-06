---
id: D12
kind: decision
date: 2026-12-01
title: "Kokoro only on computers; no cloud voices for now (Workers AI free tier too small)"
status: superseded
supersedes: []
superseded_by: [D13]
tags: [narration, tts, mobile, cloud]
files: [lib/narrator.js, reader.js]
summary: "Phones never offer or download Kokoro (326 MB, garbled after the first clip on a phone GPU); Aura free = ~7k chars/day, so no cloud TTS"
---

### D12 — Narration on phones; cloud voices rejected for now

**What was decided.**
- **`isPhone()`** (coarse pointer and screen under 820 px) makes `hasWebGPU()` false.
  So a phone never lists or downloads Kokoro, and a saved `kokoro` engine resets to Piper.
  Computers keep Kokoro (D9).
- **Cloud voices** (the planned relay `/tts`) are not built.

**Why — evidence.**
- **Kokoro on the phone:** the user heard Kokoro garble after about two sentences,
  i.e. after the first clip.
  - It started a 326 MB download on the phone.
  - On a desktop NVIDIA GPU it read a whole chapter cleanly (D9), so the cause is the mobile GPU path.
- **Cloudflare Workers AI:** the free tier is 10,000 neurons a day.
  - Deepgram Aura-1 costs about 1,364 neurons per 1k characters, so roughly 7,300 characters a day,
    about 4 book pages. Aura-2 costs twice that.
  - MeloTTS is cheap (about 18.6 neurons per audio minute) but is marked
    "planned deprecation", and it isn't better than Piper.
- Either would also send book text off the device, against D1's spirit.

**Rules out:** Kokoro on phones, and free-tier cloud TTS as a default. To revisit:
a paid key (Aura or Google Cloud TTS) in the relay, opt-in.
