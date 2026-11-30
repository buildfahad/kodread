// Kodread shared editor: syntax highlighting + editing keys for a plain <textarea>.
// Used by the lesson overlay (content.js) and the book reader (reader.js).
(() => {
  const INDENT = { go: "\t", python: "    ", javascript: "  ", typescript: "  ", sql: "  ", c: "  " };

  const WORDS = {
    go: {
      ctrl: "package import return if else for range switch case default break continue go defer select goto fallthrough",
      decl: "func type struct interface map chan var const",
      type: "string int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 uintptr float32 float64 complex64 complex128 bool byte rune error any",
      cnst: "true false nil iota",
    },
    python: {
      ctrl: "import from return if elif else for while in not and or is try except finally raise with as pass break continue yield lambda assert del global nonlocal async await match case",
      decl: "def class",
      type: "int str float bool list dict set tuple object Exception ValueError TypeError KeyError IndexError",
      cnst: "None True False self",
    },
    javascript: {
      ctrl: "import export from return if else for while do in of switch case default break continue try catch finally throw new delete typeof instanceof await async yield",
      decl: "function class const let var",
      type: "Object Array String Number Boolean Map Set Promise Error JSON Math console",
      cnst: "true false null undefined this NaN Infinity",
    },
  };
  WORDS.typescript = {
    ctrl: WORDS.javascript.ctrl + " as satisfies keyof readonly declare namespace is infer",
    decl: WORDS.javascript.decl + " type interface enum implements abstract public private protected extends",
    type: WORDS.javascript.type + " string number boolean unknown never any void object bigint symbol Record Partial Readonly Pick Omit",
    cnst: WORDS.javascript.cnst,
  };
  WORDS.c = {
    ctrl: "return if else for while do switch case default break continue goto sizeof include define pragma ifndef ifdef endif undef",
    decl: "struct typedef enum union static const extern volatile inline register",
    type: "int char void long short unsigned signed float double size_t bool int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE",
    cnst: "NULL true false",
  };
  WORDS.sql = {
    ctrl: "SELECT FROM WHERE AND OR NOT IN IS LIKE BETWEEN ORDER BY GROUP HAVING LIMIT OFFSET JOIN LEFT RIGHT INNER OUTER FULL ON AS DISTINCT UNION ALL CASE WHEN THEN ELSE END EXISTS ASC DESC",
    decl: "CREATE TABLE INSERT INTO VALUES UPDATE SET DELETE DROP ALTER ADD COLUMN PRIMARY KEY FOREIGN REFERENCES UNIQUE DEFAULT INDEX VIEW IF CONSTRAINT RENAME TO CHECK AUTOINCREMENT",
    type: "INTEGER TEXT REAL BLOB BOOLEAN NUMERIC VARCHAR CHAR DATE DATETIME TIMESTAMP INT FLOAT",
    cnst: "NULL TRUE FALSE COUNT SUM AVG MIN MAX ROUND IFNULL COALESCE LENGTH LOWER UPPER",
  };
  WORDS.text = { ctrl: "", decl: "", type: "", cnst: "" };
  WORDS.shell = {
    ctrl: "if then else elif fi for in do done while until case esac function return exit && ||",
    decl: "export local alias unset source",
    type: "cd ls cat echo printf mkdir rm cp mv touch grep sed awk sort uniq head tail wc find git go python python3 node npm gcc make curl sudo chmod",
    cnst: "true false",
  };
  for (const l in WORDS) for (const k in WORDS[l]) WORDS[l][k] = new Set(WORDS[l][k].split(" ").filter(Boolean));
  const RE = {
    python: /(#[^\n]*)|("""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|[rRbBfFuU]{0,2}"(?:\\.|[^"\\\n])*"?|[rRbBfFuU]{0,2}'(?:\\.|[^'\\\n])*'?)|(\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?)|([A-Za-z_]\w*)|([(){}[\]])|(\s+)|([^\s])/gy,
    sql: /(--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:''|[^'])*'?|"(?:[^"])*"?)|(\d+\.?\d*)|([A-Za-z_]\w*)|([()])|(\s+)|([^\s])/gy,
    other: /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`[^`]*`?)|(\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?)|([A-Za-z_$][\w$]*)|([(){}[\]])|(\s+)|([^\s])/gy,
  };
  const BRACKETS = ["#ffd700", "#da70d6", "#179fff"];
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

  function highlight(src, lang) {
    if (lang === "text") return esc(src) + "\n";
    const w = WORDS[lang] || WORDS.javascript;
    const re = lang === "python" || lang === "shell" ? RE.python : lang === "sql" ? RE.sql : RE.other;
    const declared = new Set();
    for (const m of src.matchAll(lang === "go" ? /\btype\s+(\w+)/g : /\bclass\s+(\w+)/g)) declared.add(m[1]);
    re.lastIndex = 0;
    let html = "", m, depth = 0, prevSig = "";
    while ((m = re.exec(src))) {
      const [t, com, str, num, id, br, ws_] = m;
      if (com) html += `<span class="c">${esc(t)}</span>`;
      else if (str) html += `<span class="s">${esc(t)}</span>`;
      else if (num) html += `<span class="n">${esc(t)}</span>`;
      else if (id) {
        let cls = "v";
        const kw = lang === "sql" ? id.toUpperCase() : id;
        if (lang === "sql" && (w.ctrl.has(kw) || w.decl.has(kw))) cls = w.ctrl.has(kw) ? "k2" : "k";
        else if (lang === "sql" && (w.type.has(kw) || w.cnst.has(kw))) cls = w.type.has(kw) ? "t" : "f";
        else if (lang === "sql") cls = "v";
        else if (w.ctrl.has(id)) cls = "k2";
        else if (w.decl.has(id)) cls = "k";
        else if (w.cnst.has(id)) cls = "k";
        else if (w.type.has(id) || declared.has(id)) cls = "t";
        else {
          const rest = src.slice(re.lastIndex).match(/^\s*(.)/);
          if ((rest && rest[1] === "(") || prevSig === ".") cls = "f";
        }
        html += `<span class="${cls}">${t}</span>`;
      } else if (br) {
        if (")]}".includes(t)) depth = Math.max(0, depth - 1);
        html += `<span style="color:${BRACKETS[depth % 3]}">${t}</span>`;
        if ("([{".includes(t)) depth++;
      } else if (ws_) html += t;
      else html += `<span class="p">${esc(t)}</span>`;
      if (!ws_) prevSig = t;
    }
    return html + "\n";
  }

  // Editing keys: run/save shortcuts, comment toggle, (de)indent, auto-indent, bracket pairs.
  function bindKeys(ta, { getLang, onRun, onSave, stopPropagation = true }) {
    const insert = (text) => {
      if (!document.execCommand("insertText", false, text)) {
        ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, "end");
        ta.dispatchEvent(new Event("input"));
      }
    };
    const pairs = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'", "`": "`" };
    ta.addEventListener("keydown", (e) => {
      if (stopPropagation) e.stopPropagation(); // keep keys away from the page's own shortcuts
      const lang = getLang();
      const unit = INDENT[lang] || "    ";
      const { selectionStart: a, selectionEnd: b, value: v } = ta;
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); onRun?.(e.shiftKey); return; }
      if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); onSave?.(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key === "/") {
        e.preventDefault();
        const cm = lang === "python" ? "# " : lang === "sql" ? "-- " : "// ";
        const ls = v.lastIndexOf("\n", a - 1) + 1;
        let le = v.indexOf("\n", b > a && v[b - 1] === "\n" ? b - 1 : b);
        if (le === -1) le = v.length;
        const lines = v.slice(ls, le).split("\n");
        const allC = lines.every((l) => !l.trim() || l.trimStart().startsWith(cm.trim()));
        const res = lines.map((l) => (!l.trim() ? l : allC ? l.replace(cm, "").replace(cm.trim(), "") : l.replace(/^(\s*)/, `$1${cm}`))).join("\n");
        ta.setSelectionRange(ls, le); insert(res); ta.setSelectionRange(ls, ls + res.length);
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        const ls = v.lastIndexOf("\n", a - 1) + 1;
        if (e.shiftKey || v.slice(a, b).includes("\n")) {
          let le = v.indexOf("\n", b > a && v[b - 1] === "\n" ? b - 1 : b);
          if (le === -1) le = v.length;
          const lines = v.slice(ls, le).split("\n").map((l) =>
            e.shiftKey ? (l.startsWith(unit) ? l.slice(unit.length) : l.replace(/^[ \t]/, "")) : unit + l);
          const res = lines.join("\n");
          ta.setSelectionRange(ls, le); insert(res); ta.setSelectionRange(ls, ls + res.length);
        } else insert(unit);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        const ls = v.lastIndexOf("\n", a - 1) + 1;
        const indent = v.slice(ls, a).match(/^[ \t]*/)[0];
        const prev = v.slice(ls, a).trimEnd().slice(-1);
        const opens = ("{([".includes(prev) && prev !== "") || (lang === "python" && prev === ":");
        if (opens && "})]".includes(v[b] || "x")) {
          insert("\n" + indent + unit + "\n" + indent);
          const pos = a + 1 + indent.length + unit.length;
          ta.setSelectionRange(pos, pos);
        } else insert("\n" + indent + (opens ? unit : ""));
        return;
      }
      if ("([{\"'`".includes(e.key) && !e.ctrlKey && !e.metaKey && a === b) {
        const nextCh = v[a] || "";
        if (`"'\``.includes(e.key) && nextCh === e.key) { e.preventDefault(); ta.setSelectionRange(a + 1, a + 1); return; }
        if (!nextCh || /[\s)\]},;:]/.test(nextCh)) {
          if (`"'\``.includes(e.key) && /\w/.test(v[a - 1] || "")) return;
          e.preventDefault(); insert(e.key + pairs[e.key]); ta.setSelectionRange(a + 1, a + 1); return;
        }
      }
      if (")]}".includes(e.key) && a === b && v[a] === e.key) { e.preventDefault(); ta.setSelectionRange(a + 1, a + 1); return; }
      if (e.key === "Backspace" && a === b && a > 0) {
        if (pairs[v[a - 1]] && v[a] === pairs[v[a - 1]]) { e.preventDefault(); ta.setSelectionRange(a - 1, a + 1); insert(""); return; }
        const ls = v.lastIndexOf("\n", a - 1) + 1;
        const before = v.slice(ls, a);
        if (unit !== "\t" && before.length && /^ +$/.test(before) && before.length % unit.length === 0) {
          e.preventDefault(); ta.setSelectionRange(a - unit.length, a); insert("");
        }
      }
    });
    if (stopPropagation) for (const t of ["keyup", "keypress"]) ta.addEventListener(t, (e) => e.stopPropagation());
  }

  globalThis.KodreadEditor = { INDENT, WORDS, highlight, bindKeys };
})();
