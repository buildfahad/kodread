// Kodread dark mode: recolour a rendered PDF page without wrecking it.
//
// Text, rules and vector drawings get their lightness flipped while keeping their hue
// (black -> soft white, white -> dark slate, dark-blue keywords -> light blue), then mapped
// into the theme's background/foreground range. Raster images are found from the page's
// operator list and left as they are (slightly dimmed), except line art on a white
// background (icons, diagrams), which is recoloured like text so it doesn't show up as a
// white box. A page that is one big image (a scan) is recoloured whole.

export const THEMES = {
  dark: { bg: [30, 32, 41], fg: [222, 224, 230], imageDim: 0.88, invert: true },
  // sepia keeps light-on-dark the right way round: white paper -> warm paper, black -> brown-black
  sepia: { bg: [244, 236, 216], fg: [62, 47, 30], imageDim: 0.97, invert: false },
  // e-ink: grey matte paper, crisp near-black text, everything (pictures too) in greyscale
  eink: { bg: [235, 234, 228], fg: [17, 17, 17], imageDim: 1, invert: false, gray: true },
};

const IDENTITY = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// Rectangles (in canvas pixels) where raster images are painted.
export async function imageRects(page, viewport, dpr, OPS) {
  const ops = await page.getOperatorList();
  const rects = [];
  let ctm = IDENTITY;
  const stack = [];
  const IMG = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat, OPS.paintInlineImageXObjectGroup].filter((v) => v !== undefined));
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || IDENTITY;
    else if (fn === OPS.transform) ctm = mul(ctm, args);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); if (Array.isArray(args?.[0]) || ArrayBuffer.isView(args?.[0])) ctm = mul(ctm, Array.from(args[0])); }
    else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || IDENTITY;
    else if (IMG.has(fn)) {
      const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => apply(ctm, x, y)).map(([x, y]) => viewport.convertToViewportPoint(x, y));
      const xs = corners.map((c) => c[0] * dpr), ys = corners.map((c) => c[1] * dpr);
      const r = { x0: Math.max(0, Math.floor(Math.min(...xs))), y0: Math.max(0, Math.floor(Math.min(...ys))), x1: Math.ceil(Math.max(...xs)), y1: Math.ceil(Math.max(...ys)) };
      if (r.x1 - r.x0 > 2 && r.y1 - r.y0 > 2) rects.push(r);
    }
  }
  return rects;
}

// Recolour the canvas in place.
export function recolor(canvas, rects, theme = THEMES.dark) {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const [br, bg, bb] = theme.bg, [fr, fg, fb] = theme.fg;
  const sr = (fr - br) / 255, sg = (fg - bg) / 255, sb = (fb - bb) / 255;

  // decide, per image, whether to keep it (photo/screenshot) or recolour it (line art / scan)
  const keep = [];
  for (const r of rects) {
    const x1 = Math.min(r.x1, w), y1 = Math.min(r.y1, h);
    const area = (x1 - r.x0) * (y1 - r.y0);
    if (area <= 0) continue;
    let n = 0, light = 0, gray = 0;
    const step = Math.max(1, Math.floor(Math.sqrt(area / 4000)));
    for (let y = r.y0; y < y1; y += step) for (let x = r.x0; x < x1; x += step) {
      const k = (y * w + x) * 4;
      const R = d[k], G = d[k + 1], B = d[k + 2];
      const M = Math.max(R, G, B), m = Math.min(R, G, B);
      n++;
      if (m > 235) light++;
      if (M - m < 24) gray++;
    }
    const lineArt = light / n > 0.5 || (gray / n > 0.92 && light / n > 0.3);
    if (!lineArt) keep.push({ x0: r.x0, y0: r.y0, x1, y1 });
  }

  // per-row lists of kept spans, so the main loop stays fast
  const rowSpans = keep.length ? Array.from({ length: h }, () => null) : null;
  if (rowSpans) for (const r of keep) for (let y = r.y0; y < r.y1; y++) (rowSpans[y] ||= []).push([r.x0, r.x1]);

  const dim = theme.imageDim;
  for (let y = 0; y < h; y++) {
    const spans = rowSpans?.[y];
    let k = y * w * 4;
    for (let x = 0; x < w; x++, k += 4) {
      if (spans) {
        let inImg = false;
        for (const s of spans) if (x >= s[0] && x < s[1]) { inImg = true; break; }
        if (inImg) {
          if (theme.gray) { const L = (0.3 * d[k] + 0.59 * d[k + 1] + 0.11 * d[k + 2]) * 0.92 + 8; d[k] = d[k + 1] = d[k + 2] = L; }
          else { d[k] *= dim; d[k + 1] *= dim; d[k + 2] *= dim; }
          continue;
        }
      }
      let R = d[k], G = d[k + 1], B = d[k + 2];
      if (theme.gray) {
        // greyscale with a contrast curve: off-white -> paper, dark grey -> full ink
        const L = 0.3 * R + 0.59 * G + 0.11 * B;
        R = G = B = L < 80 ? 0 : L > 220 ? 255 : (L - 80) * 255 / 140;
      }
      const M = R > G ? (R > B ? R : B) : (G > B ? G : B);
      const m = R < G ? (R < B ? R : B) : (G < B ? G : B);
      if (theme.invert) {
        // flip HSL lightness, keep hue and chroma
        const s = 255 - M - m;
        d[k] = br + (R + s) * sr;
        d[k + 1] = bg + (G + s) * sg;
        d[k + 2] = bb + (B + s) * sb;
      } else {
        // map black..white onto fg..bg (no flip)
        d[k] = fr - R * sr;
        d[k + 1] = fg - G * sg;
        d[k + 2] = fb - B * sb;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}
