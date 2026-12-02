/* Shared helpers: API client, DOM builder, safe markdown, math evaluator, icons, toasts. */

export async function api(path, opts = {}) {
  const init = { method: opts.method || (opts.body !== undefined || opts.form ? "POST" : "GET"), headers: { "X-Companion": "1" }, credentials: "same-origin" };
  if (opts.form) init.body = opts.form;
  else if (opts.body !== undefined) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(opts.body); }
  let r;
  try { r = await fetch(path, init); } catch { throw new Error("Can't reach the server. Is it running?"); }
  if (opts.raw) return r;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data.error || `Request failed (${r.status})`);
    e.status = r.status;
    if (r.status === 401 && !opts.noAuthRedirect) document.dispatchEvent(new CustomEvent("auth:required"));
    throw e;
  }
  return data;
}

/* h("div.card#id", {onclick, class, style}, ...children) */
export function h(sel, attrs, ...kids) {
  const m = /^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i.exec(sel) || [];
  const node = document.createElement(m[1] || "div");
  for (const part of (m[2] || "").match(/[.#][\w-]+/g) || []) part[0] === "." ? node.classList.add(part.slice(1)) : (node.id = part.slice(1));
  if (attrs && (typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className += " " + v;
    else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
    else if (k === "html") node.innerHTML = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  append(node, kids);
  return node;
}
function append(node, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    node.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const num = (x, d = 0) => { const n = Number(x); return Number.isFinite(n) ? n : d; };
export const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- safe markdown: escape first, then add a small set of formatting ---------- */
export function md(src) {
  const blocks = [];
  let s = String(src ?? "").replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    blocks.push(`<pre class="code"><code data-lang="${esc(lang)}">${esc(code.replace(/\n$/, ""))}</code></pre>`);
    return `\u0000${blocks.length - 1}\u0000`;
  });
  s = esc(s)
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>");
  const lines = s.split("\n"), out = [];
  let list = null;
  for (const ln of lines) {
    const li = /^\s*(?:[-*•]|\d+[.)])\s+(.*)/.exec(ln);
    if (li) { if (!list) { list = []; } list.push(`<li>${li[1]}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join("")}</ul>`); list = null; }
    const hd = /^#{1,4}\s+(.*)/.exec(ln);
    if (hd) out.push(`<h4>${hd[1]}</h4>`);
    else if (ln.trim()) out.push(`<p>${ln}</p>`);
  }
  if (list) out.push(`<ul>${list.join("")}</ul>`);
  return out.join("").replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[+i]);
}
export const mdNode = (src, cls = "md") => h("div", { class: cls, html: md(src) });

/* ---------- safe expression evaluator (same rules as the server; trig in degrees) ---------- */
const FUNCS = {
  sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10, log10: Math.log10,
  sin: d => Math.sin(d * Math.PI / 180), cos: d => Math.cos(d * Math.PI / 180), tan: d => Math.tan(d * Math.PI / 180),
  round: Math.round, floor: Math.floor, ceil: Math.ceil,
};
export const normalizeExpr = s => String(s).replace(/[·×∙]/g, "*").replace(/÷/g, "/").replace(/[−–]/g, "-").replace(/√\s*\(/g, "sqrt(")
  .replace(/(\d),(\d)/g, "$1.$2").replace(/²/g, "^2").replace(/³/g, "^3").replace(/π/g, "pi").replace(/\*\*/g, "^");
export function evalExpr(expr, env = {}) {
  const src = normalizeExpr(expr), toks = [];
  for (let i = 0; i < src.length;) {
    const rest = src.slice(i), ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    let m;
    if ((m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(rest))) { toks.push({ t: "n", v: parseFloat(m[0]) }); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest))) { toks.push({ t: "id", v: m[0] }); i += m[0].length; continue; }
    if ("+-*/^()".includes(ch)) { toks.push({ t: ch }); i++; continue; }
    throw new Error("Unknown symbol " + ch);
  }
  let p = 0;
  const peek = () => toks[p], eat = t => { if (!toks[p] || toks[p].t !== t) throw new Error("Expected " + t); p++; };
  const expression = () => { let v = term(); while (peek() && "+-".includes(peek().t)) { const op = toks[p++].t, r = term(); v = op === "+" ? v + r : v - r; } return v; };
  const term = () => { let v = power(); while (peek() && "*/".includes(peek().t)) { const op = toks[p++].t, r = power(); v = op === "*" ? v * r : v / r; } return v; };
  const power = () => { const b = unary(); if (peek() && peek().t === "^") { p++; return Math.pow(b, power()); } return b; };
  const unary = () => { if (peek() && peek().t === "-") { p++; return -unary(); } if (peek() && peek().t === "+") { p++; return unary(); } return primary(); };
  const primary = () => {
    const tk = peek(); if (!tk) throw new Error("Unexpected end");
    p++;
    if (tk.t === "n") return tk.v;
    if (tk.t === "(") { const v = expression(); eat(")"); return v; }
    if (tk.t === "id") {
      if (peek() && peek().t === "(") { const f = FUNCS[tk.v]; if (!f) throw new Error("Unknown function " + tk.v); p++; const a = expression(); eat(")"); return f(a); }
      if (Object.prototype.hasOwnProperty.call(env, tk.v)) return env[tk.v];
      if (tk.v === "pi") return Math.PI;
      if (tk.v === "e") return Math.E;
      throw new Error("Unknown value " + tk.v);
    }
    throw new Error("Unexpected token");
  };
  const v = expression();
  if (p !== toks.length) throw new Error("Extra symbols");
  return v;
}
export function fmt(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return "?";
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) { const [m, e] = v.toExponential(2).split("e"); return m.replace(/\.?0+$/, "") + "·10^" + parseInt(e, 10); }
  return String(a >= 100 ? Math.round(v * 10) / 10 : a >= 10 ? Math.round(v * 100) / 100 : Math.round(v * 1000) / 1000);
}
export const fillVars = (text, env) => String(text ?? "").replace(/\{([A-Za-z_]\w*)\}/g, (m, k) => (env && k in env ? fmt(env[k]) : m));

/* ---------- icons (simple stroke icons drawn for this app) ---------- */
const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  tutor: "M4 5h16v11H4z|M8 20h8|M12 16v4|M7 12l3-3 2 2 4-4",
  assistant: "M3 4h18v12H3z|M8 20h8|M12 16v4|M14 9l5 5-2 .5-1 2z",
  learning: "M4 19V5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2 2 2 0 0 0 2 2h12|M8 7h6",
  progress: "M4 20V10|M10 20V4|M16 20v-7|M22 20H2",
  library: "M4 4h4v16H4z|M10 4h4v16h-4z|M16 5l3.5-1 3 15.5-3.5 1z",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z|M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  send: "M4 12 20 4l-6 16-3-7z",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z|M5 11a7 7 0 0 0 14 0|M12 18v3",
  clip: "M21 11.5 12.5 20a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8",
  play: "M7 4v16l13-8z", pause: "M7 4h4v16H7z|M14 4h4v16h-4z", prev: "M19 5v14L8 12z|M5 5v14", next: "M5 5v14l11-7z|M19 5v14",
  volume: "M4 9v6h4l5 4V5L8 9z|M16 9a4 4 0 0 1 0 6|M18.5 6.5a8 8 0 0 1 0 11", mute: "M4 9v6h4l5 4V5L8 9z|M17 9l5 6|M22 9l-5 6",
  bookmark: "M6 3h12v18l-6-4-6 4z", check: "M4 12l5 5L20 6", x: "M5 5l14 14|M19 5 5 19", plus: "M12 5v14|M5 12h14",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z|M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z|M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z|M12 12h.01",
  camera: "M4 7h3l2-3h6l2 3h3v13H4z|M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", upload: "M12 16V4|M7 9l5-5 5 5|M4 20h16",
  trash: "M4 7h16|M10 11v6|M14 11v6|M6 7l1 13h10l1-13|M9 7V4h6v3", edit: "M4 20h4L19 9l-4-4L4 16z|M14 6l4 4",
  download: "M12 4v12|M7 11l5 5 5-5|M4 20h16", logout: "M15 4h4v16h-4|M10 8l-4 4 4 4|M6 12h11",
  flame: "M12 3c1 4 6 5.5 6 11a6 6 0 0 1-12 0c0-3 2-4.5 2-7 2 1 3 2.5 3 4 1-2 1-5 1-8z", clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z|M12 7v5l3 2",
  brain: "M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 1V5a2 2 0 0 0-3-1z|M15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 1",
  quiz: "M9 9a3 3 0 1 1 4 2.8c-.6.3-1 .8-1 1.5V14|M12 18h.01|M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
  flag: "M5 21V4|M5 4h11l-2 4 2 4H5", arrow: "M5 12h14|M13 6l6 6-6 6", back: "M19 12H5|M11 6l-6 6 6 6",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z|M12 1v2|M12 21v2|M4.2 4.2l1.4 1.4|M18.4 18.4l1.4 1.4|M1 12h2|M21 12h2|M4.2 19.8l1.4-1.4|M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z", shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  file: "M6 2h8l6 6v14H6z|M14 2v6h6", chat: "M4 5h16v11H9l-5 4z", refresh: "M20 11a8 8 0 1 0-2.3 5.7|M20 4v7h-7",
  layers: "M12 3l9 5-9 5-9-5z|M3 13l9 5 9-5", eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z|M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  crop: "M6 2v16h16|M2 6h16v16", pointer: "M5 3l14 7-6 2-2 6z", info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z|M12 11v6|M12 7h.01",
};
export function icon(name, size = 18, cls = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("width", size); svg.setAttribute("height", size);
  svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor"); svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round"); svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "icon " + cls);
  for (const d of (ICONS[name] || ICONS.info).split("|")) { const p = document.createElementNS(svg.namespaceURI, "path"); p.setAttribute("d", d); svg.appendChild(p); }
  return svg;
}

export function toast(msg, type = "info", ms = 3500) {
  let box = $("#toasts");
  if (!box) { box = h("div#toasts", { role: "status", "aria-live": "polite" }); document.body.appendChild(box); }
  const t = h("div.toast." + type, msg);
  box.appendChild(t);
  setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 300); }, ms);
}

export function fileToBase64(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(file); });
}

export const timeAgo = ts => {
  const s = Date.now() / 1000 - ts;
  if (s < 60) return "just now"; if (s < 3600) return Math.floor(s / 60) + " min ago"; if (s < 86400) return Math.floor(s / 3600) + " h ago";
  const d = Math.floor(s / 86400); return d === 1 ? "yesterday" : d + " days ago";
};

export const SUBJECT_HUE = s => { let x = 0; for (const c of String(s || "General")) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
export const subjectChip = s => h("span.chip", { style: { "--hue": SUBJECT_HUE(s) } }, s || "General");
export const demoBadge = (on, text = "Demo data") => on ? h("span.badge.demo", { title: "Sample data so you can see how this works. Remove it in Settings → Your data." }, text) : null;

/* replaceChildren that ignores null/false (so optional UI parts can be passed inline) */
export function fill(node, ...kids) { if (node) node.replaceChildren(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false)); return node; }
