// Turn reflowable books (EPUB, Markdown, HTML, plain text) into clean, safe HTML chapters.
// Uses fflate (unzip) and marked (Markdown), loaded as globals from vendor/.
//
// Result: { title, author, chapters: [{ id, href, html }], toc: [{ title, target, items }] }
//   target = "chapterId" or "chapterId#anchor" (anchors are prefixed per chapter to stay unique)

const dec = new TextDecoder();

export function formatOf(name) {
  const ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
  if (ext === "pdf") return "pdf";
  if (ext === "epub") return "epub";
  if (["md", "markdown", "mdown", "mkd"].includes(ext)) return "markdown";
  if (["html", "htm", "xhtml"].includes(ext)) return "html";
  if (["txt", "text"].includes(ext)) return "text";
  if (["mobi", "azw", "azw3", "kf8", "kfx"].includes(ext)) return "kindle";
  return null;
}

export async function openFlow(name, data) {
  const fmt = formatOf(name);
  if (fmt === "epub") return openEpub(new Uint8Array(data));
  const text = dec.decode(data);
  const title = name.replace(/\.[^.]+$/, "");
  if (fmt === "markdown") return single(title, globalThis.marked.parse(text, { gfm: true }), "md");
  if (fmt === "html") {
    const doc = new DOMParser().parseFromString(text, "text/html");
    return single(doc.title || title, doc.body.innerHTML, "html");
  }
  return single(title, textToHtml(text), "txt");
}

function single(title, html, id) {
  const ch = { id: "c0", href: id, html: "" };
  const { body, anchors } = sanitize(html, { chapterId: ch.id, resolve: () => null });
  ch.html = body;
  // contents from headings
  const toc = [];
  const tmp = document.createElement("div");
  tmp.innerHTML = body;
  const stack = [{ level: 0, items: toc }];
  for (const h of tmp.querySelectorAll("h1,h2,h3")) {
    const level = +h.tagName[1];
    while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
    const item = { title: h.textContent.trim(), target: `${ch.id}#${h.id}`, items: [] };
    stack[stack.length - 1].items.push(item);
    stack.push({ level, items: item.items });
  }
  void anchors;
  return { title, author: "", chapters: [ch], toc };
}

// plain text: paragraphs on blank lines, indented runs become code blocks
function textToHtml(text) {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return text.replace(/\r/g, "").split(/\n{2,}/).map((para) => {
    const ls = para.split("\n");
    if (ls.every((l) => /^( {4}|\t)/.test(l) || !l.trim())) return `<pre>${esc(ls.map((l) => l.replace(/^( {4}|\t)/, "")).join("\n"))}</pre>`;
    if (ls.length === 1 && ls[0].length < 70 && /^[A-Z0-9][^.!?]*$/.test(ls[0].trim()) && para.trim() === para.trim().toUpperCase() && /[A-Z]/.test(para)) return `<h2>${esc(para.trim())}</h2>`;
    return `<p>${esc(para.trim()).replace(/\n/g, " ")}</p>`;
  }).join("\n");
}

// ---------------------------------------------------------------- EPUB
async function openEpub(bytes) {
  const files = globalThis.fflate.unzipSync(bytes);
  const read = (p) => (files[p] ? dec.decode(files[p]) : null);
  const xml = (p) => { const t = read(p); return t ? new DOMParser().parseFromString(t, "application/xml") : null; };
  const container = xml("META-INF/container.xml");
  const opfPath = container?.querySelector("rootfile")?.getAttribute("full-path");
  if (!opfPath) throw new Error("This EPUB has no package file (META-INF/container.xml is missing or broken).");
  const opf = xml(opfPath);
  const base = opfPath.includes("/") ? opfPath.replace(/[^/]*$/, "") : "";
  const join = (dir, href) => {
    const parts = (dir + href).split("/");
    const out = [];
    for (const p of parts) { if (p === "..") out.pop(); else if (p !== "." && p !== "") out.push(p); }
    return decodeURIComponent(out.join("/"));
  };
  const meta = (tag) => opf.getElementsByTagNameNS("*", tag)[0]?.textContent?.trim() || "";
  const manifest = {};
  for (const it of opf.getElementsByTagNameNS("*", "item")) manifest[it.getAttribute("id")] = { href: join(base, it.getAttribute("href")), type: it.getAttribute("media-type"), props: it.getAttribute("properties") || "" };
  const spine = [...opf.getElementsByTagNameNS("*", "itemref")].map((r) => manifest[r.getAttribute("idref")]).filter((m) => m && /html|xml/.test(m.type));

  // images and other resources -> blob URLs (made on demand)
  const blobs = {};
  const mimeOf = (p) => Object.values(manifest).find((m) => m.href === p)?.type || (/\.svg$/i.test(p) ? "image/svg+xml" : /\.png$/i.test(p) ? "image/png" : /\.gif$/i.test(p) ? "image/gif" : /\.webp$/i.test(p) ? "image/webp" : "image/jpeg");
  const resource = (p) => {
    if (!files[p]) return null;
    return (blobs[p] ||= URL.createObjectURL(new Blob([files[p]], { type: mimeOf(p) })));
  };

  const chapters = spine.map((m, i) => ({ id: `c${i}`, href: m.href, html: "" }));
  const byHref = Object.fromEntries(chapters.map((c) => [c.href, c.id]));
  for (const ch of chapters) {
    const raw = read(ch.href) || "";
    let doc = new DOMParser().parseFromString(raw, "application/xhtml+xml");
    if (doc.querySelector("parsererror")) doc = new DOMParser().parseFromString(raw, "text/html");
    const body = doc.querySelector("body") || doc.documentElement;
    const dir = ch.href.includes("/") ? ch.href.replace(/[^/]*$/, "") : "";
    ch.html = sanitize(body.innerHTML ?? new XMLSerializer().serializeToString(body), {
      chapterId: ch.id,
      resolve: (href) => {
        if (/^(https?:|mailto:)/i.test(href)) return { external: href };
        const [path, frag] = href.split("#");
        const full = path ? join(dir, path) : ch.href;
        if (byHref[full]) return { target: byHref[full] + (frag ? "#" + byHref[full] + "-" + frag : "") };
        return { src: resource(full) };
      },
    }).body;
  }

  // table of contents: EPUB 3 nav document, else EPUB 2 NCX
  const targetOf = (href, fromDir) => {
    const [path, frag] = href.split("#");
    const full = join(fromDir, path);
    const id = byHref[full];
    return id ? id + (frag ? "#" + id + "-" + frag : "") : null;
  };
  let toc = [];
  const navItem = Object.values(manifest).find((m) => m.props.split(/\s+/).includes("nav"));
  if (navItem && read(navItem.href)) {
    const nav = new DOMParser().parseFromString(read(navItem.href), "application/xhtml+xml");
    const navDir = navItem.href.includes("/") ? navItem.href.replace(/[^/]*$/, "") : "";
    const tocNav = [...nav.getElementsByTagNameNS("*", "nav")].find((n) => (n.getAttribute("epub:type") || n.getAttributeNS("http://www.idpf.org/2007/ops", "type") || "").includes("toc")) || nav.getElementsByTagNameNS("*", "nav")[0];
    const walk = (ol) => [...(ol?.children || [])].filter((li) => li.localName === "li").map((li) => {
      const a = [...li.children].find((c) => c.localName === "a" || c.localName === "span");
      return { title: a?.textContent.replace(/\s+/g, " ").trim() || "", target: a?.getAttribute("href") ? targetOf(a.getAttribute("href"), navDir) : null, items: walk([...li.children].find((c) => c.localName === "ol")) };
    });
    toc = walk(tocNav ? [...tocNav.children].find((c) => c.localName === "ol") : null);
  }
  if (!toc.length) {
    const ncxItem = Object.values(manifest).find((m) => m.type === "application/x-dtbncx+xml");
    const ncx = ncxItem && xml(ncxItem.href);
    if (ncx) {
      const ncxDir = ncxItem.href.includes("/") ? ncxItem.href.replace(/[^/]*$/, "") : "";
      const walk = (parent) => [...parent.children].filter((c) => c.localName === "navPoint").map((np) => ({
        title: np.getElementsByTagNameNS("*", "text")[0]?.textContent.trim() || "",
        target: targetOf(np.getElementsByTagNameNS("*", "content")[0]?.getAttribute("src") || "", ncxDir),
        items: walk(np),
      }));
      const map = ncx.getElementsByTagNameNS("*", "navMap")[0];
      if (map) toc = walk(map);
    }
  }
  if (!toc.length) toc = chapters.map((c, i) => ({ title: `Section ${i + 1}`, target: c.id, items: [] }));
  // cover image, for the library shelf
  const coverId = [...opf.getElementsByTagNameNS("*", "meta")].find((m) => m.getAttribute("name") === "cover")?.getAttribute("content");
  const coverItem = Object.values(manifest).find((m) => m.props.split(/\s+/).includes("cover-image"))
    || (coverId && manifest[coverId])
    || Object.values(manifest).find((m) => /^image\//.test(m.type) && /cover/i.test(m.href));
  const cover = coverItem && files[coverItem.href] && /^image\/(jpeg|png|gif|webp|svg\+xml)$/.test(coverItem.type) ? { bytes: files[coverItem.href], type: coverItem.type } : null;
  return { title: meta("title") || "Untitled", author: meta("creator"), chapters, toc, cover };
}

// ---------------------------------------------------------------- sanitizing
// Allow-list of tags/attributes. No scripts, styles, forms, frames or event handlers.
const ALLOWED = new Set("a abbr address article aside b bdi bdo blockquote br caption cite code col colgroup dd del details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark nav ol p pre q rp rt ruby s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr svg g path circle rect line polyline polygon ellipse text tspan image defs use title desc".split(" "));
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "form", "input", "button", "select", "textarea", "link", "meta", "base", "noscript", "template", "audio", "video", "canvas", "head"]);
const KEEP_ATTR = new Set(["id", "class", "href", "src", "alt", "title", "colspan", "rowspan", "lang", "dir", "start", "reversed", "type", "datetime", "data-type", "data-code-language", "data-lang", "data-language", "width", "height", "viewBox", "d", "x", "y", "cx", "cy", "r", "rx", "ry", "x1", "y1", "x2", "y2", "points", "fill", "stroke", "stroke-width", "transform", "xlink:href", "preserveAspectRatio"]);

export function sanitize(html, { chapterId, resolve }) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const anchors = [];
  const walk = (node) => {
    for (const el of [...node.children]) {
      const tag = el.localName.toLowerCase();
      if (DROP_WITH_CONTENT.has(tag)) { el.remove(); continue; }
      if (!ALLOWED.has(tag)) { walk(el); el.replaceWith(...el.childNodes); continue; }
      const role = `${el.getAttribute("epub:type") || ""} ${el.getAttribute("role") || ""}`.toLowerCase();
      const note = /noteref/.test(role) ? "ref" : /(foot|end|rear)note/.test(role) ? "body" : null;
      for (const attr of [...el.attributes]) {
        const n = attr.name.toLowerCase();
        if (n.startsWith("on") || !KEEP_ATTR.has(attr.name) && !KEEP_ATTR.has(n)) el.removeAttribute(attr.name);
      }
      if (note) el.setAttribute("data-note", note);
      if (el.id) { el.id = `${chapterId}-${el.id}`; anchors.push(el.id); }
      if (tag === "a" && el.hasAttribute("href")) {
        const href = el.getAttribute("href");
        el.removeAttribute("href");
        if (/^javascript:/i.test(href)) { /* dropped */ }
        else if (href.startsWith("#")) el.setAttribute("data-target", `${chapterId}#${chapterId}-${href.slice(1)}`);
        else {
          const r = resolve(href);
          if (r?.external) { el.setAttribute("href", r.external); el.setAttribute("target", "_blank"); el.setAttribute("rel", "noopener noreferrer"); }
          else if (r?.target) el.setAttribute("data-target", r.target);
          else if (/^https?:/i.test(href)) { el.setAttribute("href", href); el.setAttribute("target", "_blank"); el.setAttribute("rel", "noopener noreferrer"); }
        }
      }
      for (const a of ["src", "xlink:href", "href"]) {
        if (tag === "a" || !el.hasAttribute(a)) continue;
        const v = el.getAttribute(a);
        if (/^data:image\//i.test(v)) continue;
        const r = resolve(v);
        if (r?.src) el.setAttribute(a, r.src);
        else el.removeAttribute(a);
      }
      if (tag === "img") el.setAttribute("loading", "lazy");
      walk(el);
    }
  };
  walk(tpl.content);
  return { body: tpl.innerHTML, anchors };
}
