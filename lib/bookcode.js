// Forge Reader: find code blocks in a PDF page and turn book fragments into runnable programs.
// Pure functions (plus PDF.js page objects), shared by reader.js and the Node tests.

const MONO_FONT = /mono|courier|consol|menlo|monaco|code|inconsolata|fira ?code|source ?code|lucida ?console|jetbrains|hack|andale|terminal|typewriter|\btt\b|cmtt|lmmono|pragmata|iosevka/i;

// ---------------------------------------------------------------- detection
// Returns { blocks: [{ index, text, lines, rect:[x0,yTop,x1,yBottom] (PDF units), atTop, atBottom, lang, repl }], height, width }
export async function detectBlocks(page) {
  await page.getOperatorList(); // makes sure fonts are loaded into page.commonObjs
  const tc = await page.getTextContent();
  const [vx0, vy0, vx1, vy1] = page.view;
  const H = vy1 - vy0, W = vx1 - vx0;

  const mono = {};
  for (const fn of Object.keys(tc.styles)) {
    let isMono = tc.styles[fn].fontFamily === "monospace";
    try {
      const f = page.commonObjs.get(fn);
      if (f) isMono = isMono || !!f.isMonospace || MONO_FONT.test(f.name || "") || MONO_FONT.test(f.loadedName || "");
    } catch { /* font not resolved: keep the style hint */ }
    mono[fn] = isMono;
  }

  // group text items into lines
  const lines = [];
  for (const it of tc.items) {
    if (it.str === undefined) continue; // marked content
    if (!it.str && !(it.width > 0)) continue;
    const x = it.transform[4], y = it.transform[5];
    const h = Math.abs(it.transform[3]) || it.height || 10;
    let L = null;
    for (let i = lines.length - 1; i >= 0 && i >= lines.length - 6; i--) if (Math.abs(lines[i].y - y) < h * 0.45) { L = lines[i]; break; }
    if (!L) L = lines.find((l) => Math.abs(l.y - y) < h * 0.45);
    if (!L) { L = { y, h, items: [] }; lines.push(L); }
    L.h = Math.max(L.h, h);
    L.items.push({ x, w: it.width, s: it.str, mono: !!mono[it.fontName] });
  }
  lines.sort((a, b) => b.y - a.y);
  const headerY = vy0 + H * 0.935, footerY = vy0 + H * 0.075;
  for (const L of lines) {
    L.items.sort((a, b) => a.x - b.x);
    const vis = L.items.filter((i) => i.s.trim());
    L.code = vis.length > 0 && vis.every((i) => i.mono);
    L.x0 = vis.length ? Math.min(...vis.map((i) => i.x)) : 0;
    L.x1 = vis.length ? Math.max(...vis.map((i) => i.x + i.w)) : 0;
    L.margin = L.y > headerY || L.y < footerY;
    L.blank = vis.length === 0;
  }
  const body = lines.filter((l) => !l.margin && !l.blank);

  // consecutive code lines -> blocks
  const raw = [];
  let cur = null;
  for (const L of body) {
    if (L.code && cur && cur.lastY - L.y < L.h * 3.4) { cur.lines.push(L); cur.lastY = L.y; }
    else if (L.code) { cur = { lines: [L], lastY: L.y }; raw.push(cur); }
    else cur = null;
  }

  const blocks = raw.map((b, index) => {
    const monoItems = b.lines.flatMap((l) => l.items.filter((i) => i.mono && i.s.length));
    const widths = monoItems.map((i) => i.w / i.s.length).filter((w) => w > 0).sort((a, b) => a - b);
    const cw = widths[Math.floor(widths.length / 2)] || 5;
    const minX = Math.min(...b.lines.map((l) => l.x0));
    const text = b.lines
      .map((l) => {
        let s = "";
        for (const i of l.items) {
          const col = Math.round((i.x - minX) / cw);
          if (col > s.length) s += " ".repeat(col - s.length);
          else if (col < s.length && s.length && !s.endsWith(" ") && i.s && !i.s.startsWith(" ") && col < s.length - 1) { /* overlapping glyph runs: keep order */ }
          s += i.s;
        }
        return s.replace(/\s+$/, "");
      })
      .join("\n");
    const first = b.lines[0], last = b.lines[b.lines.length - 1];
    const atTop = body[0] === first;
    const atBottom = body[body.length - 1] === last;
    return {
      index,
      text,
      lineCount: b.lines.length,
      rect: [minX, first.y + first.h * 0.95, Math.max(...b.lines.map((l) => l.x1)), last.y - last.h * 0.3],
      atTop,
      atBottom,
      ...guessLang(text),
    };
  });
  // A one-line "block" that's really inline code on its own line (e.g. a lone identifier) is still useful; keep it.
  return { blocks, width: W, height: H };
}

// ---------------------------------------------------------------- language guess
const SIGNALS = {
  go: [/^\s*package\s+\w+\s*$/m, /\bfunc\s*(\(\s*\w+\s+\*?\w+\s*\)\s*)?\w*\s*\(/, /:=/, /\bfmt\.\w+/, /\bchan\b/, /\bgo\s+func\b/, /\bdefer\s/, /\[\]\w+\{/, /\bstruct\s*\{/, /\binterface\s*\{/, /\berr\s*!=\s*nil\b/, /\bmake\(\s*(\[\]|map|chan)/, /^\s*import\s+\(/m, /\bvar\s+\w+\s+(\[\]|\*|map\[)?\w+/, /\bnil\b/],
  python: [/^\s*def\s+\w+\s*\(.*\)\s*(->\s*[\w\[\], ]+)?:\s*$/m, /^\s*class\s+\w+.*:\s*$/m, /\bprint\(/, /^\s*(import|from)\s+\w+(\s+import\b|\s*$)/m, /\bself\./, /^\s*(if|elif|for|while|with|try|except)\b.*:\s*$/m, /\bNone\b/, /\bTrue\b|\bFalse\b/, /f"[^"]*\{/],
  javascript: [/\bconsole\.log\(/, /\b(const|let)\s+\w+\s*=/, /=>/, /\bfunction\s+\w*\s*\(/, /\bdocument\.|window\./, /\brequire\(|\bexport\s+(default|const|function)/, /===|!==/, /\bundefined\b/],
  typescript: [/:\s*(string|number|boolean|void|any|unknown)\b/, /\binterface\s+\w+\s*\{/, /\btype\s+\w+\s*=/, /<\w+>\(/, /\bas\s+(const|\w+)\b/],
  c: [/^\s*#\s*include\s*[<"]/m, /\bint\s+main\s*\(/, /\bprintf\s*\(/, /\bmalloc\s*\(|\bfree\s*\(/, /\b(char|int|void|size_t)\s*\*\s*\w+/, /->\w+/, /\bstruct\s+\w+\s*\{/, /\bsizeof\s*\(/],
  sql: [/^\s*(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+TABLE|ALTER\s+TABLE|DROP\s+TABLE|WITH)\b/im, /\bFROM\s+\w+/i, /\bWHERE\b/i, /\bJOIN\b/i, /\bGROUP\s+BY\b|\bORDER\s+BY\b/i],
};
export const RUNNABLE = new Set(["go", "python", "javascript", "typescript", "c", "sql"]);

export function guessLang(text, bookLang) {
  const s = text.trim();
  if (!s) return { lang: "text" };
  if (/^>>>\s?/m.test(s)) return { lang: "python", repl: true };
  const lines = s.split("\n");
  // shell: prompt-prefixed lines, or obvious commands
  if (lines.filter((l) => /^\s*[$%#]\s+\S/.test(l)).length >= Math.max(1, Math.ceil(lines.length / 3)) && !/[{};]\s*$/.test(lines[0])) return { lang: "shell" };
  if (lines.length <= 4 && lines.every((l) => /^\s*(go|npm|npx|pip3?|python3?|node|git|cd|ls|mkdir|curl|docker|brew|apt(-get)?|sudo|export|make|gcc|cc|clang|tsc|deno|bun|cargo)\b(?!\s*[(:=.])/.test(l))) return { lang: "shell" };
  const score = {};
  for (const [lang, res] of Object.entries(SIGNALS)) score[lang] = res.reduce((n, re) => n + (re.test(s) ? 1 : 0), 0);
  if (score.typescript > 0 && score.javascript > 0) score.typescript += score.javascript;
  let best = "text", bestScore = 0;
  for (const [lang, n] of Object.entries(score)) {
    const bonus = lang === bookLang ? 0.5 : 0;
    if (n + bonus > bestScore) { best = lang; bestScore = n + bonus; }
  }
  // weak evidence: prefer the book's language if that also matched at all
  if (bestScore < 1.5 && bookLang && score[bookLang] > 0) best = bookLang;
  if (bestScore < 1) return { lang: "text" };
  return { lang: best };
}

// ---------------------------------------------------------------- Python REPL transcripts
export function replToCode(text) {
  const out = [];
  for (const l of text.split("\n")) {
    const m = l.match(/^(>>>|\.\.\.)( ?)(.*)$/);
    if (m) out.push(m[3]);
  }
  return out.join("\n").replace(/\n+$/, "") + "\n";
}

// ---------------------------------------------------------------- Go
const GO_KW = new Set("break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil iota append cap close complex copy delete imag len make new panic print println real recover string int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 uintptr float32 float64 complex64 complex128 bool byte rune error any comparable main".split(" "));

const GO_STD = new Set("fmt strings strconv errors os io bufio math sort slices maps time sync context bytes unicode utf8 utf16 json xml csv http log slog reflect rand atomic runtime filepath path regexp testing flag exec signal net url template embed iter cmp unsafe big bits cmplx heap list ring sha256 md5 base64 hex gzip zip tar ioutil fs httptest errgroup".split(" "));

// After a compile that fails only with "declared and not used: x", print those variables at the
// end of main() so the snippet runs and shows its values.
export function printUnusedGo(code, names) {
  const lines = code.split("\n");
  const mainStart = lines.findIndex((l) => /^func\s+main\s*\(\s*\)/.test(l));
  if (mainStart < 0) return null;
  let end = -1;
  for (let i = mainStart + 1; i < lines.length; i++) if (/^}\s*$/.test(lines[i])) { end = i; break; }
  if (end < 0) return null;
  const add = names.map((n) => `\tfmt.Println("${n}:", ${n}) // added by Forge: unused variables don't compile in Go`);
  lines.splice(end, 0, ...add);
  return lines.join("\n");
}

// Split Go source into top-level chunks: each is a decl (func/type/var/const/import) or a statement.
export function goChunks(src) {
  const lines = src.replace(/\r/g, "").split("\n");
  const chunks = [];
  let depth = 0, cur = null;
  for (const line of lines) {
    const stripped = line.replace(/\/\/.*$/, "").replace(/"(?:\\.|[^"\\])*"|`[^`]*`|'(?:\\.|[^'\\])*'/g, '""');
    if (depth === 0) {
      const t = line.trim();
      if (!t) { if (cur) cur.lines.push(line); continue; }
      const startsDecl = /^(func|type|var|const|import|package)\b/.test(t);
      const comment = /^(\/\/|\/\*)/.test(t);
      const continuation = /^[)}\].,]/.test(t) && cur;
      if (!continuation) {
        if (comment && cur && cur.kind === "comment") cur.lines.push(line);
        else { cur = { kind: comment ? "comment" : startsDecl ? t.split(/\s|\(/)[0] : "stmt", lines: [line] }; chunks.push(cur); }
      } else cur.lines.push(line);
    } else cur.lines.push(line);
    for (const ch of stripped) { if ("{([".includes(ch)) depth++; else if ("})]".includes(ch)) depth = Math.max(0, depth - 1); }
  }
  // attach leading comments to the chunk that follows them
  const merged = [];
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    if (c.kind === "comment" && chunks[i + 1]) { chunks[i + 1].lines = [...c.lines, ...chunks[i + 1].lines]; continue; }
    merged.push({ kind: c.kind, text: c.lines.join("\n").replace(/\s+$/, "") });
  }
  return merged;
}

// names declared at top level: funcs (not methods), types, vars, consts
export function goDeclNames(src) {
  const names = new Set();
  for (const c of goChunks(src)) {
    const t = c.text.replace(/^(\s*\/\/[^\n]*\n)*/, "").trim();
    let m;
    if (c.kind === "func" && (m = t.match(/^func\s+([A-Za-z_]\w*)/))) names.add(m[1]);
    else if (c.kind === "func" && (m = t.match(/^func\s*\(\s*\w*\s*\*?\s*([A-Za-z_]\w*)[^)]*\)\s*([A-Za-z_]\w*)/))) names.add(m[1] + "." + m[2]);
    else if (c.kind === "type") for (const mm of t.matchAll(/^\s*(?:type\s+)?([A-Za-z_]\w*)\s+(?:struct|interface|func|map|chan|\[|\*|[A-Za-z_])/gm)) { if (!GO_KW.has(mm[1]) || mm[1] === "type") names.add(mm[1]); }
    else if (c.kind === "var" || c.kind === "const") for (const mm of t.matchAll(/^\s*(?:var|const)?\s*\(?\s*([A-Za-z_]\w*)/gm)) if (!GO_KW.has(mm[1])) names.add(mm[1]);
  }
  names.delete("type"); names.delete("var"); names.delete("const");
  return names;
}
export function goIdents(src) {
  const clean = src.replace(/\/\/[^\n]*/g, "").replace(/"(?:\\.|[^"\\])*"|`[^`]*`/g, '""');
  const ids = new Set();
  for (const m of clean.matchAll(/(?<![.\w])([A-Za-z_]\w*)/g)) if (!GO_KW.has(m[1])) ids.add(m[1]);
  return ids;
}

// Build a runnable Go program from a fragment.
// context: { before: [{text, where}], after: [{text, where}] } — nearby Go blocks from the book.
export function prepareGo(fragment, context = { before: [], after: [] }) {
  const notes = [];
  let src = fragment.replace(/\r/g, "").replace(/\t/g, "    ");
  if (/^\s*package\s+\w+/m.test(src)) {
    if (!/^\s*package\s+main\b/m.test(src)) { src = src.replace(/^\s*package\s+\w+/m, "package main"); notes.push("changed the package to <b>main</b> so it can run"); }
    if (!/\bfunc\s+main\s*\(\s*\)/.test(src)) { src += "\n\nfunc main() {}\n"; notes.push("added an empty <b>main()</b>: this file only declares things"); }
    return { code: src.trim() + "\n", notes };
  }
  const chunks = goChunks(src);
  const decls = chunks.filter((c) => c.kind !== "stmt" && c.kind !== "package");
  const stmts = chunks.filter((c) => c.kind === "stmt");
  const own = goDeclNames(src);
  const hasMain = own.has("main");

  // pull in declarations from earlier blocks that this fragment uses
  const used = goIdents(src);
  const included = [];
  const have = new Set(own);
  const want = (ids) => [...ids].filter((id) => !have.has(id));
  let need = want(used);
  for (let pass = 0; pass < 3 && need.length; pass++) {
    for (const b of context.before) {
      const names = goDeclNames(b.text);
      for (const c of goChunks(b.text)) {
        if (c.kind === "stmt" || c.kind === "package" || c.kind === "import") continue;
        const cn = goDeclNames(c.text);
        const hit = [...cn].some((n) => need.includes(n) || need.includes(n.split(".")[0]));
        if (hit && ![...cn].some((n) => have.has(n)) && !cn.has("main")) {
          included.push({ text: c.text, where: b.where, names: [...cn] });
          for (const n of cn) have.add(n);
        }
      }
      void names;
    }
    need = want(new Set(included.flatMap((i) => [...goIdents(i.text)]).concat(need)));
    need = need.filter((n) => !have.has(n));
  }

  // statement fragments often continue the previous one (x := ... on one page, x[0] = 1 on the next):
  // borrow earlier top-level statements that define variables this fragment uses but never defines
  const borrowedStmts = [];
  if (stmts.length && !hasMain) {
    const localDefs = (t) => {
      const s = new Set();
      for (const m of t.matchAll(/(?:^|[;{\s])((?:[A-Za-z_]\w*\s*,\s*)*[A-Za-z_]\w*)\s*:=/gm)) for (const n of m[1].split(",")) s.add(n.trim());
      for (const m of t.matchAll(/\bvar\s+([A-Za-z_]\w*)/g)) s.add(m[1]);
      for (const m of t.matchAll(/\bfor\s+([A-Za-z_]\w*)(?:\s*,\s*([A-Za-z_]\w*))?\s*:=/g)) { s.add(m[1]); if (m[2]) s.add(m[2]); }
      return s;
    };
    const defined = new Set([...have, ...localDefs(src), ...GO_STD]);
    let missing = [...used].filter((n) => !defined.has(n) && /^[a-z_]/.test(n));
    for (const b of context.before) {
      if (!missing.length) break;
      const bs = goChunks(b.text).filter((c) => c.kind === "stmt" || c.kind === "var" || c.kind === "const");
      const hit = bs.filter((c) => [...localDefs(c.text)].some((n) => missing.includes(n)));
      if (!hit.length || goDeclNames(b.text).has("main")) continue;
      // take the whole statement run up to the last chunk that defines something we need
      const lastIdx = Math.max(...hit.map((c) => bs.indexOf(c)));
      const take = bs.slice(0, lastIdx + 1);
      borrowedStmts.unshift({ text: take.map((c) => c.text).join("\n"), where: b.where });
      for (const c of take) for (const n of localDefs(c.text)) defined.add(n);
      missing = missing.filter((n) => !defined.has(n));
    }
    if (borrowedStmts.length) {
      stmts.unshift(...borrowedStmts.map((s) => ({ kind: "stmt", text: `// from ${s.where}\n${s.text}\n// this block` })));
      notes.push("started with code from " + borrowedStmts.map((s) => `<b>${s.where}</b>`).join(", ") + " that defines variables this block uses");
    }
  }

  // a declaration-only fragment (e.g. a function) can borrow the book's next main() that calls it
  let borrowedMain = null;
  if (!hasMain && !stmts.length) {
    for (const b of context.after) {
      if (/\bfunc\s+main\s*\(\s*\)/.test(b.text)) {
        const ids = goIdents(b.text);
        if ([...own].some((n) => ids.has(n))) { borrowedMain = b; break; }
      }
    }
  }

  let out = "package main\n\n";
  for (const inc of included) out += inc.text + "\n\n";
  for (const d of decls) out += d.text + "\n\n";
  if (borrowedMain) {
    // take main() plus the other declarations from that listing that we don't already have
    const take = goChunks(borrowedMain.text).filter((c) => {
      if (c.kind === "stmt" || c.kind === "package" || c.kind === "import") return false;
      const names = [...goDeclNames(c.text)];
      return names.includes("main") || (names.length && !names.some((n) => have.has(n)));
    });
    out += take.map((c) => c.text).join("\n\n") + "\n";
    notes.push(`added the book's <b>main()</b> from ${borrowedMain.where} that calls it`);
  } else if (stmts.length) {
    const body = stmts.map((c) => c.text).join("\n").split("\n").map((l) => (l.trim() ? "    " + l : "")).join("\n");
    out += `func main() {\n${body}\n}\n`;
    notes.push("wrapped the statements in <b>main()</b>");
  } else if (!hasMain) {
    out += "func main() {}\n";
    notes.push("added an empty <b>main()</b>: call your code from it to see output");
  }
  if (included.length) {
    const byWhere = {};
    for (const i of included) (byWhere[i.where] ||= []).push(...i.names);
    notes.push("included " + Object.entries(byWhere).map(([w, n]) => `<b>${[...new Set(n)].join(", ")}</b> (${w})`).join(", ") + " from earlier in the book");
  }
  notes.push("added <b>package main</b>");
  return { code: out.replace(/\n{3,}/g, "\n\n").trim() + "\n", notes };
}

// ---------------------------------------------------------------- C
export function prepareC(fragment) {
  const notes = [];
  let src = fragment.replace(/\r/g, "");
  const headers = ["stdio.h", "stdlib.h", "string.h", "stdbool.h", "stdint.h"];
  const missing = headers.filter((h) => !new RegExp(`#\\s*include\\s*<${h.replace(".", "\\.")}>`).test(src));
  if (!/\bmain\s*\(/.test(src)) {
    // decide: declarations (functions/structs) vs. statements
    const looksLikeDecls = /^\s*((static|inline|extern|const|unsigned|signed|struct|enum|union|typedef|void|int|char|long|short|float|double|size_t|bool|[A-Za-z_]\w*_t)\b[^;=]*\([^;]*\)\s*\{|typedef\b|struct\s+\w+\s*\{|#\s*(define|include))/m.test(src);
    if (looksLikeDecls) { src += "\n\nint main(void) {\n  return 0;\n}\n"; notes.push("added an empty <b>main()</b>: call your code from it to see output"); }
    else { src = "int main(void) {\n" + src.split("\n").map((l) => (l.trim() ? "  " + l : "")).join("\n") + "\n  return 0;\n}\n"; notes.push("wrapped the statements in <b>main()</b>"); }
  }
  if (missing.length) { src = missing.map((h) => `#include <${h}>`).join("\n") + "\n\n" + src; notes.push("added common <b>#include</b>s"); }
  return { code: src.trim() + "\n", notes };
}
