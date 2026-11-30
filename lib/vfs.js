// In-memory filesystem for the simulated terminal, saved to IndexedDB per workspace.
// Exposes a Node-like `promises` API (the subset isomorphic-git needs) plus helpers.

const enc = new TextEncoder(), dec = new TextDecoder();

function fsError(code, path, syscall = "") {
  const msgs = { ENOENT: "no such file or directory", EEXIST: "file already exists", ENOTDIR: "not a directory", EISDIR: "is a directory", ENOTEMPTY: "directory not empty" };
  const e = new Error(`${code}: ${msgs[code] || code}, ${syscall} '${path}'`);
  e.code = code;
  e.path = path;
  return e;
}

export function normalize(path) {
  const parts = [];
  for (const p of path.split("/")) {
    if (!p || p === ".") continue;
    if (p === "..") parts.pop();
    else parts.push(p);
  }
  return "/" + parts.join("/");
}
export const dirname = (p) => normalize(p).replace(/\/[^/]*$/, "") || "/";
export const basename = (p) => normalize(p).split("/").pop();
export function resolvePath(cwd, p) {
  if (!p) return normalize(cwd);
  return normalize(p.startsWith("/") ? p : `${cwd}/${p}`);
}

let ino = 1;
const now = () => Date.now();

class Stat {
  constructor(node) {
    this.type = node.type;
    this.mode = node.mode;
    this.size = node.type === "file" ? node.data.length : 0;
    this.ino = node.ino;
    this.mtimeMs = node.mtimeMs;
    this.ctimeMs = node.ctimeMs;
    this.uid = 1; this.gid = 1; this.dev = 1;
    this.mtime = new Date(node.mtimeMs);
  }
  isFile() { return this.type === "file"; }
  isDirectory() { return this.type === "dir"; }
  isSymbolicLink() { return this.type === "symlink"; }
}

export class VFS {
  constructor(name) {
    this.name = name;
    this.nodes = new Map([["/", { type: "dir", mode: 0o40755, mtimeMs: now(), ctimeMs: now(), ino: ino++ }]]);
    this._saveT = null;
    const self = this;
    this.promises = {
      readFile: (p, o) => self.readFile(p, o),
      writeFile: (p, d, o) => self.writeFile(p, d, o),
      unlink: (p) => self.unlink(p),
      readdir: (p) => self.readdir(p),
      mkdir: (p, o) => self.mkdir(p, o),
      rmdir: (p) => self.rmdir(p),
      stat: (p) => self.stat(p),
      lstat: (p) => self.lstat(p),
      readlink: (p) => self.readlink(p),
      symlink: (t, p) => self.symlink(t, p),
      chmod: (p, m) => self.chmod(p, m),
    };
  }

  // ---------- persistence ----------
  static async open(name) {
    const fs = new VFS(name);
    const saved = await idb("get", name).catch(() => null);
    if (saved?.nodes) {
      fs.nodes = new Map(saved.nodes);
      for (const n of fs.nodes.values()) n.ino ||= ino++;
    }
    return fs;
  }
  touchSave() {
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => idb("put", this.name, { nodes: [...this.nodes] }).catch((e) => console.warn("[vfs] save", e)), 300);
  }
  async reset() {
    this.nodes = new Map([["/", { type: "dir", mode: 0o40755, mtimeMs: now(), ctimeMs: now(), ino: ino++ }]]);
    await idb("delete", this.name).catch(() => {});
  }

  // ---------- node helpers ----------
  _get(p, follow = true) {
    p = normalize(p);
    let n = this.nodes.get(p);
    for (let i = 0; follow && n?.type === "symlink" && i < 8; i++) { p = resolvePath(dirname(p), n.target); n = this.nodes.get(p); }
    return n;
  }
  _parentDir(p, syscall) {
    const d = dirname(p);
    const n = this._get(d);
    if (!n) throw fsError("ENOENT", p, syscall);
    if (n.type !== "dir") throw fsError("ENOTDIR", p, syscall);
    return n;
  }

  // ---------- promises API ----------
  async readFile(p, opts) {
    const n = this._get(p);
    if (!n) throw fsError("ENOENT", p, "open");
    if (n.type === "dir") throw fsError("EISDIR", p, "read");
    const enc_ = typeof opts === "string" ? opts : opts?.encoding;
    return enc_ === "utf8" || enc_ === "utf-8" ? dec.decode(n.data) : n.data.slice();
  }
  async writeFile(p, data, opts) {
    p = normalize(p);
    this._parentDir(p, "open");
    const old = this.nodes.get(p);
    if (old?.type === "dir") throw fsError("EISDIR", p, "open");
    const bytes = typeof data === "string" ? enc.encode(data) : new Uint8Array(data);
    const mode = opts?.mode ?? old?.mode ?? 0o100644;
    this.nodes.set(p, { type: "file", data: bytes, mode, mtimeMs: now(), ctimeMs: old?.ctimeMs ?? now(), ino: old?.ino ?? ino++ });
    this.touchSave();
  }
  async unlink(p) {
    p = normalize(p);
    const n = this.nodes.get(p);
    if (!n) throw fsError("ENOENT", p, "unlink");
    if (n.type === "dir") throw fsError("EISDIR", p, "unlink");
    this.nodes.delete(p);
    this.touchSave();
  }
  async readdir(p) {
    p = normalize(p);
    const n = this._get(p);
    if (!n) throw fsError("ENOENT", p, "scandir");
    if (n.type !== "dir") throw fsError("ENOTDIR", p, "scandir");
    const prefix = p === "/" ? "/" : p + "/";
    const out = [];
    for (const k of this.nodes.keys()) if (k !== p && k.startsWith(prefix) && !k.slice(prefix.length).includes("/")) out.push(k.slice(prefix.length));
    return out.sort();
  }
  async mkdir(p, opts) {
    p = normalize(p);
    if (opts?.recursive) {
      let cur = "";
      for (const part of p.split("/").filter(Boolean)) {
        cur += "/" + part;
        const n = this.nodes.get(cur);
        if (n && n.type !== "dir") throw fsError("ENOTDIR", cur, "mkdir");
        if (!n) this.nodes.set(cur, { type: "dir", mode: 0o40755, mtimeMs: now(), ctimeMs: now(), ino: ino++ });
      }
      this.touchSave();
      return;
    }
    if (this.nodes.has(p)) throw fsError("EEXIST", p, "mkdir");
    this._parentDir(p, "mkdir");
    this.nodes.set(p, { type: "dir", mode: 0o40755, mtimeMs: now(), ctimeMs: now(), ino: ino++ });
    this.touchSave();
  }
  async rmdir(p) {
    p = normalize(p);
    const n = this.nodes.get(p);
    if (!n) throw fsError("ENOENT", p, "rmdir");
    if (n.type !== "dir") throw fsError("ENOTDIR", p, "rmdir");
    if ((await this.readdir(p)).length) throw fsError("ENOTEMPTY", p, "rmdir");
    this.nodes.delete(p);
    this.touchSave();
  }
  async stat(p) {
    const n = this._get(p);
    if (!n) throw fsError("ENOENT", p, "stat");
    return new Stat(n);
  }
  async lstat(p) {
    const n = this._get(p, false);
    if (!n) throw fsError("ENOENT", p, "lstat");
    return new Stat(n);
  }
  async readlink(p) {
    const n = this._get(p, false);
    if (!n || n.type !== "symlink") throw fsError("ENOENT", p, "readlink");
    return n.target;
  }
  async symlink(target, p) {
    p = normalize(p);
    this._parentDir(p, "symlink");
    this.nodes.set(p, { type: "symlink", target, mode: 0o120000, data: enc.encode(target), mtimeMs: now(), ctimeMs: now(), ino: ino++ });
    this.touchSave();
  }
  async chmod(p, mode) {
    const n = this._get(p);
    if (!n) throw fsError("ENOENT", p, "chmod");
    n.mode = (n.mode & ~0o777) | (mode & 0o777);
    this.touchSave();
  }

  // ---------- helpers for the shell ----------
  exists(p) { return !!this._get(p); }
  isDir(p) { return this._get(p)?.type === "dir"; }
  isFile(p) { return this._get(p)?.type === "file"; }
  readText(p) { const n = this._get(p); return n?.type === "file" ? dec.decode(n.data) : null; }
  async rmrf(p) {
    p = normalize(p);
    const prefix = p + "/";
    for (const k of [...this.nodes.keys()]) if (k === p || k.startsWith(prefix)) this.nodes.delete(k);
    this.touchSave();
  }
  // all files under a directory: [{ path (relative), text }]
  walk(dir, { skip = [".git"] } = {}) {
    dir = normalize(dir);
    const prefix = dir === "/" ? "/" : dir + "/";
    const out = [];
    for (const [k, n] of this.nodes) {
      if (n.type !== "file" || !k.startsWith(prefix)) continue;
      const rel = k.slice(prefix.length);
      if (rel.split("/").some((seg) => skip.includes(seg))) continue;
      out.push({ path: rel, abs: k, text: dec.decode(n.data) });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }
}

// ---------- tiny IndexedDB key/value store ----------
let dbp = null;
function idb(op, key, value) {
  dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open("forge-reader-fs", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("fs");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp.then((db) => new Promise((res, rej) => {
    const t = db.transaction("fs", op === "get" ? "readonly" : "readwrite");
    const s = t.objectStore("fs");
    const req = op === "get" ? s.get(key) : op === "put" ? s.put(value, key) : s.delete(key);
    t.oncomplete = () => res(req.result);
    t.onerror = () => rej(t.error);
  }));
}
