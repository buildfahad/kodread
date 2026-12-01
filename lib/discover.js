// Find free books online and download them into the library.
//
//   Standard Ebooks   carefully produced public-domain EPUBs. Search, covers and
//                     downloads all work from the browser.
//   Internet Archive  millions of free texts. Search works from the browser, but its
//                     EPUB/PDF downloads don't allow websites to read them (no CORS),
//                     only plain-text copies. With a relay (tools/kodread-relay.js,
//                     the same one that speeds up Go) the EPUB or PDF is fetched instead.
//
// Only the search words and the chosen book's id go to these sites.

const SE = "https://standardebooks.org";
const IA = "https://archive.org";

const fetchOk = async (url, opts) => {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  return r;
};

// ---------------------------------------------------------------- Standard Ebooks
export const standardEbooks = {
  id: "se",
  name: "Standard Ebooks",
  blurb: "Classics, carefully formatted EPUBs",
  async search(q, page = 1) {
    const u = new URL(`${SE}/ebooks`);
    if (q) u.searchParams.set("query", q); else u.searchParams.set("sort", "popularity");
    u.searchParams.set("per-page", "24");
    u.searchParams.set("page", page);
    const html = await (await fetchOk(u)).text();
    // DOMParser documents are inert: no scripts run, no images load
    const d = new DOMParser().parseFromString(html, "text/html");
    const items = [...d.querySelectorAll('li[typeof="schema:Book"]')].map((li) => {
      const about = li.getAttribute("about") || "";
      const img = li.querySelector("img")?.getAttribute("src");
      return {
        source: "se",
        id: about,
        title: li.querySelector('p > a [property="schema:name"]')?.textContent.trim() || about.split("/").pop(),
        author: [...li.querySelectorAll('.author [property="schema:name"]')].map((a) => a.textContent.trim()).join(", "),
        cover: img ? new URL(img, SE).href : null,
        format: "EPUB",
        page: `${SE}${about}`,
      };
    }).filter((b) => b.id.startsWith("/ebooks/"));
    const next = new RegExp(`[?&;]page=${+page + 1}(&|$)`);
    const more = [...d.querySelectorAll(".pagination a")].some((a) => next.test(a.getAttribute("href") || ""));
    return { items, more };
  },
  async download(b, onProgress) {
    const file = b.id.replace(/^\/ebooks\//, "").replace(/\//g, "_") + ".epub";
    const data = await readAll(await fetchOk(`${SE}${b.id}/downloads/${file}?source=download`), onProgress);
    return { name: file, data, title: b.title, author: b.author };
  },
};

// ---------------------------------------------------------------- Internet Archive
export const internetArchive = {
  id: "ia",
  name: "Internet Archive",
  blurb: "Millions of free texts (text copy, or EPUB/PDF with a relay)",
  async search(q, page = 1) {
    const words = q.replace(/[():"\\]/g, " ").trim();
    const what = words ? `(title:(${words}) OR creator:(${words}) OR subject:(${words}))` : "collection:gutenberg";
    const query = `${what} AND mediatype:texts AND -access-restricted-item:true AND format:(EPUB OR PDF OR DjVuTXT OR Text)`;
    const u = new URL(`${IA}/advancedsearch.php`);
    u.searchParams.set("q", query);
    for (const f of ["identifier", "title", "creator", "year", "language"]) u.searchParams.append("fl[]", f);
    u.searchParams.append("sort[]", "downloads desc");
    u.searchParams.set("rows", "24");
    u.searchParams.set("page", page);
    u.searchParams.set("output", "json");
    const j = await (await fetchOk(u)).json();
    const r = j.response || { docs: [], numFound: 0 };
    const items = r.docs.map((x) => ({
      source: "ia",
      id: x.identifier,
      title: [].concat(x.title || x.identifier)[0],
      author: [].concat(x.creator || []).slice(0, 2).join(", "),
      year: x.year || "",
      cover: `${IA}/services/img/${encodeURIComponent(x.identifier)}`,
      format: "",
      page: `${IA}/details/${encodeURIComponent(x.identifier)}`,
    }));
    return { items, more: page * 24 < r.numFound };
  },
  // pick the best file this browser can actually read
  async files(b) {
    const j = await (await fetchOk(`${IA}/metadata/${encodeURIComponent(b.id)}`)).json();
    if (j.metadata?.["access-restricted-item"] === "true" || j.is_dark) throw new Error("This book is only for borrowing on archive.org.");
    const fs = (j.files || []).filter((f) => !f.private);
    const find = (test) => fs.find(test);
    return {
      epub: find((f) => f.format === "EPUB" || /\.epub$/i.test(f.name)),
      pdf: find((f) => f.format === "Text PDF") || find((f) => /\.pdf$/i.test(f.name) && !/_bw\.pdf$/i.test(f.name)),
      text: find((f) => (f.format === "Text" || f.format === "Plain Text") && /\.txt$/i.test(f.name) && !/_djvu\.txt$/i.test(f.name))
        || find((f) => /\.txt$/i.test(f.name) && !/_djvu\.txt$/i.test(f.name) && !/meta|files|_rules/i.test(f.name))
        || find((f) => f.format === "DjVuTXT"),
    };
  },
  async download(b, onProgress, relay) {
    const files = await this.files(b);
    const url = (f) => `${IA}/download/${encodeURIComponent(b.id)}/${f.name.split("/").map(encodeURIComponent).join("/")}`;
    const wanted = relay ? files.epub || files.pdf || files.text : files.text;
    if (!wanted) throw new Error(files.epub || files.pdf ? "Only an EPUB/PDF copy exists. Set up the relay (⚙ Settings) to download it here, or open it on archive.org." : "No readable copy found for this item.");
    const through = relay && wanted !== files.text ? `${relay.replace(/\/$/, "")}/fetch?url=${encodeURIComponent(url(wanted))}` : url(wanted);
    let data = await readAll(await fetchOk(through), onProgress);
    let ext = (wanted.name.match(/\.(\w+)$/) || [, "txt"])[1].toLowerCase();
    if (ext === "txt") data = new TextEncoder().encode(cleanOcr(new TextDecoder().decode(data))).buffer;
    const safe = (b.title || b.id).replace(/[^\w\- ]+/g, "").trim().slice(0, 80) || b.id;
    return { name: `${safe}.${ext}`, data, title: b.title, author: b.author, ocr: /_djvu\.txt$/i.test(wanted.name) };
  },
};

export const SOURCES = [standardEbooks, internetArchive];

// read a response body, reporting progress (0..1 when the size is known)
async function readAll(res, onProgress) {
  const total = +res.headers.get("content-length") || 0;
  if (!res.body || !onProgress) return res.arrayBuffer();
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(total ? got / total : null, got);
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out.buffer;
}

// Scanned books' text (archive.org "_djvu.txt"): join lines broken by the page width,
// drop lone page numbers, keep paragraphs on blank lines.
export function cleanOcr(text) {
  const paras = text.replace(/\r/g, "").replace(/\f/g, "\n\n").split(/\n\s*\n/);
  return paras.map((p) => p.split("\n").map((l) => l.trim()).filter((l) => l && !/^\d{1,4}$/.test(l)).join(" ").replace(/(\w)- (\w)/g, "$1$2"))
    .filter(Boolean).join("\n\n");
}
