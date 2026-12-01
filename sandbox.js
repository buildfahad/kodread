// Kodread sandbox — runs inside a sandboxed (opaque-origin) extension iframe.
//   Python     -> Pyodide (CPython in WebAssembly); pytest for lessons that use it
//   JavaScript -> real ES modules (blob URLs) + Kodread's own unit_test helper
//   TypeScript -> real TypeScript compiler (type-check like tsc), then as JS
//   SQL        -> SQLite (sql.js, WebAssembly)
//   Go         -> GopherJS (Go 1.19 compiled to JS in the browser); the page falls back to
//                 Compiler Explorer for what it can't build (generics, newer packages)

const CDN = "https://cdn.jsdelivr.net";
const PYODIDE_URL = `${CDN}/pyodide/v0.26.4/full/`;
const TS_URL = `${CDN}/npm/typescript@5.6.3/lib/`;
const SQLJS_URL = `${CDN}/npm/sql.js@1.10.3/dist/`;
const GO2JS_URL = `${CDN}/npm/@live-codes/go2js@0.5.3/build`;

let currentId = null;
const post = (kind, text = "") => parent.postMessage({ __bdr: true, id: currentId, kind, text }, "*");

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(navigator.onLine ? `Could not load ${src}` : "This language needs the internet to load its runtime (Python, TypeScript and SQL aren't stored for offline use yet). JavaScript and the shell work offline."));
    document.head.appendChild(s);
  });
}
const once = (fn) => { let p = null; return () => (p ||= fn().catch((e) => { p = null; throw e; })); };

// ============================== Python ==============================
const loadPy = once(async () => {
  post("info", "Loading Python (first run only, ~10MB)…\n");
  await loadScript(PYODIDE_URL + "pyodide.js");
  return loadPyodide({ indexURL: PYODIDE_URL });
});
const loadPytest = once(async () => {
  const py = await loadPy();
  post("info", "Loading pytest (first run only)…\n");
  await py.loadPackage("pytest", { messageCallback: () => {} });
  return py;
});

const PY_DRIVER = `
import sys, os, traceback, importlib
def __kodread_setup(files):
    os.chdir("/home/pyodide")
    if "/home/pyodide" not in sys.path:
        sys.path.insert(0, "/home/pyodide")
    for name, src in files.items():
        with open(name, "w") as f:
            f.write(src)
        mod = name[:-3]
        if mod in sys.modules:
            del sys.modules[mod]
    importlib.invalidate_caches()

def __kodread_exec(files, order, run_mode):
    __kodread_setup(files)
    g = {"__name__": "__main__", "__builtins__": __builtins__}
    if run_mode:
        g["__RUN__"] = True
    for name in order:
        try:
            exec(compile(files[name], name, "exec"), g)
        except SystemExit as e:
            return e.code if isinstance(e.code, int) else 0
        except BaseException:
            et, ev, tb = sys.exc_info()
            traceback.print_exception(et, ev, tb.tb_next if tb else None)
            return 1
    return 0

def __kodread_repl(src):
    # run like the interactive prompt: echo each statement, print expression results
    import ast
    g = {"__name__": "__main__", "__builtins__": __builtins__}
    try:
        tree = ast.parse(src, "<stdin>")
    except SyntaxError:
        traceback.print_exc(limit=0)
        return 1
    lines = src.split("\\n")
    for node in tree.body:
        seg = lines[node.lineno - 1:node.end_lineno]
        for i, l in enumerate(seg):
            print("\x1e" + (">>> " if i == 0 else "... ") + l + "\x1f")
        try:
            exec(compile(ast.Interactive(body=[node]), "<stdin>", "single"), g)
        except BaseException:
            et, ev, tb = sys.exc_info()
            traceback.print_exception(et, ev, tb.tb_next if tb else None)
    return 0

def __kodread_pytest(files, test_files, run_mode):
    __kodread_setup(files)
    import pytest
    args = list(test_files) + ["-s", "-v", "--color=no", "--no-header", "-p", "no:cacheprovider",
                               "-o", "markers=submit: submit-only test cases",
                               "-W", "ignore::pytest.PytestUnknownMarkWarning"]
    if run_mode:
        args += ["-m", "not submit"]
    return int(pytest.main(args))
`;

async function runPython({ files, order, tests, submit, stdin, repl }) {
  if (repl) {
    const py = await loadPy();
    // echo lines are wrapped in \x1e..\x1f so the page can colour them
    py.setStdout({ batched: (s) => { const m = s.match(/^\x1e([\s\S]*)\x1f$/); post(m ? "echo" : "stdout", (m ? m[1] : s) + "\n"); } });
    py.setStderr({ batched: (s) => post("stderr", s + "\n") });
    py.runPython(PY_DRIVER);
    const fn = py.globals.get("__kodread_repl");
    try { return { code: fn(files[order[0]]), tests: false }; } finally { fn.destroy(); }
  }
  const usesPytest = (tests || []).some((t) => /^\s*(import pytest|from pytest\b)/m.test(files[t] || ""));
  const py = usesPytest ? await loadPytest() : await loadPy();
  py.setStdout({ batched: (s) => post("stdout", s + "\n") });
  py.setStderr({ batched: (s) => post("stderr", s + "\n") });
  const lines = (stdin || "").split("\n");
  let i = 0;
  py.setStdin({ stdin: () => (i < lines.length && stdin ? lines[i++] : null) });
  py.runPython(PY_DRIVER);
  const fn = py.globals.get(usesPytest ? "__kodread_pytest" : "__kodread_exec");
  const pyFiles = py.toPy(files);
  const arg2 = py.toPy(usesPytest ? tests : order);
  try {
    const code = fn(pyFiles, arg2, !submit);
    return { code, tests: usesPytest || (tests || []).length > 0 };
  } finally {
    pyFiles.destroy(); arg2.destroy(); fn.destroy();
  }
}

// ============================== JS / TS modules ==============================
// A small `unit_test` module (describe / it / assert / withSubmit) that test files can import.
function unitTestSource(withSubmit) {
  return `
const withSubmit = ${withSubmit ? "true" : "false"};
const state = globalThis.__kodreadTests;
let depth = 0;
const pad = () => "  ".repeat(depth);
const fmt = (v) => { try { return typeof v === "string" ? JSON.stringify(v) : (JSON.stringify(v) ?? String(v)); } catch { return String(v); } };
class AssertionError extends Error { constructor(m) { super(m); this.name = "AssertionError"; } }
function deepEq(a, b, strict) {
  if (strict ? Object.is(a, b) : a == b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (strict && Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof Map || a instanceof Set) return deepEq([...a], [...b], strict);
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEq(a[k], b[k], strict));
}
const fail = (msg, def) => { throw new AssertionError(msg || def); };
function assert(v, msg) { if (!v) fail(msg, "expected " + fmt(v) + " to be truthy"); }
Object.assign(assert, {
  ok: assert, isOk: assert,
  equal: (a, b, m) => a == b || fail(m, "expected " + fmt(a) + " to equal " + fmt(b)),
  notEqual: (a, b, m) => a != b || fail(m, "expected " + fmt(a) + " to not equal " + fmt(b)),
  strictEqual: (a, b, m) => Object.is(a, b) || a === b || fail(m, "expected " + fmt(a) + " to strictly equal " + fmt(b)),
  notStrictEqual: (a, b, m) => a !== b || fail(m, "expected " + fmt(a) + " to not strictly equal " + fmt(b)),
  deepEqual: (a, b, m) => deepEq(a, b, true) || fail(m, "expected " + fmt(a) + " to deeply equal " + fmt(b)),
  deepStrictEqual: (a, b, m) => deepEq(a, b, true) || fail(m, "expected " + fmt(a) + " to deeply equal " + fmt(b)),
  notDeepEqual: (a, b, m) => !deepEq(a, b, true) || fail(m, "expected " + fmt(a) + " to not deeply equal " + fmt(b)),
  notDeepStrictEqual: (a, b, m) => !deepEq(a, b, true) || fail(m, "expected " + fmt(a) + " to not deeply equal " + fmt(b)),
  isTrue: (v, m) => v === true || fail(m, "expected " + fmt(v) + " to be true"),
  isFalse: (v, m) => v === false || fail(m, "expected " + fmt(v) + " to be false"),
  isNull: (v, m) => v === null || fail(m, "expected " + fmt(v) + " to be null"),
  isNotNull: (v, m) => v !== null || fail(m, "expected value to not be null"),
  isUndefined: (v, m) => v === undefined || fail(m, "expected " + fmt(v) + " to be undefined"),
  isDefined: (v, m) => v !== undefined || fail(m, "expected value to be defined"),
  isArray: (v, m) => Array.isArray(v) || fail(m, "expected " + fmt(v) + " to be an array"),
  isObject: (v, m) => (v !== null && typeof v === "object") || fail(m, "expected " + fmt(v) + " to be an object"),
  isString: (v, m) => typeof v === "string" || fail(m, "expected " + fmt(v) + " to be a string"),
  isNumber: (v, m) => typeof v === "number" || fail(m, "expected " + fmt(v) + " to be a number"),
  isFunction: (v, m) => typeof v === "function" || fail(m, "expected value to be a function"),
  typeOf: (v, t, m) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v) === t || fail(m, "expected " + fmt(v) + " to be of type " + t),
  instanceOf: (v, C, m) => v instanceof C || fail(m, "expected value to be an instance of " + (C && C.name)),
  include: (h, n, m) => (typeof h === "string" || Array.isArray(h) ? h.includes(n) : Object.keys(n).every((k) => deepEq(h[k], n[k], true))) || fail(m, "expected " + fmt(h) + " to include " + fmt(n)),
  notInclude: (h, n, m) => !(h.includes ? h.includes(n) : false) || fail(m, "expected " + fmt(h) + " to not include " + fmt(n)),
  lengthOf: (v, n, m) => (v && v.length) === n || fail(m, "expected " + fmt(v) + " to have a length of " + n),
  property: (o, p, m) => (o != null && p in Object(o)) || fail(m, "expected object to have property " + fmt(p)),
  isAbove: (a, b, m) => a > b || fail(m, "expected " + fmt(a) + " to be above " + fmt(b)),
  isAtLeast: (a, b, m) => a >= b || fail(m, "expected " + fmt(a) + " to be at least " + fmt(b)),
  isBelow: (a, b, m) => a < b || fail(m, "expected " + fmt(a) + " to be below " + fmt(b)),
  isAtMost: (a, b, m) => a <= b || fail(m, "expected " + fmt(a) + " to be at most " + fmt(b)),
  closeTo: (a, b, d, m) => Math.abs(a - b) <= d || fail(m, "expected " + fmt(a) + " to be close to " + fmt(b) + " +/- " + d),
  approximately: (a, b, d, m) => Math.abs(a - b) <= d || fail(m, "expected " + fmt(a) + " to be close to " + fmt(b) + " +/- " + d),
  sameMembers: (a, b, m) => (a.length === b.length && a.every((x) => b.some((y) => deepEq(x, y, true)))) || fail(m, "expected " + fmt(a) + " to have the same members as " + fmt(b)),
  match: (s, re, m) => re.test(s) || fail(m, "expected " + fmt(s) + " to match " + re),
  fail: (m) => fail(m, "assert.fail()"),
  throws: (f, x, m) => { try { f(); } catch (e) { return; } fail(typeof x === "string" ? x : m, "expected function to throw"); },
  doesNotThrow: (f, m) => { try { f(); } catch (e) { fail(m, "expected function to not throw, but it threw " + e); } },
  rejects: async (p, x, m) => { try { await (typeof p === "function" ? p() : p); } catch (e) { return; } fail(typeof x === "string" ? x : m, "expected promise to reject"); },
  doesNotReject: async (p, m) => { try { await (typeof p === "function" ? p() : p); } catch (e) { fail(m, "expected promise to not reject, but it rejected " + e); } },
});
function report(name, err) {
  if (!err) { state.passed++; console.log(pad() + "✓ " + name); }
  else { state.failed++; console.log(pad() + "✗ " + name); console.log(pad() + "    " + (err && err.name ? err.name + ": " : "") + (err && err.message !== undefined ? err.message : String(err))); }
}
function describe(name, fn) {
  console.log(pad() + name);
  depth++;
  try {
    const r = fn();
    if (r && typeof r.then === "function") state.pending.push(r.catch((e) => report(name + " (describe block)", e)));
  } catch (e) { report(name + " (describe block)", e); }
  depth--;
}
function it(name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === "function") {
      const d = depth;
      state.pending.push(r.then(() => { const s = depth; depth = d; report(name); depth = s; }, (e) => { const s = depth; depth = d; report(name, e); depth = s; }));
    } else report(name);
  } catch (e) { report(name, e); }
}
const test = it;
export { describe, it, test, assert, withSubmit, AssertionError };
export default { describe, it, test, assert, withSubmit };
`;
}

const IMPORT_RE = /(\bimport\s*(?:[\w*{}\s,$]+?\s*from\s*)?|\bexport\s*(?:\*|\{[^}]*\})\s*from\s*|\bimport\s*\(\s*)(["'])([^"']+)\2/g;
const stem = (n) => n.replace(/^\.\//, "").replace(/\.(m?js|ts|tsx)$/, "");

// files: { name: jsSource }. Returns a map name -> blob URL with imports rewritten.
function buildModules(files) {
  const byStem = {};
  for (const n of Object.keys(files)) byStem[stem(n)] = n;
  const urls = {}, building = new Set();
  const make = (name) => {
    if (urls[name]) return urls[name];
    if (building.has(name)) return null; // circular import: leave specifier alone
    building.add(name);
    const src = files[name].replace(IMPORT_RE, (m, pre, q, spec) => {
      if (!spec.startsWith(".")) return m;
      const target = byStem[stem(spec)];
      const u = target && make(target);
      return u ? `${pre}${q}${u}${q}` : m;
    });
    urls[name] = URL.createObjectURL(new Blob([src + `\n//# sourceURL=${name}`], { type: "text/javascript" }));
    building.delete(name);
    return urls[name];
  };
  for (const n of Object.keys(files)) make(n);
  return urls;
}

function makeConsole() {
  const fmt = (a) => {
    if (typeof a === "string") return a;
    if (a instanceof Error) return a.stack || String(a);
    try { return JSON.stringify(a, null, 2) ?? String(a); } catch { return String(a); }
  };
  const mk = (kind) => (...args) => post(kind, args.map(fmt).join(" ") + "\n");
  return { log: mk("stdout"), info: mk("stdout"), debug: mk("stdout"), table: mk("stdout"), dir: mk("stdout"), warn: mk("stderr"), error: mk("stderr"), trace: mk("stderr"), group: mk("stdout"), groupEnd: () => {}, time: () => {}, timeEnd: () => {}, assert: (c, ...a) => { if (!c) mk("stderr")("Assertion failed:", ...a); } };
}

async function runModules(jsFiles, entries, submit) {
  const all = { ...jsFiles, "unit_test.js": unitTestSource(submit) };
  const urls = buildModules(all);
  const nameOf = (s) => String(s).replace(/blob:[^\s)]+/g, (u) => Object.keys(urls).find((n) => urls[n] === u.replace(/:\d+:\d+$/, "").replace(/:\d+$/, "")) || u);
  globalThis.__kodreadTests = { passed: 0, failed: 0, pending: [] };
  const realConsole = globalThis.console;
  globalThis.console = makeConsole();
  let code = 0;
  try {
    for (const e of entries) await import(urls[e]);
    // settle async tests (and tests they schedule)
    for (let i = 0; i < 50 && globalThis.__kodreadTests.pending.length; i++) {
      const p = globalThis.__kodreadTests.pending.splice(0);
      await Promise.all(p);
    }
  } catch (e) {
    post("stderr", nameOf((e && e.stack) || String(e)) + "\n");
    code = 1;
  } finally {
    globalThis.console = realConsole;
  }
  const t = globalThis.__kodreadTests;
  const ran = t.passed + t.failed;
  if (ran) post("stdout", `\n${t.passed} passed, ${t.failed} failed\n`);
  if (t.failed) code = 1;
  return { code, tests: ran > 0 };
}

async function runJS({ files, tests, submit }) {
  const t = tests || [];
  return runModules(files, t.length ? t : Object.keys(files), submit);
}

// ---------- TypeScript ----------
const loadTS = once(async () => {
  post("info", "Loading TypeScript compiler (first run only, ~9MB)…\n");
  await loadScript(TS_URL + "typescript.js");
  return globalThis.ts;
});
const libCache = new Map();
async function fetchLib(name) {
  if (libCache.has(name)) return;
  libCache.set(name, null);
  const res = await fetch(TS_URL + name);
  if (!res.ok) throw new Error(`Could not load ${name}`);
  const text = await res.text();
  libCache.set(name, text);
  const refs = [...text.matchAll(/\/\/\/\s*<reference\s+lib="([^"]+)"/g)].map((m) => `lib.${m[1].toLowerCase()}.d.ts`);
  await Promise.all(refs.map(fetchLib));
}
const UNIT_TEST_DTS = `
type AssertFn = { (value: unknown, message?: string): asserts value } & { [k: string]: (...args: any[]) => any };
export declare const assert: AssertFn;
export declare function describe(name: string, fn: () => void | Promise<void>): void;
export declare function it(name: string, fn: () => void | Promise<void>): void;
export declare function test(name: string, fn: () => void | Promise<void>): void;
export declare const withSubmit: boolean;
declare const _default: { describe: typeof describe; it: typeof it; test: typeof test; assert: AssertFn; withSubmit: boolean };
export default _default;
`;

async function runTS({ files, tests, submit }) {
  const ts = await loadTS();
  const LIBS = ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"];
  await Promise.all(LIBS.map(fetchLib));

  const vfs = new Map();
  for (const [n, src] of Object.entries(files)) vfs.set("/" + n, src);
  if (![...vfs.keys()].some((k) => /\/unit_test\.(d\.)?ts$/.test(k))) vfs.set("/unit_test.d.ts", UNIT_TEST_DTS);
  for (const [n, t] of libCache) if (t != null) vfs.set("/" + n, t);

  const options = {
    strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true,
    noEmit: true, skipLibCheck: true, types: [], lib: LIBS, esModuleInterop: true,
    resolveJsonModule: true,
  };
  const norm = (f) => (f.startsWith("/") ? f : "/" + f);
  const host = {
    getSourceFile: (fn, lv) => { const t = vfs.get(norm(fn)); return t === undefined ? undefined : ts.createSourceFile(fn, t, lv, true); },
    getDefaultLibFileName: () => "/lib.d.ts",
    getDefaultLibLocation: () => "/",
    writeFile: () => {},
    getCurrentDirectory: () => "/",
    getDirectories: () => [],
    fileExists: (fn) => vfs.has(norm(fn)),
    readFile: (fn) => vfs.get(norm(fn)),
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    directoryExists: () => true,
  };
  const roots = Object.keys(files).filter((n) => /\.tsx?$/.test(n)).map((n) => "/" + n);
  const program = ts.createProgram(roots, options, host);
  const diags = ts.getPreEmitDiagnostics(program).filter((d) => !d.file || !/\/lib\.[^/]*\.d\.ts$/.test(d.file.fileName));
  if (diags.length) {
    const text = ts.formatDiagnostics(diags, { getCanonicalFileName: (f) => f, getCurrentDirectory: () => "/", getNewLine: () => "\n" });
    post("stderr", text.replace(/^\//gm, "") + `\nFound ${diags.length} error${diags.length > 1 ? "s" : ""}.\n`);
    return { code: 2, tests: (tests || []).length > 0 };
  }
  const js = {};
  for (const [n, src] of Object.entries(files)) {
    if (/\.d\.ts$/.test(n)) continue;
    const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }, fileName: n });
    js[n.replace(/\.tsx?$/, ".js")] = out.outputText;
  }
  const t = (tests || []).map((n) => n.replace(/\.tsx?$/, ".js"));
  return runModules(js, t.length ? t : Object.keys(js), submit);
}

// ============================== Go (GopherJS) ==============================
const loadGo = once(async () => {
  post("info", "Loading the Go compiler (first run only, ~5 MB)…\n");
  await loadScript(GO2JS_URL + "/go2js-compile.js");
  return globalThis.go2jsCompile;
});
async function runGo({ source }) {
  const compile = await loadGo();
  const [err, js] = await new Promise((res) => compile(source, GO2JS_URL, (e, j) => res([e, j])));
  if (err) { post("goerr", String(err)); return { code: 2, tests: false }; }
  return new Promise((resolve) => {
    const saved = [console.log, console.error, console.warn];
    let done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      try { globalThis.__goFlush?.(); } catch {}
      [console.log, console.error, console.warn] = saved;
      removeEventListener("error", onErr);
      resolve({ code, tests: false });
    };
    const onErr = (e) => { e.preventDefault(); post("stderr", String(e.error?.message || e.message) + "\n"); finish(2); };
    addEventListener("error", onErr);
    console.log = (...a) => post("stdout", a.join(" ") + "\n");
    console.error = console.warn = (...a) => { post("stderr", a.join(" ") + "\n"); if (/^(panic|fatal error|runtime error)/.test(String(a[0]))) setTimeout(() => finish(2)); };
    globalThis.__goExit = finish;
    // tell us when main returns (GopherJS keeps that flag private)
    (0, eval)(js.replace("$synthesizeMethods();", "globalThis.__goFlush = $flushConsole; $synthesizeMethods();").replace("$mainFinished = true;", "$mainFinished = true; globalThis.__goExit(0);"));
  });
}

// ============================== SQL ==============================
const loadSQL = once(async () => {
  post("info", "Loading SQLite (first run only)…\n");
  await loadScript(SQLJS_URL + "sql-wasm.js");
  return initSqlJs({ locateFile: (f) => SQLJS_URL + f });
});
function table(res) {
  const cols = res.columns, rows = res.values.map((r) => r.map((v) => (v === null ? "NULL" : v instanceof Uint8Array ? "<blob>" : String(v))));
  const w = cols.map((c, i) => Math.max(c.length, ...rows.map((r) => r[i].length)));
  const line = (cells) => "| " + cells.map((c, i) => c.padEnd(w[i])).join(" | ") + " |";
  const sep = "+-" + w.map((x) => "-".repeat(x)).join("-+-") + "-+";
  return [sep, line(cols), sep, ...rows.map(line), sep].join("\n") + `\n(${rows.length} row${rows.length === 1 ? "" : "s"})\n`;
}
async function runSQL({ files, order }) {
  const SQL = await loadSQL();
  const db = new SQL.Database();
  try {
    for (const name of order) {
      let results;
      try {
        results = db.exec(files[name]);
      } catch (e) {
        post("stderr", `${name}: Error: ${e.message}\n`);
        return { code: 1, tests: false };
      }
      if (!/_up\.sql$/.test(name)) for (const r of results) post("stdout", table(r) + "\n");
    }
    return { code: 0, tests: false };
  } finally {
    db.close();
  }
}

// ============================== dispatch ==============================
window.addEventListener("message", async (e) => {
  const msg = e.data;
  if (e.source === parent && msg?.__bdr && msg.kind === "ping") return parent.postMessage({ __bdr: true, kind: "ready" }, "*");
  if (e.source !== parent || !msg || !msg.__bdr || msg.kind !== "run") return;
  currentId = msg.id;
  let result = { code: 1, tests: false };
  try {
    const run = { python: runPython, javascript: runJS, typescript: runTS, sql: runSQL, go: runGo }[msg.lang];
    if (!run) throw new Error(`Unsupported language: ${msg.lang}`);
    result = await run(msg);
  } catch (err) {
    post("stderr", String((err && err.stack) || err) + "\n");
  }
  parent.postMessage({ __bdr: true, id: currentId, kind: "done", text: String(result.code), tests: !!result.tests }, "*");
});

parent.postMessage({ __bdr: true, kind: "ready" }, "*");
