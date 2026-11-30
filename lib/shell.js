// A simulated bash for Kodread. Not a real Linux: a small shell language over an
// in-browser filesystem (vfs.js), with the commands coding books use most.
//   - pipes, && || ;, redirects (> >> < 2> 2>&1 &>), quotes, $VAR ${VAR} $? ~, $(…) and `…`, globs
//   - files: ls cat echo printf mkdir rm cp mv touch head tail wc grep sort uniq cut sed tr tee find tree …
//   - git: real git (isomorphic-git) on the same files, no network
//   - go: build/run/test/mod/fmt/vet/version via Go Playground relay or Compiler Explorer
//   - python3 node gcc g++ rustc javac/java … run through the same runners as the code panel
import { resolvePath, dirname, basename, normalize } from "./vfs.js";

const HOME = "/home/reader";
const ENC = new TextEncoder();

// ------------------------------------------------------------------ tokenizer
// word = { parts: [{ q: "" | "'" | '"' | "$(", s }] }, op = { op: "|" ... }
function tokenize(src) {
  const toks = [];
  let i = 0;
  let word = null;
  const push = (q, s) => {
    word ||= { parts: [] };
    const lastPart = word.parts[word.parts.length - 1];
    if (q === "" && lastPart?.q === "") lastPart.s += s; // keep unquoted text together so $VAR expands
    else word.parts.push({ q, s });
  };
  const endWord = () => { if (word) { toks.push(word); word = null; } };
  const readSub = (open, close) => { // returns inner text, i positioned after close
    let depth = 1, j = i, q = null;
    while (j < src.length) {
      const c = src[j];
      if (q) { if (c === q) q = null; else if (c === "\\" && q === '"') j++; }
      else if (c === "'" || c === '"') q = c;
      else if (open && src.startsWith(open, j)) { depth++; j += open.length - 1; }
      else if (src.startsWith(close, j)) { depth--; if (!depth) break; }
      j++;
    }
    const inner = src.slice(i, j);
    i = j + close.length;
    return inner;
  };
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t") { endWord(); i++; continue; }
    if (c === "\n") { endWord(); toks.push({ op: ";" }); i++; continue; }
    if (c === "#" && !word) { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "\\" && i + 1 < src.length) { if (src[i + 1] === "\n") { i += 2; continue; } push("'", src[i + 1]); i += 2; continue; }
    if (c === "'") { const j = src.indexOf("'", i + 1); const e = j < 0 ? src.length : j; push("'", src.slice(i + 1, e)); i = e + 1; continue; }
    if (c === '"') {
      let j = i + 1, s = "";
      while (j < src.length && src[j] !== '"') {
        if (src[j] === "\\" && '"\\$`'.includes(src[j + 1])) { s += src[j + 1]; j += 2; continue; }
        if (src.startsWith("$(", j)) { if (s) push('"', s); s = ""; i = j + 2; push("$(", readSub("(", ")")); j = i; continue; }
        s += src[j++];
      }
      push('"', s);
      i = j + 1;
      continue;
    }
    if (src.startsWith("$(", i)) { i += 2; push("$(", readSub("(", ")")); continue; }
    if (c === "`") { i++; push("$(", readSub(null, "`")); continue; }
    const ops = ["2>&1", "&>>", "&>", "2>>", "2>", ">>", "||", "&&", ">|", ">", "<", "|", ";", "&"];
    const op = ops.find((o) => src.startsWith(o, i));
    if (op && !(op.startsWith("2") && word)) { endWord(); toks.push({ op }); i += op.length; continue; }
    push("", c);
    i++;
  }
  endWord();
  return toks;
}

// ------------------------------------------------------------------ parser
// list: [{ pipeline: [cmd], next: "&&" | "||" | ";" }], cmd: { words: [word], redirs: [{ op, target }] }
function parse(src) {
  const toks = tokenize(src);
  const list = [];
  let pipeline = [], cmd = { words: [], redirs: [] };
  const endCmd = () => { if (cmd.words.length || cmd.redirs.length) pipeline.push(cmd); cmd = { words: [], redirs: [] }; };
  const endPipe = (next) => { endCmd(); if (pipeline.length) list.push({ pipeline, next }); pipeline = []; };
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.parts) { cmd.words.push(t); continue; }
    if (t.op === "|") endCmd();
    else if (t.op === "&&" || t.op === "||" || t.op === ";" || t.op === "&") endPipe(t.op === "&" ? ";" : t.op);
    else if (t.op === "2>&1") cmd.redirs.push({ op: "2>&1" });
    else {
      const target = toks[k + 1];
      if (!target?.parts) throw new Error(`syntax error near unexpected token '${t.op}'`);
      cmd.redirs.push({ op: t.op, target });
      k++;
    }
  }
  endPipe(";");
  return list;
}

const globToRe = (g) => new RegExp("^" + g.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]") + "$");

// ------------------------------------------------------------------ shell
export class Shell {
  constructor({ fs, runners = {}, onMissingFile, user = "reader", host = "kodread" }) {
    this.fs = fs;
    this.runners = runners;
    this.onMissingFile = onMissingFile;
    this.env = { HOME, USER: user, HOSTNAME: host, PATH: "/usr/local/bin:/usr/bin:/bin", SHELL: "/bin/bash", LANG: "en_US.UTF-8", PWD: HOME, GOPATH: `${HOME}/go`, TERM: "xterm-256color" };
    this.cwd = HOME;
    this.last = 0;
    this.history = [];
    this.aliases = { ll: "ls -l", la: "ls -a" };
  }
  async init() {
    if (!this.fs.exists(HOME)) await this.fs.mkdir(HOME, { recursive: true });
    const saved = this.fs.readText(`${HOME}/.kodread_cwd`);
    if (saved && this.fs.isDir(saved.trim())) this.cwd = saved.trim();
    this.env.PWD = this.cwd;
  }
  prompt() {
    const d = this.cwd === HOME ? "~" : this.cwd.startsWith(HOME + "/") ? "~" + this.cwd.slice(HOME.length) : this.cwd;
    return `${this.env.USER}@${this.env.HOSTNAME}:${d}$ `;
  }
  path(p) { return resolvePath(this.cwd, p === "~" ? HOME : p?.startsWith("~/") ? HOME + p.slice(1) : p); }

  // Run a line or script. out(kind, text) receives "stdout" / "stderr" / "info".
  async run(src, out) {
    src = src.replace(/^\s*[$%]\s+/gm, ""); // book prompts: "$ go run ." -> "go run ."
    if (/^\s*(if|for|while|until|case|function)\b|\b(then|do|done|fi|esac)\s*($|;)/m.test(src)) {
      out("stderr", "kodread: if/for/while/case aren't supported by the simulated shell (simple commands, pipes and && work)\n");
      return (this.last = 2);
    }
    let list;
    try { list = parse(src); } catch (e) { out("stderr", `bash: ${e.message}\n`); return (this.last = 2); }
    let skip = null;
    for (const { pipeline, next } of list) {
      if (skip === "&&" && this.last !== 0) { skip = next; continue; }
      if (skip === "||" && this.last === 0) { skip = next; continue; }
      this.last = await this.runPipeline(pipeline, out);
      skip = next;
      if (this.exitRequested) break;
    }
    return this.last;
  }

  async expandWord(w, { glob = true } = {}) {
    let s = "", globbable = false;
    for (let pi = 0; pi < w.parts.length; pi++) {
      const p = w.parts[pi];
      if (p.q === "'") s += p.s;
      else if (p.q === "$(") {
        let buf = "";
        await this.run(p.s, (k, t) => { if (k === "stdout") buf += t; });
        s += buf.replace(/\n+$/, "");
      } else {
        let t = p.s;
        if (p.q === "" && pi === 0 && (t === "~" || t.startsWith("~/"))) t = HOME + t.slice(1);
        t = t.replace(/\$(\?|\{[^}]+\}|[A-Za-z_]\w*|\d)/g, (_, n) => {
          n = n.replace(/^\{|\}$/g, "");
          if (n === "?") return String(this.last);
          const dm = n.match(/^(\w+):-(.*)$/);
          if (dm) return this.env[dm[1]] ?? dm[2];
          return this.env[n] ?? "";
        });
        if (p.q === "" && /[*?]/.test(t)) globbable = true;
        s += t;
      }
    }
    if (glob && globbable) {
      const matches = await this.glob(s);
      if (matches.length) return matches;
    }
    return [s];
  }
  async glob(pattern) {
    const abs = pattern.startsWith("/");
    const segs = pattern.split("/").filter((x, i) => x || i === 0);
    let cur = [abs ? "/" : this.cwd];
    let rel = [abs ? "/" : ""];
    for (const seg of segs) {
      if (!seg) continue;
      const next = [], nextRel = [];
      for (let i = 0; i < cur.length; i++) {
        if (/[*?]/.test(seg)) {
          if (!this.fs.isDir(cur[i])) continue;
          const re = globToRe(seg);
          for (const name of await this.fs.readdir(cur[i])) {
            if (name.startsWith(".") && !seg.startsWith(".")) continue;
            if (re.test(name)) { next.push(resolvePath(cur[i], name)); nextRel.push(rel[i] ? (rel[i].endsWith("/") ? rel[i] : rel[i] + "/") + name : name); }
          }
        } else { next.push(resolvePath(cur[i], seg)); nextRel.push(rel[i] ? (rel[i].endsWith("/") ? rel[i] : rel[i] + "/") + seg : seg); }
      }
      cur = next; rel = nextRel;
    }
    return rel.filter((_, i) => this.fs.exists(cur[i])).sort();
  }

  async runPipeline(pipeline, out) {
    let input = "";
    let code = 0;
    for (let i = 0; i < pipeline.length; i++) {
      const cmd = pipeline[i];
      const last = i === pipeline.length - 1;
      let args = [];
      for (const w of cmd.words) args.push(...(await this.expandWord(w)));
      // VAR=value assignments
      const assigns = {};
      while (args.length && /^[A-Za-z_]\w*=/.test(args[0])) { const [k, ...v] = args.shift().split("="); assigns[k] = v.join("="); }
      if (!args.length) { Object.assign(this.env, assigns); code = 0; continue; }
      if (this.aliases[args[0]]) args = [...this.aliases[args[0]].split(" "), ...args.slice(1)];
      // redirects
      let outFile = null, append = false, errFile = null, errAppend = false, errToOut = false, both = false;
      let stdin = i === 0 ? null : input;
      for (const r of cmd.redirs) {
        if (r.op === "2>&1") { errToOut = true; continue; }
        const [target] = await this.expandWord(r.target, { glob: false });
        if (r.op === "<") {
          const t = this.fs.readText(this.path(target));
          if (t === null) { out("stderr", `bash: ${target}: No such file or directory\n`); return 1; }
          stdin = t;
        } else if (r.op === ">" || r.op === ">|" || r.op === ">>") { outFile = target; append = r.op === ">>"; }
        else if (r.op === "2>" || r.op === "2>>") { errFile = target; errAppend = r.op === "2>>"; }
        else if (r.op === "&>" || r.op === "&>>") { outFile = target; append = r.op === "&>>"; both = true; }
      }
      let buf = "", ebuf = "";
      const capture = !last || outFile;
      const io = {
        stdin: stdin ?? "",
        hasStdin: stdin !== null,
        stdout: (t) => { if (capture) buf += t; else out("stdout", t); },
        stderr: (t) => {
          if (errFile && errFile !== "/dev/null") ebuf += t;
          else if (errFile === "/dev/null") {}
          else if ((errToOut || both) && capture) buf += t;
          else out("stderr", t);
        },
        info: (t) => out("info", t),
      };
      const saved = {};
      for (const k in assigns) { saved[k] = this.env[k]; this.env[k] = assigns[k]; }
      try {
        code = await this.exec(args, io);
      } catch (e) {
        io.stderr(`${args[0]}: ${e.message}\n`);
        code = 1;
      }
      for (const k in assigns) { if (saved[k] === undefined) delete this.env[k]; else this.env[k] = saved[k]; }
      if (outFile && outFile !== "/dev/null") {
        const p = this.path(outFile);
        try {
          const prev = append ? this.fs.readText(p) ?? "" : "";
          await this.fs.writeFile(p, prev + buf);
        } catch (e) { out("stderr", `bash: ${outFile}: ${e.code === "ENOENT" ? "No such file or directory" : e.message}\n`); code = 1; }
        buf = "";
      }
      if (errFile && errFile !== "/dev/null") {
        const p = this.path(errFile);
        const prev = errAppend ? this.fs.readText(p) ?? "" : "";
        await this.fs.writeFile(p, prev + ebuf);
      }
      input = buf;
    }
    return code;
  }

  async exec(args, io) {
    const [name, ...rest] = args;
    const fn = COMMANDS[name];
    if (fn) return fn.call(this, rest, io, name);
    // ./program (something we built) or a script
    if (name.includes("/")) return this.runFile(name, rest, io);
    const lang = RUN_CMDS[name];
    if (lang) return this.runLang(lang, name, rest, io);
    if (NET_CMDS.has(name)) { io.stderr(`${name}: the simulated shell has no network or package installs. Run this in your own terminal.\n`); return 1; }
    io.stderr(`bash: ${name}: command not found  (simulated shell: type 'help' to see what's available)\n`);
    return 127;
  }

  // ---------- running programs ----------
  async ensureFile(rel, lang, io) {
    const p = this.path(rel);
    if (this.fs.exists(p) || !this.onMissingFile) return this.fs.exists(p);
    const made = await this.onMissingFile(rel, lang);
    if (!made) return false;
    await this.fs.mkdir(dirname(p), { recursive: true });
    await this.fs.writeFile(p, made.text);
    io.info(`(Kodread created ${rel} from the code on ${made.where})\n`);
    return true;
  }
  async runFile(name, args, io) {
    const p = this.path(name);
    const text = this.fs.readText(p);
    if (text === null) { io.stderr(`bash: ${name}: No such file or directory\n`); return 127; }
    if (text.startsWith("#!kodread-binary\n")) {
      const bin = JSON.parse(text.slice(15));
      return this.runBuilt(bin, args, io);
    }
    if (/^#!.*\b(bash|sh)\b/.test(text) || /\.sh$/.test(name)) return this.run(text, (k, t) => (k === "stderr" ? io.stderr(t) : k === "info" ? io.info(t) : io.stdout(t)));
    const sheb = text.match(/^#!\S*?(?:env\s+)?(\w+)/);
    if (sheb && RUN_CMDS[sheb[1]]) return this.runLang(RUN_CMDS[sheb[1]], sheb[1], [name, ...args], io);
    io.stderr(`bash: ${name}: cannot execute: not a program Kodread can run\n`);
    return 126;
  }
  async runBuilt(bin, args, io) {
    if (bin.lang === "go") return goExec.call(this, bin.files, io, { args });
    return this.runSource(bin.lang, bin.files, io, { args });
  }
  async runLang(lang, cmd, args, io) {
    // python3 -c "code", node -e "code"
    if ((cmd.startsWith("python") && args[0] === "-c") || (cmd === "node" && (args[0] === "-e" || args[0] === "-p"))) {
      return this.runSource(lang, [{ path: `main.${EXT[lang]}`, text: args[0] === "-p" ? `console.log(${args[1]})` : args[1] || "" }], io, {});
    }
    const outIdx = args.indexOf("-o");
    const outName = outIdx >= 0 ? args[outIdx + 1] : null;
    const files = args.filter((a, i) => !a.startsWith("-") && (outIdx < 0 || i !== outIdx + 1));
    if (cmd === "java" && files[0] && !/\.java$/.test(files[0])) files[0] += ".java"; // `java Main` after javac
    if (!files.length) { io.stderr(`${cmd}: the simulated shell can't start an interactive ${cmd}. Give it a file, e.g. ${cmd} main.${EXT[lang]}\n`); return 2; }
    const srcFiles = [];
    for (const f of files) {
      if (!(await this.ensureFile(f, lang, io))) { io.stderr(`${cmd}: can't open file '${f}': No such file or directory\n`); return 2; }
      srcFiles.push({ path: f, text: this.fs.readText(this.path(f)) });
    }
    // compile-only commands produce a runnable file
    const compileOnly = COMPILERS.has(cmd);
    if (compileOnly) {
      const target = outName || (cmd === "javac" ? basename(files[0]).replace(/\.java$/, ".class") : "a.out");
      const check = await this.runSource(lang, srcFiles, io, { checkOnly: true });
      if (check !== 0) return check;
      await this.fs.writeFile(this.path(target), "#!kodread-binary\n" + JSON.stringify({ lang, files: srcFiles }), { mode: 0o100755 });
      return 0;
    }
    // siblings in the same folder (imports between .py / .js files)
    const dir = dirname(this.path(files[0]));
    const sibs = this.fs.walk(dir).filter((f) => !f.path.includes("/") && f.path.endsWith("." + EXT[lang]) && !srcFiles.some((s) => s.path === f.path));
    return this.runSource(lang, [...srcFiles.map((f) => ({ path: basename(f.path), text: f.text })), ...sibs.map((f) => ({ path: f.path, text: f.text }))], io, { args: args.slice(args.indexOf(files[0]) + 1) });
  }
  // run (or just compile) source files in a language
  async runSource(lang, files, io, { args = [], checkOnly = false } = {}) {
    const R = this.runners;
    if (["python", "javascript", "typescript", "sql"].includes(lang)) {
      if (checkOnly) return 0;
      const map = Object.fromEntries(files.map((f) => [basename(f.path), f.text]));
      const m = await R.sandbox.run({ lang, files: map, order: [basename(files[0].path)], tests: [], submit: false, stdin: io.hasStdin ? io.stdin : "" }, (k, t) => (k === "stderr" ? io.stderr(t) : k === "info" ? io.info(t) : io.stdout(t)));
      return m.text === "killed" ? 130 : Number(m.text) || 0;
    }
    if (lang === "go") return goExec.call(this, files, io, { args, checkOnly });
    // compiled on Compiler Explorer: one file (C/C++ get their local headers inlined)
    let src = files[0].text;
    if (lang === "c" || lang === "cpp") src = inlineHeaders(files[0], (inc) => this.fs.readText(resolvePath(dirname(this.path(files[0].path)), inc)));
    io.info(`(compiling on Compiler Explorer…)\n`);
    const d = await R.ceRun(lang, src, { stdin: io.hasStdin ? io.stdin : "", runArgs: args });
    if (!d.built) { io.stderr(d.buildOutput.trim() + "\n"); return 1; }
    if (d.buildOutput.trim()) io.stderr(d.buildOutput.trim() + "\n");
    if (checkOnly) return 0;
    if (d.stdout) io.stdout(d.stdout.endsWith("\n") ? d.stdout : d.stdout + "\n");
    if (d.stderr) io.stderr(d.stderr.endsWith("\n") ? d.stderr : d.stderr + "\n");
    return d.code ?? 0;
  }
}

function inlineHeaders(file, read, seen = new Set()) {
  return file.text.split("\n").map((ln) => {
    const m = ln.match(/^\s*#\s*include\s+"([^"]+)"/);
    if (!m || seen.has(m[1])) return m ? "" : ln;
    const t = read(m[1]);
    if (t === null) return ln;
    seen.add(m[1]);
    return inlineHeaders({ text: t.replace(/^\s*#\s*pragma\s+once\s*$/m, "") }, read, seen);
  }).join("\n");
}

const EXT = { python: "py", javascript: "js", typescript: "ts", sql: "sql", go: "go", c: "c", cpp: "cpp", rust: "rs", java: "java", kotlin: "kt", ruby: "rb", perl: "pl", lua: "lua", swift: "swift", dart: "dart", haskell: "hs", scala: "scala", julia: "jl", zig: "zig", crystal: "cr", csharp: "cs" };
const RUN_CMDS = {
  python: "python", python3: "python", node: "javascript", deno: "typescript", bun: "typescript", "ts-node": "typescript", tsx: "typescript",
  gcc: "c", cc: "c", clang: "c", "g++": "cpp", "clang++": "cpp", "c++": "cpp", rustc: "rust", javac: "java", java: "java",
  kotlinc: "kotlin", kotlin: "kotlin", ruby: "ruby", perl: "perl", lua: "lua", swift: "swift", swiftc: "swift", dart: "dart",
  runghc: "haskell", ghc: "haskell", scala: "scala", julia: "julia", crystal: "crystal", sqlite3: "sql",
};
const COMPILERS = new Set(["gcc", "cc", "clang", "g++", "clang++", "c++", "rustc", "javac", "kotlinc", "swiftc", "ghc"]);
const NET_CMDS = new Set(["curl", "wget", "ssh", "scp", "apt", "apt-get", "brew", "npm", "npx", "pip", "pip3", "yarn", "pnpm", "docker", "kubectl", "sudo", "make", "cargo", "gem", "composer", "dotnet", "mvn", "gradle", "ping", "nc", "telnet"]);

// ------------------------------------------------------------------ go
async function goExec(files, io, { args = [], checkOnly = false, test = false, verbose = false } = {}) {
  const R = this.runners;
  let goFiles = files.filter((f) => f.path.endsWith(".go"));
  if (!goFiles.length) { io.stderr("go: no Go files\n"); return 1; }
  const tests = goFiles.filter((f) => f.path.endsWith("_test.go"));
  let prog = goFiles.filter((f) => !f.path.endsWith("_test.go")).map((f) => ({ ...f, text: R.goFixImports(f.text) }));
  if (test) {
    const names = [];
    for (const t of tests) for (const m of t.text.matchAll(/^func\s+(Test\w*)\s*\(\s*\w+\s+\*testing\.T\s*\)/gm)) names.push(m[1]);
    if (!names.length) { io.stdout("?   \t[no test files]\n"); return 0; }
    prog = prog.map((f) => ({ ...f, text: f.text.replace(/\bfunc\s+main\s*\(\s*\)/, "func kodreadUserMain()") }));
    prog.push(...tests.map((t) => ({ path: t.path.replace(/_test\.go$/, "_tests.go"), text: R.goFixImports(t.text.replace(/^package\s+\w+/m, "package main")) })));
    prog.push({ path: "zz_kodread_main.go", text: `package main\n\nimport (\n\t"flag"\n\t"testing"\n)\n\nfunc main() {\n\ttesting.Init()\n\t${verbose ? 'flag.Set("test.v", "true")' : "_ = flag.Set"}\n\ttesting.Main(func(_, _ string) (bool, error) { return true, nil }, []testing.InternalTest{\n${names.map((n) => `\t\t{Name: "${n}", F: ${n}},`).join("\n")}\n\t}, nil, nil)\n}\n` });
  } else if (checkOnly) {
    // build without running main: exit right after package initialisation
    prog.push({ path: "zz_kodread_build.go", text: `package main\n\nimport "os"\n\nfunc init() { os.Exit(0) }\n` });
  }
  prog = prog.map((f) => ({ ...f, text: f.text.replace(/^package\s+\w+/m, "package main") }));
  let firstStatus = true;
  const d = await R.goRun(prog, { onStatus: (m) => { if (firstStatus) { io.info(`(${m.replace(/^Compiling on/, "compiling on")})\n`); firstStatus = false; } } });
  const clean = (s) => (s || "").replace(/^# command-line-arguments\n?/m, "").replace(/main\.go:(\d+)/g, "main.go:$1");
  if (!d.built) {
    const mod = this.goModule();
    io.stderr(`# ${mod || "command-line-arguments"}\n` + clean(d.buildOutput).trim() + "\n");
    return 1;
  }
  if (d.buildOutput?.trim()) io.stderr(clean(d.buildOutput).trim() + "\n");
  if (checkOnly) return 0;
  if (d.stdout) io.stdout(d.stdout);
  if (d.stderr) io.stderr(d.stderr);
  if (test) {
    const failed = /^(--- FAIL|FAIL)/m.test((d.stdout || "") + (d.stderr || ""));
    const mod = this.goModule() || "command-line-arguments";
    io.stdout(failed ? `FAIL\t${mod}\t(simulated)\n` : `ok  \t${mod}\t(simulated)\n`);
    return failed ? 1 : 0;
  }
  return d.code ?? 0;
}

// ------------------------------------------------------------------ git (isomorphic-git)
async function gitCmd(args, io) {
  const git = globalThis.git;
  if (!git) { io.stderr("git: not available\n"); return 1; }
  const fs = this.fs;
  const findRoot = (dir) => { for (let d = dir; ; d = dirname(d)) { if (fs.isDir(d + "/.git")) return d; if (d === "/") return null; } };
  const [sub, ...a] = args;
  const flags = new Set(a.filter((x) => x.startsWith("-")));
  const pos = a.filter((x) => !x.startsWith("-"));
  const optVal = (...names) => { for (const n of names) { const i = a.findIndex((x) => x === n || (n === "-m" && /^-[a-z]*m$/.test(x))); if (i >= 0) return a[i + 1]; const eq = a.find((x) => x.startsWith(n + "=")); if (eq) return eq.slice(n.length + 1); } return undefined; };
  const globalCfg = () => { try { return JSON.parse(fs.readText(`${HOME}/.kodread_gitconfig`) || "{}"); } catch { return {}; } };
  if (!sub || sub === "help" || sub === "--help") { io.stdout("usage: git <command>\nSimulated git (isomorphic-git) supports: init, config, add, rm, mv, status, commit, log, diff, show, branch, checkout, switch, merge, tag, reset, restore, rev-parse. No network: clone/push/pull/fetch aren't available.\n"); return 0; }
  if (sub === "--version" || sub === "version") { io.stdout("git version 2.x (simulated: isomorphic-git in your browser)\n"); return 0; }
  if (["clone", "push", "pull", "fetch", "remote", "submodule"].includes(sub) && !(sub === "remote" && !pos.length)) {
    if (sub === "remote") { io.stdout(""); return 0; }
    io.stderr(`git ${sub}: the simulated git has no network. Run this in your own terminal.\n`); return 1;
  }
  if (sub === "init") {
    const dir = this.path(pos[0] || ".");
    await fs.mkdir(dir, { recursive: true });
    const existed = fs.isDir(dir + "/.git");
    await git.init({ fs, dir, defaultBranch: optVal("-b", "--initial-branch") || "main" });
    io.stdout(`${existed ? "Reinitialized existing" : "Initialized empty"} Git repository in ${dir}/.git/\n`);
    return 0;
  }
  if (sub === "config") {
    const isGlobal = flags.has("--global");
    const [key, ...vals] = pos;
    const value = vals.join(" ");
    if (isGlobal || !findRoot(this.cwd)) {
      const cfg = globalCfg();
      if (!value) { if (cfg[key] === undefined) return 1; io.stdout(cfg[key] + "\n"); return 0; }
      cfg[key] = value;
      await fs.writeFile(`${HOME}/.kodread_gitconfig`, JSON.stringify(cfg));
      return 0;
    }
    const dir = findRoot(this.cwd);
    if (!value) { const v = await git.getConfig({ fs, dir, path: key }); if (v === undefined) return 1; io.stdout(v + "\n"); return 0; }
    await git.setConfig({ fs, dir, path: key, value });
    return 0;
  }
  const dir = findRoot(this.cwd);
  if (!dir) { io.stderr("fatal: not a git repository (or any of the parent directories): .git\n"); return 128; }
  const rel = (p) => { const abs = this.path(p); return abs === dir ? "." : abs.slice(dir.length + 1); };
  const author = async () => {
    const g = globalCfg();
    const name = (await git.getConfig({ fs, dir, path: "user.name" })) || g["user.name"] || "Kodread";
    const email = (await git.getConfig({ fs, dir, path: "user.email" })) || g["user.email"] || "reader@localhost";
    return { name, email };
  };
  const branch = async () => (await git.currentBranch({ fs, dir, fullname: false })) || "HEAD";
  const matrix = async () => git.statusMatrix({ fs, dir, filter: (f) => !f.startsWith(".kodread_") });
  const short = (oid) => oid.slice(0, 7);

  switch (sub) {
    case "add": {
      const all = flags.has("-A") || flags.has("--all") || pos.includes(".") || pos.includes("*");
      const m = await matrix();
      const targets = all ? m.map((r) => r[0]) : pos.map(rel);
      let n = 0;
      for (const [f, head, work] of m) {
        if (!targets.some((t) => t === "." || f === t || f.startsWith(t.replace(/\/$/, "") + "/"))) continue;
        if (work === 0) await git.remove({ fs, dir, filepath: f });
        else await git.add({ fs, dir, filepath: f });
        n++;
      }
      if (!all) for (const t of targets) if (!m.some(([f]) => f === t || f.startsWith(t + "/"))) { io.stderr(`fatal: pathspec '${t}' did not match any files\n`); return 128; }
      void n;
      return 0;
    }
    case "rm": {
      for (const p of pos) { const f = rel(p); await git.remove({ fs, dir, filepath: f }); if (!flags.has("--cached")) await fs.unlink(this.path(p)).catch(() => {}); io.stdout(`rm '${f}'\n`); }
      return 0;
    }
    case "mv": {
      const [from, to] = pos;
      const text = await fs.readFile(this.path(from));
      await fs.writeFile(this.path(to), text);
      await fs.unlink(this.path(from));
      await git.remove({ fs, dir, filepath: rel(from) });
      await git.add({ fs, dir, filepath: rel(to) });
      return 0;
    }
    case "status": {
      const m = await matrix();
      const staged = [], unstaged = [], untracked = [];
      for (const [f, head, work, stage] of m) {
        if (head === 0 && work === 2 && stage === 0) untracked.push(f);
        if (head === 0 && stage >= 2) staged.push(["new file", f]);
        else if (head === 1 && stage === 0) staged.push(["deleted", f]);
        else if (head === 1 && stage === 2) staged.push(["modified", f]);
        else if (head === 1 && stage === 3) staged.push(["modified", f]);
        if (stage !== 0 && work === 0) unstaged.push(["deleted", f]);
        else if ((stage === 1 && work === 2) || (stage === 3 && work === 2)) unstaged.push(["modified", f]);
      }
      if (flags.has("-s") || flags.has("--short") || flags.has("--porcelain")) {
        for (const [k, f] of staged) io.stdout(`${k === "new file" ? "A" : k === "deleted" ? "D" : "M"}  ${f}\n`);
        for (const [k, f] of unstaged) io.stdout(` ${k === "deleted" ? "D" : "M"} ${f}\n`);
        for (const f of untracked) io.stdout(`?? ${f}\n`);
        return 0;
      }
      let headOid = null;
      try { headOid = await git.resolveRef({ fs, dir, ref: "HEAD" }); } catch {}
      io.stdout(`On branch ${await branch()}\n`);
      if (!headOid) io.stdout("\nNo commits yet\n");
      if (staged.length) io.stdout("\nChanges to be committed:\n  (use \"git restore --staged <file>...\" to unstage)\n" + staged.map(([k, f]) => `\t${(k + ":").padEnd(12)}${f}\n`).join(""));
      if (unstaged.length) io.stdout("\nChanges not staged for commit:\n  (use \"git add <file>...\" to update what will be committed)\n" + unstaged.map(([k, f]) => `\t${(k + ":").padEnd(12)}${f}\n`).join(""));
      if (untracked.length) io.stdout("\nUntracked files:\n  (use \"git add <file>...\" to include in what will be committed)\n" + untracked.map((f) => `\t${f}\n`).join(""));
      if (!staged.length && !unstaged.length && !untracked.length) io.stdout(headOid ? "nothing to commit, working tree clean\n" : "\nnothing to commit (create/copy files and use \"git add\" to track)\n");
      else if (!staged.length) io.stdout("\nno changes added to commit (use \"git add\" and/or \"git commit -a\")\n");
      return 0;
    }
    case "commit": {
      const message = optVal("-m", "--message");
      if (!message) { io.stderr("Aborting commit: the simulated git needs a message: git commit -m \"message\"\n"); return 1; }
      if (flags.has("-a") || flags.has("-am") || a.includes("-am")) for (const [f, head, work] of await matrix()) if (head === 1 && work === 2) await git.add({ fs, dir, filepath: f }); else if (head === 1 && work === 0) await git.remove({ fs, dir, filepath: f });
      const m = await matrix();
      const changes = m.filter(([, head, , stage]) => (head === 0 && stage >= 2) || (head === 1 && stage !== 1));
      let headOid = null;
      try { headOid = await git.resolveRef({ fs, dir, ref: "HEAD" }); } catch {}
      if (!changes.length && !flags.has("--allow-empty")) { io.stdout(`On branch ${await branch()}\nnothing to commit, working tree clean\n`); return 1; }
      const oid = await git.commit({ fs, dir, message, author: await author() });
      const created = changes.filter(([, h]) => h === 0).length, deleted = changes.filter(([, , , s]) => s === 0).length;
      io.stdout(`[${await branch()}${headOid ? "" : " (root-commit)"} ${short(oid)}] ${message.split("\n")[0]}\n ${changes.length} file${changes.length === 1 ? "" : "s"} changed${created ? `, ${created} new` : ""}${deleted ? `, ${deleted} deleted` : ""}\n`);
      return 0;
    }
    case "log": {
      const n = Number(optVal("-n") || (a.find((x) => /^-\d+$/.test(x)) || "").slice(1)) || undefined;
      let commits;
      try { commits = await git.log({ fs, dir, depth: n, ref: pos[0] || "HEAD" }); } catch { io.stderr(`fatal: your current branch '${await branch()}' does not have any commits yet\n`); return 128; }
      const oneline = flags.has("--oneline");
      for (const c of commits) {
        const { message, author: au } = c.commit;
        if (oneline) io.stdout(`${short(c.oid)} ${message.split("\n")[0]}\n`);
        else io.stdout(`commit ${c.oid}\nAuthor: ${au.name} <${au.email}>\nDate:   ${new Date(au.timestamp * 1000).toString().replace(/ GMT.*/, "")}\n\n${message.trimEnd().split("\n").map((l) => "    " + l).join("\n")}\n\n`);
      }
      return 0;
    }
    case "diff": {
      const cached = flags.has("--staged") || flags.has("--cached");
      let headOid = null;
      try { headOid = await git.resolveRef({ fs, dir, ref: "HEAD" }); } catch {}
      const m = await matrix();
      const only = pos.map(rel);
      for (const [f, head, work, stage] of m) {
        if (only.length && !only.includes(f)) continue;
        const changed = cached ? (head === 0 ? stage >= 2 : stage !== 1) : head === 1 && work !== 1 && !(stage === 2 && work === 2 && !cached && false);
        if (!changed || (head === 0 && !cached)) continue;
        let before = "";
        if (headOid && head === 1) { try { before = new TextDecoder().decode((await git.readBlob({ fs, dir, oid: headOid, filepath: f })).blob); } catch {} }
        const after = work === 0 ? "" : fs.readText(dir + "/" + f) ?? "";
        io.stdout(unifiedDiff(f, before, after, head === 0, work === 0));
      }
      return 0;
    }
    case "show": {
      const commits = await git.log({ fs, dir, depth: 1, ref: pos[0] || "HEAD" }).catch(() => []);
      if (!commits.length) { io.stderr("fatal: no commits yet\n"); return 128; }
      const c = commits[0];
      io.stdout(`commit ${c.oid}\nAuthor: ${c.commit.author.name} <${c.commit.author.email}>\n\n    ${c.commit.message.trim()}\n`);
      return 0;
    }
    case "branch": {
      if (flags.has("-d") || flags.has("-D")) { for (const b of pos) { await git.deleteBranch({ fs, dir, ref: b }); io.stdout(`Deleted branch ${b}.\n`); } return 0; }
      if (pos.length) { await git.branch({ fs, dir, ref: pos[0] }); return 0; }
      const cur = await branch();
      for (const b of await git.listBranches({ fs, dir })) io.stdout(`${b === cur ? "* " : "  "}${b}\n`);
      return 0;
    }
    case "checkout":
    case "switch": {
      const create = flags.has("-b") || flags.has("-c") || flags.has("-B");
      const target = pos[0];
      if (!target) { io.stderr(`git ${sub}: name a branch\n`); return 1; }
      if (sub === "checkout" && !create && fs.exists(this.path(target)) && !(await git.listBranches({ fs, dir })).includes(target)) {
        await git.checkout({ fs, dir, filepaths: [rel(target)], force: true });
        io.stdout(`Updated 1 path from the index\n`);
        return 0;
      }
      if (create) await git.branch({ fs, dir, ref: target });
      await git.checkout({ fs, dir, ref: target });
      io.stdout(create ? `Switched to a new branch '${target}'\n` : `Switched to branch '${target}'\n`);
      return 0;
    }
    case "merge": {
      const r = await git.merge({ fs, dir, theirs: pos[0], author: await author() });
      if (r.alreadyMerged) io.stdout("Already up to date.\n");
      else {
        await git.checkout({ fs, dir, ref: await branch() });
        io.stdout(r.fastForward ? `Fast-forward\n` : `Merge made by the 'ort' strategy.\n`);
      }
      return 0;
    }
    case "tag": {
      if (!pos.length) { for (const t of await git.listTags({ fs, dir })) io.stdout(t + "\n"); return 0; }
      await git.tag({ fs, dir, ref: pos[0] });
      return 0;
    }
    case "reset":
    case "restore": {
      const staged = flags.has("--staged") || sub === "reset";
      if (flags.has("--hard")) { await git.checkout({ fs, dir, ref: await branch(), force: true }); io.stdout("HEAD is now at " + short(await git.resolveRef({ fs, dir, ref: "HEAD" })) + "\n"); return 0; }
      const paths = pos.length ? pos.map(rel) : (await matrix()).map((r) => r[0]);
      for (const f of paths) {
        if (staged) await git.resetIndex({ fs, dir, filepath: f });
        else await git.checkout({ fs, dir, filepaths: [f], force: true });
      }
      return 0;
    }
    case "rev-parse": {
      if (flags.has("--show-toplevel")) { io.stdout(dir + "\n"); return 0; }
      io.stdout((await git.resolveRef({ fs, dir, ref: pos[0] || "HEAD" })) + "\n");
      return 0;
    }
    default:
      io.stderr(`git: '${sub}' isn't supported by the simulated git. See 'git help'.\n`);
      return 1;
  }
}

// small line diff (LCS) for git diff
function unifiedDiff(file, a, b, isNew, isDeleted) {
  const A = a ? a.replace(/\n$/, "").split("\n") : [], B = b ? b.replace(/\n$/, "").split("\n") : [];
  const n = A.length, m = B.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const lines = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { lines.push(" " + A[i]); i++; j++; }
    else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) { lines.push("+" + B[j]); j++; }
    else { lines.push("-" + A[i]); i++; }
  }
  // keep 3 lines of context around changes
  const keep = new Set();
  lines.forEach((l, k) => { if (l[0] !== " ") for (let d = -3; d <= 3; d++) keep.add(k + d); });
  let body = "", gap = false;
  lines.forEach((l, k) => { if (keep.has(k)) { if (gap) body += "@@\n"; body += l + "\n"; gap = false; } else gap = true; });
  return `diff --git a/${file} b/${file}\n${isNew ? "new file mode 100644\n" : isDeleted ? "deleted file mode 100644\n" : ""}--- ${isNew ? "/dev/null" : "a/" + file}\n+++ ${isDeleted ? "/dev/null" : "b/" + file}\n${body}`;
}

// ------------------------------------------------------------------ commands
const readInput = async (sh, files, io, name) => {
  if (!files.length) return [{ name: "-", text: io.stdin }];
  const out = [];
  for (const f of files) {
    if (f === "-") { out.push({ name: "-", text: io.stdin }); continue; }
    const p = sh.path(f);
    if (sh.fs.isDir(p)) { io.stderr(`${name}: ${f}: Is a directory\n`); continue; }
    const t = sh.fs.readText(p);
    if (t === null) { io.stderr(`${name}: ${f}: No such file or directory\n`); continue; }
    out.push({ name: f, text: t });
  }
  return out;
};
const splitFlags = (args) => {
  const flags = new Set(), pos = [];
  let done = false;
  for (const a of args) {
    if (!done && a === "--") { done = true; continue; }
    if (!done && /^-[A-Za-z]+$/.test(a)) for (const ch of a.slice(1)) flags.add(ch);
    else if (!done && /^--\w/.test(a)) flags.add(a);
    else pos.push(a);
  }
  return { flags, pos };
};
const lines = (t) => (t.endsWith("\n") ? t.slice(0, -1) : t).split("\n");

const COMMANDS = {
  async help(_, io) {
    io.stdout(`Kodread's simulated terminal (runs in your browser, no real Linux).
  files:   ls cd pwd cat echo printf mkdir rmdir rm cp mv touch head tail wc grep sort uniq cut sed tr tee find tree basename dirname
  shell:   export unset env alias history clear which type true false sleep date whoami hostname uname seq test [ exit source
  git:     init config add rm mv status commit log diff show branch checkout switch merge tag reset restore (no network)
  go:      go version | mod init | mod tidy | build | run | test | fmt | vet | env
  run:     python3 node deno gcc g++ clang rustc javac java kotlinc ruby perl lua swift dart ghc scala julia sqlite3
  also:    pipes |, && ||, ;, > >> < 2> 2>&1, $VAR, $(cmd), *.go globs, ~
Not available: network (curl, git push/clone, go get, pip/npm install), sudo, docker, if/for/while loops.
Files live in this browser, one workspace per book. 'kodread-reset' wipes it.\n`);
    return 0;
  },
  async cd(args, io) {
    const target = this.path(args[0] === "-" ? this.prevCwd || this.cwd : args[0] || HOME);
    if (!this.fs.exists(target)) { io.stderr(`bash: cd: ${args[0]}: No such file or directory\n`); return 1; }
    if (!this.fs.isDir(target)) { io.stderr(`bash: cd: ${args[0]}: Not a directory\n`); return 1; }
    this.prevCwd = this.cwd;
    this.cwd = target;
    this.env.PWD = target;
    await this.fs.writeFile(`${HOME}/.kodread_cwd`, target);
    return 0;
  },
  async pwd(_, io) { io.stdout(this.cwd + "\n"); return 0; },
  async echo(args, io) {
    let nl = true, esc = false;
    while (args[0] && /^-[neE]+$/.test(args[0])) { if (args[0].includes("n")) nl = false; if (args[0].includes("e")) esc = true; args = args.slice(1); }
    let s = args.join(" ");
    if (esc) s = s.replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\\\/g, "\\");
    io.stdout(s + (nl ? "\n" : ""));
    return 0;
  },
  async printf(args, io) {
    const [fmt = "", ...rest] = args;
    let k = 0;
    const s = fmt.replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/%(-?\d*)([sdqf%])/g, (_, w, t) => {
      if (t === "%") return "%";
      const v = rest[k++] ?? "";
      const str = t === "d" ? String(parseInt(v, 10) || 0) : t === "f" ? (parseFloat(v) || 0).toFixed(6) : v;
      const width = parseInt(w, 10);
      return width ? (width < 0 ? str.padEnd(-width) : str.padStart(width)) : str;
    });
    io.stdout(s);
    return 0;
  },
  async cat(args, io) {
    const { flags, pos } = splitFlags(args);
    let n = 1, code = 0;
    for (const f of await readInput(this, pos, io, "cat")) {
      io.stdout(flags.has("n") ? lines(f.text).map((l) => String(n++).padStart(6) + "\t" + l).join("\n") + "\n" : f.text);
    }
    for (const p of pos) if (p !== "-" && !this.fs.isFile(this.path(p))) code = 1;
    return code;
  },
  async ls(args, io) {
    const { flags, pos } = splitFlags(args);
    const targets = pos.length ? pos : ["."];
    let code = 0;
    const fmt = async (dirAbs, names) => {
      if (flags.has("l")) {
        for (const nm of names) {
          const st = await this.fs.stat(resolvePath(dirAbs, nm)).catch(() => null);
          if (!st) continue;
          const perm = st.isDirectory() ? "drwxr-xr-x" : st.mode & 0o111 ? "-rwxr-xr-x" : "-rw-r--r--";
          const d = new Date(st.mtimeMs);
          io.stdout(`${perm} 1 ${this.env.USER} ${this.env.USER} ${String(st.size).padStart(6)} ${d.toLocaleString("en-US", { month: "short" })} ${String(d.getDate()).padStart(2)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} ${nm}${st.isDirectory() && flags.has("F") ? "/" : ""}\n`);
        }
      } else if (names.length) io.stdout(names.map((nm) => nm + (flags.has("F") && this.fs.isDir(resolvePath(dirAbs, nm)) ? "/" : "")).join(flags.has("1") ? "\n" : "  ") + "\n");
    };
    for (const t of targets) {
      const p = this.path(t);
      if (!this.fs.exists(p)) { io.stderr(`ls: cannot access '${t}': No such file or directory\n`); code = 2; continue; }
      if (!this.fs.isDir(p)) { await fmt(dirname(p), [basename(p)]); continue; }
      let names = await this.fs.readdir(p);
      names = names.filter((nm) => !nm.startsWith(".kodread_"));
      if (!flags.has("a") && !flags.has("A")) names = names.filter((nm) => !nm.startsWith("."));
      if (flags.has("a")) names = [".", "..", ...names];
      if (targets.length > 1) io.stdout(`${t}:\n`);
      await fmt(p, names);
      if (flags.has("R")) for (const nm of names) if (nm !== "." && nm !== ".." && this.fs.isDir(resolvePath(p, nm))) { io.stdout(`\n${t === "." ? "." : t}/${nm}:\n`); await COMMANDS.ls.call(this, [...[...flags].map((f) => "-" + f), resolvePath(p, nm)], { ...io, stdout: io.stdout }); }
    }
    return code;
  },
  async mkdir(args, io) {
    const { flags, pos } = splitFlags(args);
    for (const d of pos) {
      try { await this.fs.mkdir(this.path(d), { recursive: flags.has("p") }); }
      catch (e) { io.stderr(`mkdir: cannot create directory '${d}': ${e.code === "EEXIST" ? "File exists" : "No such file or directory"}\n`); return 1; }
    }
    return 0;
  },
  async rmdir(args, io) {
    for (const d of args) { try { await this.fs.rmdir(this.path(d)); } catch (e) { io.stderr(`rmdir: failed to remove '${d}': ${e.code === "ENOTEMPTY" ? "Directory not empty" : "No such file or directory"}\n`); return 1; } }
    return 0;
  },
  async rm(args, io) {
    const { flags, pos } = splitFlags(args);
    let code = 0;
    for (const f of pos) {
      const p = this.path(f);
      if (!this.fs.exists(p)) { if (!flags.has("f")) { io.stderr(`rm: cannot remove '${f}': No such file or directory\n`); code = 1; } continue; }
      if (this.fs.isDir(p)) { if (!flags.has("r") && !flags.has("R")) { io.stderr(`rm: cannot remove '${f}': Is a directory\n`); code = 1; continue; } await this.fs.rmrf(p); }
      else await this.fs.unlink(p);
    }
    return code;
  },
  async touch(args) {
    for (const f of args.filter((a) => !a.startsWith("-"))) { const p = this.path(f); await this.fs.writeFile(p, this.fs.readText(p) ?? ""); }
    return 0;
  },
  async cp(args, io) {
    const { flags, pos } = splitFlags(args);
    const dest = pos.pop();
    const destAbs = this.path(dest);
    for (const s of pos) {
      const src = this.path(s);
      if (!this.fs.exists(src)) { io.stderr(`cp: cannot stat '${s}': No such file or directory\n`); return 1; }
      const target = this.fs.isDir(destAbs) ? resolvePath(destAbs, basename(src)) : destAbs;
      if (this.fs.isDir(src)) {
        if (!flags.has("r") && !flags.has("R")) { io.stderr(`cp: -r not specified; omitting directory '${s}'\n`); return 1; }
        for (const f of this.fs.walk(src, { skip: [] })) { await this.fs.mkdir(dirname(resolvePath(target, f.path)), { recursive: true }); await this.fs.writeFile(resolvePath(target, f.path), await this.fs.readFile(f.abs)); }
        await this.fs.mkdir(target, { recursive: true });
      } else await this.fs.writeFile(target, await this.fs.readFile(src));
    }
    return 0;
  },
  async mv(args, io) {
    const { pos } = splitFlags(args);
    const dest = pos.pop();
    const destAbs = this.path(dest);
    for (const s of pos) {
      const src = this.path(s);
      if (!this.fs.exists(src)) { io.stderr(`mv: cannot stat '${s}': No such file or directory\n`); return 1; }
      const target = this.fs.isDir(destAbs) ? resolvePath(destAbs, basename(src)) : destAbs;
      if (this.fs.isDir(src)) {
        for (const f of this.fs.walk(src, { skip: [] })) { await this.fs.mkdir(dirname(resolvePath(target, f.path)), { recursive: true }); await this.fs.writeFile(resolvePath(target, f.path), await this.fs.readFile(f.abs)); }
        await this.fs.mkdir(target, { recursive: true });
        await this.fs.rmrf(src);
      } else { await this.fs.writeFile(target, await this.fs.readFile(src)); await this.fs.unlink(src); }
    }
    return 0;
  },
  async head(args, io) {
    const nArg = args.findIndex((a) => a === "-n");
    let n = 10;
    if (nArg >= 0) { n = parseInt(args[nArg + 1], 10); args = args.filter((_, i) => i !== nArg && i !== nArg + 1); }
    const nn = args.find((a) => /^-\d+$/.test(a)); if (nn) { n = Number(nn.slice(1)); args = args.filter((a) => a !== nn); }
    for (const f of await readInput(this, args, io, "head")) io.stdout(lines(f.text).slice(0, n).join("\n") + "\n");
    return 0;
  },
  async tail(args, io) {
    const nArg = args.findIndex((a) => a === "-n");
    let n = 10;
    if (nArg >= 0) { n = parseInt(args[nArg + 1], 10); args = args.filter((_, i) => i !== nArg && i !== nArg + 1); }
    const nn = args.find((a) => /^-\d+$/.test(a)); if (nn) { n = Number(nn.slice(1)); args = args.filter((a) => a !== nn); }
    for (const f of await readInput(this, args, io, "tail")) io.stdout(lines(f.text).slice(-n).join("\n") + "\n");
    return 0;
  },
  async wc(args, io) {
    const { flags, pos } = splitFlags(args);
    const show = flags.size ? flags : new Set(["l", "w", "c"]);
    let tl = 0, tw = 0, tc = 0;
    const files = await readInput(this, pos, io, "wc");
    for (const f of files) {
      const l = (f.text.match(/\n/g) || []).length, w = (f.text.match(/\S+/g) || []).length, c = ENC.encode(f.text).length;
      tl += l; tw += w; tc += c;
      io.stdout([show.has("l") && String(l).padStart(7), show.has("w") && String(w).padStart(7), show.has("c") && String(c).padStart(7)].filter(Boolean).join(" ") + (f.name !== "-" ? " " + f.name : "") + "\n");
    }
    if (files.length > 1) io.stdout([show.has("l") && String(tl).padStart(7), show.has("w") && String(tw).padStart(7), show.has("c") && String(tc).padStart(7)].filter(Boolean).join(" ") + " total\n");
    return 0;
  },
  async grep(args, io) {
    const { flags, pos } = splitFlags(args);
    const pat = pos.shift();
    if (pat === undefined) { io.stderr("usage: grep [-inrvcl] PATTERN [FILE...]\n"); return 2; }
    let re;
    try { re = new RegExp(flags.has("F") ? pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : pat.replace(/\\\|/g, "|").replace(/\\([(){}+?])/g, "$1"), flags.has("i") ? "i" : ""); }
    catch { io.stderr(`grep: invalid pattern '${pat}'\n`); return 2; }
    let files = pos;
    if (flags.has("r") || flags.has("R")) files = (pos.length ? pos : ["."]).flatMap((d) => (this.fs.isDir(this.path(d)) ? this.fs.walk(this.path(d)).map((f) => (d === "." ? f.path : `${d.replace(/\/$/, "")}/${f.path}`)) : [d]));
    const inputs = await readInput(this, files, io, "grep");
    const multi = inputs.length > 1 || flags.has("r");
    let found = false;
    for (const f of inputs) {
      let count = 0;
      lines(f.text).forEach((l, i) => {
        if (re.test(l) !== flags.has("v")) {
          found = true; count++;
          if (!flags.has("c") && !flags.has("l")) io.stdout(`${multi ? f.name + ":" : ""}${flags.has("n") ? i + 1 + ":" : ""}${l}\n`);
        }
      });
      if (flags.has("c")) io.stdout(`${multi ? f.name + ":" : ""}${count}\n`);
      if (flags.has("l") && count) io.stdout(f.name + "\n");
    }
    return found ? 0 : 1;
  },
  async sort(args, io) {
    const { flags, pos } = splitFlags(args);
    let all = (await readInput(this, pos, io, "sort")).flatMap((f) => lines(f.text));
    all = flags.has("n") ? all.sort((a, b) => parseFloat(a) - parseFloat(b)) : all.sort();
    if (flags.has("r")) all.reverse();
    if (flags.has("u")) all = [...new Set(all)];
    io.stdout(all.join("\n") + (all.length ? "\n" : ""));
    return 0;
  },
  async uniq(args, io) {
    const { flags, pos } = splitFlags(args);
    const all = (await readInput(this, pos, io, "uniq")).flatMap((f) => lines(f.text));
    const out = [];
    for (const l of all) { if (out.length && out[out.length - 1][0] === l) out[out.length - 1][1]++; else out.push([l, 1]); }
    io.stdout(out.map(([l, n]) => (flags.has("c") ? String(n).padStart(7) + " " : "") + l).join("\n") + (out.length ? "\n" : ""));
    return 0;
  },
  async cut(args, io) {
    const d = (args.find((a) => a.startsWith("-d")) || "-d\t").slice(2) || args[args.indexOf("-d") + 1] || "\t";
    const fArg = (args.find((a) => a.startsWith("-f")) || "-f1").slice(2) || args[args.indexOf("-f") + 1];
    const fields = fArg.split(",").flatMap((r) => { const [a, b] = r.split("-").map(Number); return b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a]; });
    const files = args.filter((a, i) => !a.startsWith("-") && args[i - 1] !== "-d" && args[i - 1] !== "-f");
    for (const f of await readInput(this, files, io, "cut")) io.stdout(lines(f.text).map((l) => fields.map((k) => l.split(d)[k - 1] ?? "").join(d)).join("\n") + "\n");
    return 0;
  },
  async sed(args, io) {
    const inPlace = args.includes("-i");
    const pos = args.filter((a) => a !== "-i" && a !== "-e");
    const expr = pos.shift() || "";
    const m = expr.match(/^s(.)(.*?)\1(.*?)\1([gi]*)$/);
    if (!m) { io.stderr("sed: the simulated sed only supports s/pattern/replacement/[g]\n"); return 1; }
    const re = new RegExp(m[2], m[4].includes("g") ? (m[4].includes("i") ? "gi" : "g") : m[4].includes("i") ? "i" : "");
    const repl = m[3].replace(/\\(\d)/g, "$$$1").replace(/&/g, "$$&");
    for (const f of await readInput(this, pos, io, "sed")) {
      const out = lines(f.text).map((l) => l.replace(re, repl)).join("\n") + "\n";
      if (inPlace && f.name !== "-") await this.fs.writeFile(this.path(f.name), out);
      else io.stdout(out);
    }
    return 0;
  },
  async tr(args, io) {
    const { flags, pos } = splitFlags(args);
    const exp = (s) => s.replace(/(\w)-(\w)/g, (_, a, b) => { let r = ""; for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) r += String.fromCharCode(c); return r; }).replace(/\\n/g, "\n");
    const a = exp(pos[0] || ""), b = exp(pos[1] || "");
    let out = "";
    for (const ch of io.stdin) {
      const i = a.indexOf(ch);
      if (flags.has("d")) { if (i < 0) out += ch; }
      else out += i >= 0 ? b[Math.min(i, b.length - 1)] ?? "" : ch;
    }
    io.stdout(out);
    return 0;
  },
  async tee(args, io) {
    const append = args.includes("-a");
    for (const f of args.filter((x) => !x.startsWith("-"))) { const p = this.path(f); await this.fs.writeFile(p, (append ? this.fs.readText(p) ?? "" : "") + io.stdin); }
    io.stdout(io.stdin);
    return 0;
  },
  async find(args, io) {
    const start = args[0] && !args[0].startsWith("-") ? args[0] : ".";
    const nameI = args.indexOf("-name"), typeI = args.indexOf("-type");
    const re = nameI >= 0 ? globToRe(args[nameI + 1]) : null;
    const type = typeI >= 0 ? args[typeI + 1] : null;
    const root = this.path(start);
    const prefix = root === "/" ? "/" : root + "/";
    const out = [start];
    for (const k of [...this.fs.nodes.keys()].sort()) {
      if (!k.startsWith(prefix) || k.includes("/.git/") || k.endsWith("/.git") || basename(k).startsWith(".kodread_")) continue;
      const isDir = this.fs.isDir(k);
      if (type === "f" && isDir) continue;
      if (type === "d" && !isDir) continue;
      if (re && !re.test(basename(k))) continue;
      out.push((start === "." ? "./" : start.replace(/\/$/, "") + "/") + k.slice(prefix.length));
    }
    if (re || type) out.shift();
    io.stdout(out.join("\n") + "\n");
    return 0;
  },
  async tree(args, io) {
    const root = this.path(args[0] || ".");
    const walk = async (d, pre) => {
      const names = (await this.fs.readdir(d)).filter((n) => !n.startsWith("."));
      for (let i = 0; i < names.length; i++) {
        const lastOne = i === names.length - 1;
        io.stdout(`${pre}${lastOne ? "└── " : "├── "}${names[i]}\n`);
        if (this.fs.isDir(resolvePath(d, names[i]))) await walk(resolvePath(d, names[i]), pre + (lastOne ? "    " : "│   "));
      }
    };
    io.stdout((args[0] || ".") + "\n");
    await walk(root, "");
    return 0;
  },
  async basename(args, io) { let b = basename(args[0] || ""); if (args[1] && b.endsWith(args[1])) b = b.slice(0, -args[1].length); io.stdout(b + "\n"); return 0; },
  async dirname(args, io) { io.stdout((args[0] || ".").replace(/\/[^/]*\/?$/, "") || "." + "\n"); return 0; },
  async export(args) { for (const a of args) { const [k, ...v] = a.split("="); if (v.length) this.env[k] = v.join("="); } return 0; },
  async unset(args) { for (const a of args) delete this.env[a]; return 0; },
  async env(_, io) { io.stdout(Object.entries(this.env).map(([k, v]) => `${k}=${v}`).join("\n") + "\n"); return 0; },
  async alias(args, io) {
    if (!args.length) { io.stdout(Object.entries(this.aliases).map(([k, v]) => `alias ${k}='${v}'`).join("\n") + "\n"); return 0; }
    for (const a of args) { const [k, ...v] = a.split("="); this.aliases[k] = v.join("=").replace(/^['"]|['"]$/g, ""); }
    return 0;
  },
  async history(_, io) { io.stdout(this.history.map((h, i) => `${String(i + 1).padStart(5)}  ${h}`).join("\n") + "\n"); return 0; },
  async clear(_, io) { io.info("\x0c"); return 0; },
  async which(args, io) {
    let code = 0;
    for (const a of args) { if (COMMANDS[a] || RUN_CMDS[a]) io.stdout(`/usr/bin/${a}\n`); else { code = 1; } }
    return code;
  },
  async type(args, io) { for (const a of args) io.stdout(COMMANDS[a] || RUN_CMDS[a] ? `${a} is /usr/bin/${a}\n` : `bash: type: ${a}: not found\n`); return 0; },
  async true() { return 0; },
  async false() { return 1; },
  async ":"() { return 0; },
  async sleep(args) { await new Promise((r) => setTimeout(r, Math.min(5, parseFloat(args[0]) || 0) * 1000)); return 0; },
  async date(_, io) { io.stdout(new Date().toString().replace(/ \(.*\)$/, "") + "\n"); return 0; },
  async whoami(_, io) { io.stdout(this.env.USER + "\n"); return 0; },
  async hostname(_, io) { io.stdout(this.env.HOSTNAME + "\n"); return 0; },
  async uname(args, io) { io.stdout(args.includes("-a") ? "Linux kodread 6.0.0-simulated #1 SMP x86_64 GNU/Linux\n" : "Linux\n"); return 0; },
  async seq(args, io) {
    const nums = args.map(Number);
    const [a, step, b] = nums.length === 1 ? [1, 1, nums[0]] : nums.length === 2 ? [nums[0], 1, nums[1]] : nums;
    const out = [];
    for (let x = a; step > 0 ? x <= b : x >= b; x += step) { out.push(x); if (out.length > 100000) break; }
    io.stdout(out.join("\n") + (out.length ? "\n" : ""));
    return 0;
  },
  async test(args) {
    if (args[args.length - 1] === "]") args = args.slice(0, -1);
    let neg = false;
    if (args[0] === "!") { neg = true; args = args.slice(1); }
    let r = false;
    const [a, b, c] = args;
    if (args.length === 2) r = a === "-f" ? this.fs.isFile(this.path(b)) : a === "-d" ? this.fs.isDir(this.path(b)) : a === "-e" ? this.fs.exists(this.path(b)) : a === "-z" ? !b : a === "-n" ? !!b : false;
    else if (args.length === 3) r = b === "=" || b === "==" ? a === c : b === "!=" ? a !== c : b === "-eq" ? +a === +c : b === "-ne" ? +a !== +c : b === "-lt" ? +a < +c : b === "-gt" ? +a > +c : b === "-le" ? +a <= +c : b === "-ge" ? +a >= +c : false;
    else if (args.length === 1) r = !!a;
    return r !== neg ? 0 : 1;
  },
  async "["(args) { return COMMANDS.test.call(this, args); },
  async exit(args) { this.exitRequested = true; return Number(args[0]) || 0; },
  async source(args, io) {
    const t = this.fs.readText(this.path(args[0] || ""));
    if (t === null) { io.stderr(`bash: ${args[0]}: No such file or directory\n`); return 1; }
    return this.run(t, (k, x) => (k === "stderr" ? io.stderr(x) : k === "info" ? io.info(x) : io.stdout(x)));
  },
  async "."(args, io) { return COMMANDS.source.call(this, args, io); },
  async bash(args, io) { if (args[0] === "-c") return this.run(args[1] || "", (k, x) => (k === "stderr" ? io.stderr(x) : io.stdout(x))); if (args[0]) return this.runFile(args[0].includes("/") ? args[0] : "./" + args[0], args.slice(1), io); io.stderr("bash: nested interactive shells aren't supported\n"); return 1; },
  async sh(args, io) { return COMMANDS.bash.call(this, args, io); },
  async chmod() { return 0; },
  async man(args, io) { io.stdout(`No manual pages in the simulated shell. Try '${args[0] || "help"} --help' or 'help'.\n`); return 0; },
  async "kodread-reset"(_, io) { await this.fs.reset(); await this.init(); this.cwd = HOME; io.stdout("Workspace wiped.\n"); return 0; },
  async git(args, io) { return gitCmd.call(this, args, io); },

  async go(args, io) {
    const [sub, ...a] = args;
    const flags = a.filter((x) => x.startsWith("-"));
    const pos = a.filter((x, i) => !x.startsWith("-") && a[i - 1] !== "-o");
    switch (sub) {
      case undefined: case "help": io.stdout("Go is a tool for managing Go source code.\nSimulated commands: version, env, mod init, mod tidy, build, run, test, fmt, vet\n"); return 0;
      case "version": io.stdout(`go version go1.x linux/amd64 (simulated: builds run on ${this.runners.goRelay?.url ? "the Go Playground" : "Compiler Explorer"})\n`); return 0;
      case "env": io.stdout(`GOPATH="${this.env.GOPATH}"\nGOOS="linux"\nGOARCH="amd64"\nGO111MODULE="on"\n`); return 0;
      case "mod": {
        if (a[0] === "init") {
          const name = a[1] || basename(this.cwd);
          if (this.fs.exists(this.path("go.mod"))) { io.stderr("go: go.mod already exists\n"); return 1; }
          await this.fs.writeFile(this.path("go.mod"), `module ${name}\n\ngo 1.22\n`);
          io.stderr(`go: creating new go.mod: module ${name}\n`);
          return 0;
        }
        if (a[0] === "tidy") { io.stderr("go: the simulated go has no network: only the standard library is available, so there's nothing to download.\n"); return 0; }
        io.stderr(`go mod ${a[0] || ""}: not supported by the simulated go\n`); return 1;
      }
      case "get": case "install": io.stderr(`go ${sub}: the simulated go has no network: only the standard library is available.\n`); return 1;
      case "fmt": {
        const files = this.goFiles(pos);
        for (const f of files) { const fixed = this.runners.goFixImports(f.text); if (fixed !== f.text) { await this.fs.writeFile(f.abs, fixed); io.stdout(f.path + "\n"); } }
        return 0;
      }
      case "vet": case "build": case "run": case "test": {
        if (sub === "run" && pos[0]?.endsWith(".go")) for (const f of pos.filter((p) => p.endsWith(".go"))) await this.ensureFile(f, "go", io);
        let files = this.goFiles(sub === "run" && pos[0]?.endsWith(".go") ? pos.filter((p) => p.endsWith(".go")) : pos);
        if (!files.length && this.onMissingFile) { await this.ensureFile("main.go", "go", io); files = this.goFiles([]); }
        if (!files.length) { io.stderr(`go: no Go files in ${this.cwd}\n`); return 1; }
        if (sub === "test") return goExec.call(this, files.map((f) => ({ path: f.path, text: f.text })), io, { test: true, verbose: flags.includes("-v") });
        if (sub === "vet") return goExec.call(this, files.map((f) => ({ path: f.path, text: f.text })), io, { checkOnly: true });
        if (sub === "run") return goExec.call(this, files.filter((f) => !f.path.endsWith("_test.go")).map((f) => ({ path: f.path, text: f.text })), io, { args: a.slice(a.findIndex((x) => x.endsWith(".go") || x === ".") + 1) });
        // build: compile only, then write a runnable "binary"
        const src = files.filter((f) => !f.path.endsWith("_test.go")).map((f) => ({ path: f.path, text: f.text }));
        const code = await goExec.call(this, src, io, { checkOnly: true });
        if (code !== 0) return code;
        const oi = a.indexOf("-o");
        const out = oi >= 0 ? a[oi + 1] : (this.goModule() || basename(this.cwd)).split("/").pop();
        if (src.some((f) => /^package\s+main\b/m.test(f.text))) await this.fs.writeFile(this.path(out), "#!kodread-binary\n" + JSON.stringify({ lang: "go", files: src }), { mode: 0o100755 });
        return 0;
      }
      default: io.stderr(`go ${sub}: unknown command (simulated go supports version, env, mod, build, run, test, fmt, vet)\n`); return 2;
    }
  },
};

// helpers that need `this`
Shell.prototype.goModule = function () {
  for (let d = this.cwd; ; d = dirname(d)) {
    const t = this.fs.readText(d + "/go.mod");
    if (t) return (t.match(/^module\s+(\S+)/m) || [])[1];
    if (d === "/") return null;
  }
};
// .go files for a go command: explicit files, ./..., or the current folder
Shell.prototype.goFiles = function (pos) {
  const explicit = pos.filter((p) => p.endsWith(".go"));
  if (explicit.length) return explicit.map((p) => ({ path: basename(p), abs: this.path(p), text: this.fs.readText(this.path(p)) })).filter((f) => f.text !== null);
  const recursive = pos.some((p) => p.endsWith("/..."));
  const base = this.path(pos.find((p) => p !== "./..." && p !== "." && !p.endsWith("/...")) || ".");
  return this.fs.walk(base).filter((f) => f.path.endsWith(".go") && (recursive || !f.path.includes("/"))).map((f) => ({ path: f.path, abs: f.abs, text: f.text }));
};

export { HOME, tokenize, parse };
