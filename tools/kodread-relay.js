// Optional: a tiny relay for Kodread, deployed as a free Cloudflare Worker.
//
//   POST /compile, /fmt   Go Playground: Go builds in ~1 s instead of 10–30 s on Compiler Explorer.
//   GET  /fetch?url=...   book downloads from the Internet Archive and Project Gutenberg,
//                         whose EPUB/PDF files websites can't read directly (no CORS header).
//
// Browsers can't call these sites from another website, so this forwards the request
// and adds the CORS header. It only talks to the hosts listed below.
//
// Deploy:
//   1. https://dash.cloudflare.com -> Workers & Pages -> Create -> "Hello World" worker
//   2. Replace its code with this file, Deploy
//   3. In Kodread: ⚙ Settings -> "Relay" -> paste the worker URL
//
// Set ALLOWED_ORIGIN to your Kodread site so others can't use your relay.

const ALLOWED_ORIGIN = "*"; // e.g. "https://<you>.github.io"
const BOOK_HOSTS = ["archive.org", "gutenberg.org"]; // and their subdomains
const MAX_BOOK = 150 * 1024 * 1024;

export default {
  async fetch(request) {
    const cors = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Expose-Headers": "Content-Length",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    const url = new URL(request.url);

    if (url.pathname === "/fetch" && request.method === "GET") {
      let target;
      try { target = new URL(url.searchParams.get("url") || ""); } catch { return new Response("Bad url", { status: 400, headers: cors }); }
      const okHost = BOOK_HOSTS.some((h) => target.hostname === h || target.hostname.endsWith("." + h));
      if (target.protocol !== "https:" || !okHost) return new Response("Host not allowed", { status: 403, headers: cors });
      const res = await fetch(target, { redirect: "follow", headers: { "User-Agent": "kodread-relay" } });
      const finalHost = new URL(res.url).hostname;
      if (!BOOK_HOSTS.some((h) => finalHost === h || finalHost.endsWith("." + h))) return new Response("Redirected off the allowed hosts", { status: 403, headers: cors });
      if (+res.headers.get("content-length") > MAX_BOOK) return new Response("Too large", { status: 413, headers: cors });
      const h = new Headers(cors);
      for (const k of ["content-type", "content-length"]) if (res.headers.get(k)) h.set(k, res.headers.get(k));
      return new Response(res.body, { status: res.status, headers: h });
    }

    const target = { "/compile": "https://go.dev/_/compile", "/fmt": "https://go.dev/_/fmt" }[url.pathname];
    if (request.method !== "POST" || !target) return new Response("Not found", { status: 404, headers: cors });
    const body = await request.text();
    if (body.length > 200_000) return new Response("Too large", { status: 413, headers: cors });
    const res = await fetch(target, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    return new Response(res.body, { status: res.status, headers: { ...cors, "Content-Type": "application/json" } });
  },
};
