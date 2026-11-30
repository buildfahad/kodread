// Text-quote anchoring: a highlight is stored as { exact, prefix, suffix } and found again in
// a container's text, so it survives re-rendering, zoom and font changes.

const SKIP = (n) => n.parentElement?.closest(".chip, .hl-ui, script, style");

function textNodes(root) {
  const out = [];
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (SKIP(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  let n;
  while ((n = w.nextNode())) out.push(n);
  return out;
}
// whole text of a container plus a map from text offsets back to nodes
function flatten(root) {
  const nodes = textNodes(root);
  let text = "";
  const starts = [];
  for (const n of nodes) { starts.push(text.length); text += n.data; }
  return { nodes, starts, text };
}
function pointAt(flat, offset) {
  let lo = 0, hi = flat.nodes.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (flat.starts[mid] <= offset) lo = mid; else hi = mid - 1; }
  return { node: flat.nodes[lo], offset: Math.min(offset - flat.starts[lo], flat.nodes[lo].data.length) };
}
const norm = (s) => s.replace(/\s+/g, " ");

// Describe the current selection inside root as a quote.
export function quoteFromRange(root, range) {
  const flat = flatten(root);
  const pre = document.createRange();
  pre.setStart(root, 0);
  pre.setEnd(range.startContainer, range.startOffset);
  const start = pre.toString().length;
  const exact = range.toString();
  return { exact, prefix: flat.text.slice(Math.max(0, start - 32), start), suffix: flat.text.slice(start + exact.length, start + exact.length + 32) };
}

// Find a quote in root; returns a Range or null. Tolerates whitespace differences.
export function anchor(root, q) {
  if (!q?.exact) return null;
  const flat = flatten(root);
  // map normalised-text positions back to raw positions
  const raw = flat.text;
  let normText = "", map = [];
  for (let i = 0; i < raw.length; i++) {
    const ws = /\s/.test(raw[i]);
    if (ws && normText.endsWith(" ")) continue;
    normText += ws ? " " : raw[i];
    map.push(i);
  }
  const ex = norm(q.exact);
  let best = -1, bestScore = -1;
  let from = 0;
  for (;;) {
    const i = normText.indexOf(ex, from);
    if (i < 0) break;
    const before = normText.slice(Math.max(0, i - 40), i), after = normText.slice(i + ex.length, i + ex.length + 40);
    let score = 0;
    const p = norm(q.prefix || ""), s = norm(q.suffix || "");
    for (let k = 1; k <= p.length && before.endsWith(p.slice(-k)); k++) score++;
    for (let k = 1; k <= s.length && after.startsWith(s.slice(0, k)); k++) score++;
    if (score > bestScore) { best = i; bestScore = score; }
    from = i + 1;
  }
  if (best < 0) return null;
  const startRaw = map[best], endRaw = map[best + ex.length - 1] + 1;
  const a = pointAt(flat, startRaw), b = pointAt(flat, endRaw);
  const r = document.createRange();
  r.setStart(a.node, a.offset);
  r.setEnd(b.node, b.offset);
  return r;
}

// Wrap a range in <mark> elements (one per text node it touches). Returns the marks.
export function wrapRange(range, attrs) {
  const marks = [];
  const nodes = textNodes(range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentNode)
    .filter((n) => range.intersectsNode(n));
  for (const n of nodes) {
    let s = 0, e = n.data.length;
    if (n === range.startContainer) s = range.startOffset;
    if (n === range.endContainer) e = range.endOffset;
    if (s >= e) continue;
    const part = n.splitText(s);
    part.splitText(e - s);
    const m = document.createElement("mark");
    for (const [k, v] of Object.entries(attrs)) m.setAttribute(k, v);
    part.replaceWith(m);
    m.appendChild(part);
    marks.push(m);
  }
  return marks;
}
export function unwrap(marks) {
  for (const m of marks) { const parent = m.parentNode; if (!parent) continue; m.replaceWith(...m.childNodes); parent.normalize(); }
}

// Search: all matches of q (case-insensitive) in a container's text, with a snippet.
export function findAll(root, q, limit = 200) {
  if (!q) return [];
  const flat = flatten(root);
  const text = flat.text, lower = text.toLowerCase(), ql = q.toLowerCase();
  const out = [];
  for (let i = lower.indexOf(ql); i >= 0 && out.length < limit; i = lower.indexOf(ql, i + ql.length)) {
    out.push({ exact: text.slice(i, i + q.length), prefix: text.slice(Math.max(0, i - 32), i), suffix: text.slice(i + q.length, i + q.length + 32), snippet: norm(text.slice(Math.max(0, i - 50), i + q.length + 50)) });
  }
  return out;
}
export const findInText = (text, q, limit = 50) => {
  const out = [];
  const lower = text.toLowerCase(), ql = q.toLowerCase();
  for (let i = lower.indexOf(ql); i >= 0 && out.length < limit; i = lower.indexOf(ql, i + ql.length)) out.push({ exact: text.slice(i, i + q.length), prefix: text.slice(Math.max(0, i - 32), i), suffix: text.slice(i + q.length, i + q.length + 32), snippet: norm(text.slice(Math.max(0, i - 50), i + q.length + 50)) });
  return out;
};
