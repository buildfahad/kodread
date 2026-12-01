// Running code from a static website, no server of our own:
//   - compiled languages -> Compiler Explorer (godbolt.org) API, which allows cross-origin calls
//   - Python / JavaScript / TypeScript / SQL -> in-browser sandbox (sandbox.html, opaque origin)
//   - Go can optionally go through a Go Playground relay (see tools/kodread-relay.js) for ~1 s builds

const CE = "https://godbolt.org/api";

// languages we can run, with how to pick a compiler on Compiler Explorer
export const LANGS = {
  go:         { name: "Go",         ce: "go",      ext: "go",    pick: /^x86-64 gc \d/ },
  c:          { name: "C",          ce: "c",       ext: "c",     pick: /^x86-64 gcc \d/ },
  cpp:        { name: "C++",        ce: "c++",     ext: "cpp",   pick: /^x86-64 gcc \d/ },
  rust:       { name: "Rust",       ce: "rust",    ext: "rs",    pick: /^rustc \d/ },
  java:       { name: "Java",       ce: "java",    ext: "java",  pick: /^jdk \d/ },
  kotlin:     { name: "Kotlin",     ce: "kotlin",  ext: "kt",    pick: /^kotlinc \d/ },
  csharp:     { name: "C#",         ce: "csharp",  ext: "cs",    pick: /^\.NET \d[\d.]* (CoreCLR|Mono)?$|^\.NET \d[\d.]*$/ },
  swift:      { name: "Swift",      ce: "swift",   ext: "swift", pick: /^x86-64 swiftc \d/ },
  zig:        { name: "Zig",        ce: "zig",     ext: "zig",   pick: /^zig \d/ },
  haskell:    { name: "Haskell",    ce: "haskell", ext: "hs",    pick: /^x86-64 ghc \d/ },
  ruby:       { name: "Ruby",       ce: "ruby",    ext: "rb",    pick: /^Ruby \d/ },
  dart:       { name: "Dart",       ce: "dart",    ext: "dart",  pick: /^Dart \d/ },
  scala:      { name: "Scala",      ce: "scala",   ext: "scala", pick: /^scalac \d/ },
  ocaml:      { name: "OCaml",      ce: "ocaml",   ext: "ml",    pick: /^x86-64 ocamlopt \d[\d.]*$/ },
  lua:        { name: "Lua",        ce: "lua",     ext: "lua",   pick: /^Lua \d/ },
  perl:       { name: "Perl",       ce: "perl",    ext: "pl",    pick: /^Perl \d/ },
  julia:      { name: "Julia",      ce: "julia",   ext: "jl",    pick: /^Julia \d/ },
  d:          { name: "D",          ce: "d",       ext: "d",     pick: /^ldc \d/ },
  fortran:    { name: "Fortran",    ce: "fortran", ext: "f90",   pick: /^x86-64 gfortran \d/ },
  pascal:     { name: "Pascal",     ce: "pascal",  ext: "pas",   pick: /^x86-64 fpc \d/ },
  crystal:    { name: "Crystal",    ce: "crystal", ext: "cr",    pick: /^Crystal \d/ },
  python:     { name: "Python",     local: true,   ext: "py" },
  javascript: { name: "JavaScript", local: true,   ext: "js" },
  typescript: { name: "TypeScript", local: true,   ext: "ts" },
  sql:        { name: "SQL",        local: true,   ext: "sql" },
};
export const RUNNABLE = new Set(Object.keys(LANGS));

const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
const joinText = (arr) => (arr || []).map((l) => stripAnsi(l.text)).join("\n");
const vnum = (c) => (String(c.semver || c.name).match(/\d+/g) || []).slice(0, 4).map(Number);
const cmpV = (a, b) => { for (let i = 0; i < 4; i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; };

const BAD = /assert|trunk|nightly|snapshot|\bdev\b|beta|\brc\d?|ildasm|ilspy|arm|aarch|risc|mips|power|s390|loong|gccrs|zig cc|wasm|cuda|clang-cl|msvc|\(.*opt.*\)/i;

// Choose (and cache for a week) the newest stable executing compiler for a language.
export async function pickCompiler(lang) {
  const L = LANGS[lang];
  const key = `kodread:ce:${L.ce}`;
  try {
    const c = JSON.parse(localStorage.getItem(key) || "null");
    if (c && Date.now() - c.at < 7 * 864e5) return c;
  } catch {}
  const list = await fetch(`${CE}/compilers/${encodeURIComponent(L.ce)}?fields=id,name,semver,supportsExecute`, { headers: { Accept: "application/json" } }).then((r) => r.json());
  let ok = list.filter((c) => c.supportsExecute && !BAD.test(c.name) && !BAD.test(c.id));
  const pref = ok.filter((c) => L.pick.test(c.name));
  if (pref.length) ok = pref;
  ok.sort((a, b) => cmpV(vnum(a), vnum(b)));
  const best = ok[ok.length - 1];
  if (!best) throw new Error(`Compiler Explorer has no runnable ${L.name} compiler right now`);
  const c = { id: best.id, name: best.name, at: Date.now() };
  try { localStorage.setItem(key, JSON.stringify(c)); } catch {}
  return c;
}

// Compile + run on Compiler Explorer. Returns { built, buildOutput, stdout, stderr, code, compiler }.
export async function ceRun(lang, source, { args = "", stdin = "", runArgs = [] } = {}) {
  const comp = await pickCompiler(lang);
  const res = await fetch(`${CE}/compiler/${encodeURIComponent(comp.id)}/compile`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      source,
      options: {
        userArguments: args,
        executeParameters: { args: runArgs, stdin },
        compilerOptions: { executorRequest: true },
        filters: { execute: true },
        tools: [],
        libraries: [],
      },
      lang: LANGS[lang].ce,
      allowStoreCodeDebug: false,
    }),
  });
  if (res.status === 404) { localStorage.removeItem(`kodread:ce:${LANGS[lang].ce}`); throw new Error("That compiler was retired on Compiler Explorer; run again to pick a new one."); }
  if (!res.ok) throw new Error(`Compiler Explorer: HTTP ${res.status}${res.status === 429 ? " (too many requests, wait a moment)" : ""}`);
  const d = await res.json();
  const build = d.buildResult || {};
  const built = build.code === undefined ? d.code !== -1 || !!d.didExecute : build.code === 0;
  return {
    built: built && d.didExecute !== false,
    buildOutput: (joinText(build.stderr) + (build.stdout?.length ? "\n" + joinText(build.stdout) : "")).replace(/\.\/example\.\w+|<source>|example\.\w+/g, `main.${LANGS[lang].ext}`),
    stdout: joinText(d.stdout) + (d.stdout?.length ? "\n" : ""), // Compiler Explorer drops the final newline
    stderr: joinText(d.stderr) + (d.stderr?.length ? "\n" : ""),
    code: d.code,
    timedOut: !!d.timedOut,
    compiler: comp.name,
  };
}

// ---------------------------------------------------------------- Go
// Optional relay to the Go Playground (fast). Set in the reader's settings; see tools/kodread-relay.js.
export const goRelay = {
  get url() { try { return localStorage.getItem("kodread:goRelay") || ""; } catch { return ""; } },
  set url(v) { try { v ? localStorage.setItem("kodread:goRelay", v) : localStorage.removeItem("kodread:goRelay"); } catch {} },
};

// Standard library packages by the name code uses for them.
const GO_STD = {
  fmt: "fmt", strings: "strings", strconv: "strconv", errors: "errors", os: "os", io: "io", bufio: "bufio", math: "math",
  sort: "sort", slices: "slices", maps: "maps", time: "time", sync: "sync", context: "context", bytes: "bytes",
  unicode: "unicode", utf8: "unicode/utf8", utf16: "unicode/utf16", json: "encoding/json", xml: "encoding/xml",
  csv: "encoding/csv", base64: "encoding/base64", hex: "encoding/hex", binary: "encoding/binary", http: "net/http",
  url: "net/url", net: "net", log: "log", slog: "log/slog", reflect: "reflect", rand: "math/rand", atomic: "sync/atomic",
  runtime: "runtime", filepath: "path/filepath", path: "path", regexp: "regexp", testing: "testing", flag: "flag",
  exec: "os/exec", signal: "os/signal", template: "text/template", iter: "iter", cmp: "cmp", unsafe: "unsafe",
  big: "math/big", bits: "math/bits", cmplx: "math/cmplx", heap: "container/heap", list: "container/list",
  ring: "container/ring", sha256: "crypto/sha256", sha1: "crypto/sha1", md5: "crypto/md5", gzip: "compress/gzip",
  httptest: "net/http/httptest", fs: "io/fs", ioutil: "io/ioutil", tabwriter: "text/tabwriter", debug: "runtime/debug",
  pprof: "runtime/pprof", trace: "runtime/trace", embed: "embed", errgroup: null, sql: "database/sql", mail: "net/mail",
  smtp: "net/smtp", rpc: "net/rpc", user: "os/user", scanner: "text/scanner", utf: null, color: null, ast: "go/ast",
  token: "go/token", parser: "go/parser", format: "go/format", crypto: "crypto", tls: "crypto/tls", x509: "crypto/x509",
};

// A small stand-in for goimports: add missing standard-library imports, drop unused ones.
export function goFixImports(src) {
  const m = src.match(/^package\s+\w+\s*$/m);
  if (!m) return src;
  // existing imports
  const imports = new Map(); // path -> alias|null
  const importRe = /^import\s*(?:\(\s*([\s\S]*?)\)|((?:\w+\s+)?"[^"]+"))/gm;
  let im;
  while ((im = importRe.exec(src))) {
    const body = im[1] ?? im[2];
    for (const line of body.split("\n")) {
      const mm = line.trim().match(/^(?:(\w+|\.|_)\s+)?"([^"]+)"/);
      if (mm) imports.set(mm[2], mm[1] || null);
    }
  }
  const code = src.replace(importRe, "").replace(/\/\/[^\n]*/g, "").replace(/"(?:\\.|[^"\\\n])*"|`[^`]*`/g, '""');
  const declared = new Set();
  for (const d of code.matchAll(/\b([A-Za-z_]\w*)\s*(?::=|\s+[*\[\]\w.]+\s*(?:=|\)|,|$))/gm)) declared.add(d[1]);
  for (const d of code.matchAll(/\bvar\s+([A-Za-z_]\w*)|\bfunc\s*\(\s*([A-Za-z_]\w*)|[(,]\s*([A-Za-z_]\w*)\s+[*\[\]\w.]/g)) declared.add(d[1] || d[2] || d[3]);
  const used = new Set();
  for (const u of code.matchAll(/(?<![\w.])([a-z][a-z0-9]*)\.[A-Za-z_]/g)) used.add(u[1]);
  const nameOf = (path, alias) => alias || path.split("/").pop();
  const want = new Map();
  for (const [path, alias] of imports) {
    const n = nameOf(path, alias);
    if (alias === "_" || alias === "." || used.has(n) || !(path in Object.fromEntries(Object.entries(GO_STD).map(([k, v]) => [v, k]))) ) want.set(path, alias);
  }
  for (const name of used) {
    const path = GO_STD[name];
    if (!path || declared.has(name)) continue;
    if (![...want].some(([p, a]) => nameOf(p, a) === name)) want.set(path, null);
  }
  const block = want.size
    ? "import (\n" + [...want].sort((a, b) => a[0].localeCompare(b[0])).map(([p, a]) => `\t${a ? a + " " : ""}"${p}"`).join("\n") + "\n)\n"
    : "";
  let out = src.replace(importRe, "\u0000");
  out = out.replace(/\u0000\s*/g, "");
  out = out.replace(/^(package\s+\w+\s*\n)\n*/m, `$1\n${block}${block ? "\n" : ""}`);
  return out.replace(/\n{3,}/g, "\n\n");
}

// Run a Go program. files: [{ path, text }] (one package main + optional go.mod / subpackages)
export async function goRun(files, { test = false, onStatus } = {}) {
  const relay = goRelay.url;
  if (relay) {
    try {
      const body = files.length === 1 ? files[0].text : files.map((f) => `-- ${f.path} --\n${f.text}\n`).join("");
      const r = await fetch(relay.replace(/\/$/, "") + "/compile", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ version: "2", body, withVet: "true" }) });
      if (r.ok) {
        const d = await r.json();
        return { built: !d.Errors, buildOutput: (d.Errors || "") + (d.VetErrors ? "go vet:\n" + d.VetErrors : ""), stdout: (d.Events || []).filter((e) => e.Kind !== "stderr").map((e) => e.Message).join(""), stderr: (d.Events || []).filter((e) => e.Kind === "stderr").map((e) => e.Message).join(""), code: d.Status || 0, compiler: "Go Playground" };
      }
    } catch { /* fall back to Compiler Explorer */ }
  }
  // Compiler Explorer and GopherJS build one file: merge the package's files into one.
  const src = mergeGoFiles(files.filter((f) => f.path.endsWith(".go")));
  if (goBrowser.sandbox && !test && !GO_SKIP.test(src)) {
    const d = await gopherRun(src, onStatus).catch(() => null);
    if (d) return d;
  }
  onStatus?.("Compiling on Compiler Explorer… new Go code can take 10–30 s, the same code again is instant");
  return ceRun("go", src);
}

// Go in the browser with GopherJS (Go 1.19): ~1–2 s, no network once loaded. It lacks generics,
// newer packages and builtins, stdin and the network: those go to Compiler Explorer instead.
export const goBrowser = { sandbox: null };
const GO_SKIP = /\bos\.Stdin\b|"(net|net\/[\w/]+|os\/exec|os\/signal|syscall|unsafe|plugin|C|slices|maps|cmp|iter|log\/slog|unique|math\/rand\/v2|testing)"|go:embed|\b(func|type)\s+(\(\s*\w+\s+\*?\w+\s*\)\s*)?\w+\s*\[\s*\w+(\s*,\s*\w+)*\s+[^\]\s]/;
const GO_NEWER = /^compile error|failed to load package|requires go1|undeclared name: (min|max|clear|any|comparable)\b|cannot range over|not supported by GopherJS/m;
async function gopherRun(src, onStatus) {
  const sb = goBrowser.sandbox;
  let stdout = "", stderr = "", err = null;
  const run = sb.run({ lang: "go", source: src }, (kind, text) => {
    if (kind === "stdout") stdout += text;
    else if (kind === "stderr") stderr += text;
    else if (kind === "goerr") err = text;
    else if (kind === "info") onStatus?.(text.trim().replace(/…$/, ""));
  });
  const d = await Promise.race([run, new Promise((r) => setTimeout(() => r("timeout"), 20000))]);
  if (d === "timeout") { sb.reset(); return { built: true, stdout, stderr, code: 1, timedOut: true, compiler: "GopherJS" }; }
  if (err != null) {
    if (GO_NEWER.test(err)) return null;
    // match the gc compiler's wording, which the rest of Kodread (and books) use
    const out = err.replace(/^prog\.go:/gm, "./main.go:").replace(/(\w+) declared but not used/g, "declared and not used: $1").replace(/("[^"]+") imported but not used/g, "$1 imported and not used");
    return { built: false, buildOutput: out, compiler: "GopherJS" };
  }
  if (/not supported by GopherJS|not implemented on js/.test(stderr)) return null;
  return { built: true, stdout, stderr, code: +d.text || 0, compiler: "GopherJS" };
}

// Merge several files of package main into one compilable file (imports combined).
export function mergeGoFiles(files) {
  if (files.length === 1) return files[0].text;
  const imports = new Set();
  const bodies = [];
  for (const f of files) {
    let t = f.text.replace(/^package\s+\w+\s*$/m, "");
    t = t.replace(/^import\s*\(\s*([\s\S]*?)\)/gm, (_, body) => { for (const l of body.split("\n")) if (l.trim()) imports.add(l.trim()); return ""; });
    t = t.replace(/^import\s+((?:\w+\s+)?"[^"]+")/gm, (_, one) => { imports.add(one.trim()); return ""; });
    bodies.push(`// ---- ${f.path} ----\n${t.trim()}\n`);
  }
  return `package main\n\nimport (\n${[...imports].map((i) => "\t" + i).join("\n")}\n)\n\n${bodies.join("\n")}`;
}

// ---------------------------------------------------------------- in-browser sandbox
export class Sandbox {
  constructor(iframe) {
    this.iframe = iframe;
    this.seq = 0;
    this.listeners = new Map();
    window.addEventListener("message", (e) => {
      if (e.source !== this.iframe.contentWindow || !e.data?.__bdr) return;
      if (e.data.kind === "ready") return this._ready?.();
      this.listeners.get(e.data.id)?.(e.data);
    });
    this.ready = this._waitReady();
  }
  _waitReady() {
    return new Promise((res) => {
      this._ready = () => { clearInterval(ping); this._ready = null; res(); };
      const ping = setInterval(() => this.iframe.contentWindow?.postMessage({ __bdr: true, kind: "ping" }, "*"), 300);
    });
  }
  run(payload, onEvent) {
    return this.ready.then(() => new Promise((resolve) => {
      const id = ++this.seq;
      this.listeners.set(id, (m) => {
        if (m.kind === "done") { this.listeners.delete(id); resolve(m); }
        else onEvent(m.kind, m.text);
      });
      this.iframe.contentWindow.postMessage({ __bdr: true, kind: "run", id, ...payload }, "*");
    }));
  }
  reset() {
    for (const [, cb] of this.listeners) cb({ kind: "done", text: "killed" });
    this.listeners.clear();
    if (this.iframe.srcdoc) this.iframe.srcdoc = this.iframe.srcdoc; else this.iframe.src = this.iframe.src;
    this.ready = this._waitReady();
  }
}
