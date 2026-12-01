// Footnotes: tapping a note marker shows the note in a bubble right there (instead of jumping
// to it), and narration leaves markers and note text out.
//
//   flow books  EPUB/HTML markup: epub:type/role noteref + footnote (kept by flowdoc as
//               data-note="ref|body"), or a short number link / <sup> link to an anchor
//   PDFs        no markup: a marker is a small raised number in the text layer; its note is a
//               smaller-type line near the bottom of the same page starting with that marker

const MARK = /^\s*[\[(]?(\d{1,3}|[*†‡§¶])[\])]?\s*$/;

// ---------------------------------------------------------------- the bubble
let pop = null;
export function closeNote() {
  if (!pop) return;
  pop.remove();
  pop = null;
  removeEventListener("pointerdown", outside, true);
  removeEventListener("keydown", esc, true);
}
const outside = (e) => { if (pop && !pop.contains(e.target)) closeNote(); };
const esc = (e) => { if (e.key === "Escape") closeNote(); };
export function showNote(anchor, content) {
  closeNote();
  pop = document.createElement("div");
  pop.className = "note-pop";
  pop.setAttribute("role", "note");
  if (typeof content === "string") pop.textContent = content; else pop.append(content);
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect(), w = Math.min(innerWidth - 24, 440);
  pop.style.width = `${w}px`;
  pop.style.left = `${Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2))}px`;
  const h = pop.offsetHeight;
  pop.style.top = `${r.bottom + 10 + h < innerHeight - 12 ? r.bottom + 10 : Math.max(12, r.top - 10 - h)}px`;
  setTimeout(() => { addEventListener("pointerdown", outside, true); addEventListener("keydown", esc, true); });
}

// ---------------------------------------------------------------- flow books
export const isFlowRef = (a) => a.dataset.note === "ref" || !!a.closest("sup") || MARK.test(a.textContent);
// the note an internal link points to, as a sanitised clone, or null if it isn't a footnote
export function flowNote(a, col) {
  if (!isFlowRef(a)) return null;
  const anchor = (a.dataset.target || "").split("#")[1];
  const t = anchor && col.querySelector(`#${CSS.escape(anchor)}`);
  if (!t) return null;
  const body = t.closest("[data-note=body]") || t.closest("li, p, dd, aside, div, section");
  if (!body || body.closest("section.chapter") === body) return null;
  const c = body.cloneNode(true);
  c.removeAttribute("id");
  for (const el of c.querySelectorAll("[id]")) el.removeAttribute("id");
  // drop the back-link (↩ or the number pointing back at the text)
  for (const b of c.querySelectorAll("a[data-target]")) if (MARK.test(b.textContent) || /^\s*[↩↑^]\s*$/.test(b.textContent)) b.remove();
  return c.textContent.trim() ? c : null;
}
// narration: skip markers and note bodies
export const FLOW_SKIP_BLOCK = "[data-note=body], .footnote, .footnotes, .endnote, .endnotes";
export const flowSkipText = (n) => { const a = n.parentElement.closest("a[data-target]"); return !!a && isFlowRef(a); };

// ---------------------------------------------------------------- PDFs
// lines of a page's text layer, with a typical (median) text height
function pdfLines(pageEl) {
  const spans = [...pageEl.querySelectorAll(".textLayer span")].filter((s) => !s.querySelector("span") && s.textContent.trim());
  const items = spans.map((s) => ({ s, r: s.getBoundingClientRect() })).filter((x) => x.r.height > 0);
  const hs = items.map((x) => x.r.height).sort((a, b) => a - b);
  const h0 = hs[hs.length >> 1] || 0;
  const lines = [];
  for (const it of items) {
    const cy = it.r.top + it.r.height / 2;
    const l = lines.find((l) => Math.abs(l.cy - cy) < Math.max(it.r.height, l.h) * 0.6);
    if (l) { l.items.push(it); l.h = Math.max(l.h, it.r.height); } else lines.push({ cy, h: it.r.height, items: [it] });
  }
  for (const l of lines) l.items.sort((a, b) => a.r.left - b.r.left);
  lines.sort((a, b) => a.cy - b.cy);
  return { items, lines, h0 };
}
const isMarker = (it, h0) => MARK.test(it.s.textContent) && it.r.height < h0 * 0.85;
// the notes at the foot of a page: [{ mark, spans, text }]
export function pdfNotes(pageEl) {
  const { lines, h0 } = pdfLines(pageEl);
  const pr = pageEl.getBoundingClientRect();
  const notes = [];
  let cur = null;
  for (const l of lines) {
    const small = l.items.reduce((m, it) => Math.max(m, it.r.height), 0) < h0 * 0.95;
    const low = l.cy > pr.top + pr.height * 0.5;
    const first = l.items[0];
    const m = first && first.s.textContent.trim().match(/^[\[(]?(\d{1,3}|[*†‡§¶])[\])]?(?=\s|$|[A-Z“"(])/);
    if (low && small && m && (l.items.length > 1 || first.s.textContent.trim().length > m[0].length + 2)) {
      cur = { mark: m[1], spans: [], text: "" };
      notes.push(cur);
    } else if (!(cur && small && low)) { cur = null; continue; }
    cur.spans.push(...l.items.map((it) => it.s));
    cur.text += (cur.text ? " " : "") + l.items.map((it) => it.s.textContent).join(" ");
  }
  for (const n of notes) n.text = n.text.replace(/\s+/g, " ").trim().replace(new RegExp(`^[\\[(]?${n.mark.replace(/[*]/g, "\\*")}[\\])]?\\s*`), "");
  return notes;
}
// the marker span at a point on a PDF page, if any
export function pdfMarkerAt(x, y) {
  const s = document.elementsFromPoint(x, y).find((el) => el.matches?.(".textLayer span") && MARK.test(el.textContent));
  if (!s) return null;
  const page = s.closest(".page");
  const { items, h0 } = pdfLines(page);
  const it = items.find((i) => i.s === s);
  return it && isMarker(it, h0) ? { span: s, page, mark: s.textContent.trim().replace(/[\[\]()]/g, "") } : null;
}
// narration: spans to leave out (markers in the text and the notes at the foot)
export function pdfSkipSpans(pageEl) {
  const skip = new Set();
  const { items, h0 } = pdfLines(pageEl);
  for (const it of items) if (isMarker(it, h0)) skip.add(it.s);
  for (const n of pdfNotes(pageEl)) for (const s of n.spans) skip.add(s);
  return skip;
}
