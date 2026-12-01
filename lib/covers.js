// Small cover thumbnails for the library shelf, stored with the book as a JPEG data URL.
// PDFs: page 1 rendered small. EPUBs: the book's cover image. Others: none (the shelf
// draws a typographic cover from the title instead).

const W = 240; // thumbnail width in px (shown at ~120 css px, sharp on phones)

function toJpeg(canvas) {
  try { return canvas.toDataURL("image/jpeg", 0.78); } catch { return null; }
}

export async function pdfCover(pdfDoc) {
  try {
    const page = await pdfDoc.getPage(1);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: W / vp1.width });
    const c = document.createElement("canvas");
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return toJpeg(c);
  } catch { return null; }
}

export async function imageCover(bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = W, h = Math.round((img.naturalHeight / img.naturalWidth) * W) || Math.round(W * 1.5);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = Math.min(h, W * 2);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, w, h);
    return toJpeg(c);
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}

// a stable colour pair from the title, for books without a cover image
export function coverHue(title = "") {
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}
