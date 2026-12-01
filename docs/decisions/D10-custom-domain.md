---
id: D10
kind: decision
date: 2026-12-01
title: "Served at https://kodread.buildfahad.dev (GitHub Pages custom domain)"
status: active
supersedes: []
superseded_by: []
tags: [deploy, dns]
files: [CNAME]
summary: "DNS at name.com: CNAME kodread -> buildfahad.github.io (user-managed); CNAME file in repo; HTTPS enforced"
---

### D10 — Custom domain

**What was decided.**
- The site is served at `kodread.buildfahad.dev`.
- buildfahad.dev's DNS is at name.com, managed by the user: a CNAME record
  `kodread` → `buildfahad.github.io`.
- The repo's `CNAME` file sets the Pages custom domain, with
  `https_enforced: true`.

**Why.** The user asked for it. Pages was switched only after the record
resolved: switching first would have redirected the github.io URL to a domain
that didn't exist yet.

**What this rules out.**
- Deleting `CNAME`. It looks like clutter, but without it Pages drops the
  domain.
- Moving the site under a path: the service worker scope assumes it's served
  from the root.
