// Optional: a tiny relay so Forge Reader can use the Go Playground (~1 s builds)
// instead of Compiler Explorer (10–30 s for new Go code).
//
// Browsers can't call go.dev directly from another website, so this forwards the
// request and adds the CORS header. Deploy it as a Cloudflare Worker (free plan):
//   1. https://dash.cloudflare.com -> Workers & Pages -> Create -> "Hello World" worker
//   2. Replace its code with this file, Deploy
//   3. In Forge Reader: Settings -> "Go Playground relay" -> paste the worker URL
//
// Set ALLOWED_ORIGIN to your Forge Reader site so others can't use your relay.

const ALLOWED_ORIGIN = "*"; // e.g. "https://<you>.github.io"

export default {
  async fetch(request) {
    const cors = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    const path = new URL(request.url).pathname;
    const target = { "/compile": "https://go.dev/_/compile", "/fmt": "https://go.dev/_/fmt" }[path];
    if (request.method !== "POST" || !target) return new Response("Not found", { status: 404, headers: cors });
    const body = await request.text();
    if (body.length > 200_000) return new Response("Too large", { status: 413, headers: cors });
    const res = await fetch(target, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    return new Response(res.body, { status: res.status, headers: { ...cors, "Content-Type": "application/json" } });
  },
};
