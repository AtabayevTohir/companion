/* Universal visual engine: renders lesson "visual" items (grid 20 x 12, y down) as animated SVG.
   Works for any subject: flows, cycles, timelines, mind maps, tables, charts, graphs, code, data structures, chemistry, geometry. */
import { clamp, num, evalExpr, fillVars, esc } from "./util.js";

const NS = "http://www.w3.org/2000/svg";
const G = 50, W = 1000, H = 600;
const COLORS = ["w", "y", "b", "r", "g", "o", "p", "gray"];
const ALIAS = { white: "w", yellow: "y", blue: "b", red: "r", green: "g", orange: "o", purple: "p", grey: "gray", black: "w", accent: "y" };
const col = c => { c = ALIAS[c] || c; return COLORS.includes(c) ? c : "w"; };
const X = v => clamp(num(v), -1, 21) * G, Y = v => clamp(num(v), -1, 13) * G;
const txt = (v, n = 160) => String(v ?? "").slice(0, n);

function el(tag, attrs = {}, ...kids) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v);
  for (const k of kids.flat()) if (k) n.appendChild(typeof k === "string" ? document.createTextNode(k) : k);
  return n;
}
const path = (d, c = "w", extra = {}) => el("path", { d, class: `s c-${col(c)}`, ...extra });
const line = (x1, y1, x2, y2, c = "w", extra = {}) => path(`M${x1} ${y1}L${x2} ${y2}`, c, extra);
function arrowHead(x1, y1, x2, y2, c = "w", size = 11) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  return el("path", { d: `M${x2} ${y2}L${x2 - size * Math.cos(a - 0.42)} ${y2 - size * Math.sin(a - 0.42)}L${x2 - size * Math.cos(a + 0.42)} ${y2 - size * Math.sin(a + 0.42)}Z`, class: `f c-${col(c)} late` });
}
function arrow(x1, y1, x2, y2, c = "w", dash = false) {
  return el("g", {}, line(x1, y1, x2, y2, c, dash ? { "stroke-dasharray": "8 7", class: `s c-${col(c)} dash` } : {}), arrowHead(x1, y1, x2, y2, c));
}
function label(x, y, s, o = {}) {
  return el("text", { x, y, class: `t c-${col(o.c || "w")} ${o.cls || ""}`, "font-size": o.size || 18, "text-anchor": o.anchor || "start", "dominant-baseline": o.base || "auto" }, txt(s, o.max || 80));
}
/* HTML inside SVG for wrapping text, tables, code */
function html(x, y, w, hgt, inner, cls = "") {
  const fo = el("foreignObject", { x, y, width: Math.max(10, w), height: Math.max(10, hgt), class: "fo" });
  const div = document.createElement("div");
  div.className = "fo-box " + cls;
  div.innerHTML = inner;
  fo.appendChild(div);
  return fo;
}
const circlePath = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const rr = (x, y, w, hh, r = 12) => `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + hh - r}Q${x + w} ${y + hh} ${x + w - r} ${y + hh}H${x + r}Q${x} ${y + hh} ${x} ${y + hh - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;
function smooth(pts) {
  if (pts.length < 3) return "M" + pts.map(p => p.join(" ")).join("L");
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    d += `C${p1[0] + (p2[0] - p0[0]) / 6} ${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6} ${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]} ${p2[1]}`;
  }
  return d;
}
/* point where the ray from a box centre towards (tx,ty) leaves the box */
function edgePoint(b, tx, ty) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  const s = Math.min(Math.abs((b.w / 2 + 6) / (dx || 1e-9)), Math.abs((b.h / 2 + 6) / (dy || 1e-9)));
  return [cx + dx * s, cy + dy * s];
}
const node = (b, text, c = "w", shape = "rect") => el("g", { class: "node" },
  shape === "pill" ? path(rr(b.x, b.y, b.w, b.h, b.h / 2), c, { class: `s c-${col(c)} fillsoft` }) : path(rr(b.x, b.y, b.w, b.h, 10), c, { class: `s c-${col(c)} fillsoft` }),
  html(b.x + 4, b.y + 2, b.w - 8, b.h - 4, `<div class="center c-${col(c)}">${esc(txt(text, 120))}</div>`, "nodetext"));

/* ---------------------------------------------------------------- item renderers (return an SVG <g>) */
const R = {};

R.flow = d => {
  const g = el("g"), boxes = {};
  for (const n of (d.nodes || []).slice(0, 14)) {
    const w = clamp(num(n.w, 4), 1.5, 10) * G, hh = clamp(num(n.h, 1.4), 0.8, 4) * G;
    boxes[n.id] = { x: X(n.x), y: Y(n.y), w, h: hh, n };
  }
  for (const e of (d.edges || []).slice(0, 24)) {
    const [a, b, lab] = Array.isArray(e) ? e : [e.from, e.to, e.label];
    const A = boxes[a], B = boxes[b];
    if (!A || !B) continue;
    const p1 = edgePoint(A, B.x + B.w / 2, B.y + B.h / 2), p2 = edgePoint(B, A.x + A.w / 2, A.y + A.h / 2);
    g.appendChild(arrow(p1[0], p1[1], p2[0], p2[1], "gray"));
    if (lab) g.appendChild(label((p1[0] + p2[0]) / 2 + 6, (p1[1] + p2[1]) / 2 - 6, lab, { size: 15, c: "gray" }));
  }
  for (const b of Object.values(boxes)) g.appendChild(node(b, b.n.text, b.n.c || "w", b.n.shape));
  return g;
};

R.cycle = d => {
  const items = (d.items || []).slice(0, 8), n = items.length || 1, cx = X(d.x ?? 10), cy = Y(d.y ?? 6), r = clamp(num(d.r, 3.6), 1.5, 5.5) * G;
  const g = el("g"), bw = 170, bh = 52;
  const pos = items.map((_, i) => { const a = -Math.PI / 2 + 2 * Math.PI * i / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
  pos.forEach((p, i) => {
    const q = pos[(i + 1) % n];
    if (n < 2) return;
    const a1 = Math.atan2(p[1] - cy, p[0] - cx), a2 = Math.atan2(q[1] - cy, q[0] - cx);
    let s = a1 + 0.38, e = a2 - 0.38; if (e < s) e += 2 * Math.PI;
    const P = a => [cx + r * Math.cos(a), cy + r * Math.sin(a)], A = P(s), B = P(e), B0 = P(e - 0.05);
    g.appendChild(path(`M${A[0]} ${A[1]}A${r} ${r} 0 ${e - s > Math.PI ? 1 : 0} 1 ${B[0]} ${B[1]}`, "gray"));
    g.appendChild(arrowHead(B0[0], B0[1], B[0], B[1], "gray"));
  });
  const cs = ["y", "b", "g", "o", "p", "r"];
  items.forEach((it, i) => g.appendChild(node({ x: pos[i][0] - bw / 2, y: pos[i][1] - bh / 2, w: bw, h: bh }, it, cs[i % cs.length], "pill")));
  if (d.center) g.appendChild(label(cx, cy, d.center, { anchor: "middle", base: "middle", size: 20, c: "w" }));
  return g;
};

R.timeline = d => {
  const ev = (d.events || []).slice(0, 8), x = X(d.x ?? 1), y = Y(d.y ?? 6), w = clamp(num(d.w, 18), 4, 20) * G;
  const g = el("g", {}, arrow(x, y, x + w, y, "gray"));
  const n = ev.length || 1, cs = ["y", "b", "g", "o", "p", "r"];
  const roomBelow = H - y > 175, roomAbove = y > 175;
  const bw = Math.min(210, (w - 20) / Math.max(1, n) * (roomBelow && roomAbove ? 1.8 : 0.98));
  ev.forEach((e, i) => {
    const [when, what] = Array.isArray(e) ? e : [e.date || e.when, e.text || e.what];
    const px = x + 30 + (w - 80) * (n === 1 ? 0.5 : i / (n - 1)), c = cs[i % cs.length];
    const up = roomAbove && roomBelow ? i % 2 === 0 : roomAbove;
    const bx = clamp(px - bw / 2, 2, W - bw - 2);
    g.appendChild(el("circle", { cx: px, cy: y, r: 8, class: `f c-${c} pop` }));
    g.appendChild(line(px, y + (up ? -10 : 10), px, y + (up ? -40 : 40), c));
    g.appendChild(label(clamp(px, 30, W - 30), y + (up ? -50 : 64), when, { anchor: "middle", size: 19, c, cls: "bold" }));
    g.appendChild(html(bx, up ? y - 50 - 24 - 86 : y + 72, bw, 86, `<div class="small center ${up ? "bottom" : "top"}">${esc(txt(what, 90))}</div>`));
  });
  return g;
};

R.mindmap = d => {
  const br = (d.branches || []).slice(0, 8), cx = X(d.x ?? 10), cy = Y(d.y ?? 6), n = br.length || 1;
  const g = el("g"), cs = ["y", "b", "g", "o", "p", "r", "w", "y"];
  const rx = 6.2 * G, ry = 3.9 * G, bw = 190, bh = 54;
  br.forEach((b, i) => {
    const text = typeof b === "string" ? b : b.text, a = -Math.PI / 2 + 2 * Math.PI * i / n + (n % 2 ? 0 : Math.PI / n);
    const px = clamp(cx + rx * Math.cos(a), bw / 2 + 4, W - bw / 2 - 4), py = clamp(cy + ry * Math.sin(a), bh / 2 + 4, H - bh / 2 - 4);
    g.appendChild(path(smooth([[cx, cy], [(cx + px) / 2, cy + (py - cy) * 0.2], [px, py]]), cs[i]));
    g.appendChild(node({ x: px - bw / 2, y: py - bh / 2, w: bw, h: bh }, text, cs[i], "pill"));
  });
  g.appendChild(node({ x: cx - 115, y: cy - 36, w: 230, h: 72 }, d.center || "Topic", "w"));
  return g;
};

R.table = d => {
  const rows = (d.rows || []).slice(0, 10).map(r => (Array.isArray(r) ? r : [r]).slice(0, 6));
  if (!rows.length) return el("g");
  const x = X(d.x ?? 1), y = Y(d.y ?? 1), w = clamp(num(d.w, 18), 3, 20) * G;
  const hgt = Math.min(H - y - 4, 40 + rows.length * 46);
  const body = rows.map((r, i) => `<tr>${r.map(c => i === 0 ? `<th>${esc(txt(c, 60))}</th>` : `<td>${esc(txt(c, 90))}</td>`).join("")}</tr>`).join("");
  return el("g", {}, html(x, y, w, hgt, `<table>${body}</table>`, "tablebox"));
};

R.bar_chart = d => {
  const data = (d.data || []).slice(0, 12).filter(r => Array.isArray(r)), x = X(d.x ?? 2), y = Y(d.y ?? 1.5), w = clamp(num(d.w, 12), 3, 19) * G, hh = clamp(num(d.h, 8), 2, 10.5) * G;
  const g = el("g", {}, line(x, y + hh, x + w, y + hh, "gray"), line(x, y + hh, x, y, "gray"));
  const max = Math.max(1e-9, ...data.map(r => num(r[1])));
  const bw = w / Math.max(1, data.length), cs = ["b", "y", "g", "o", "p", "r"];
  data.forEach((r, i) => {
    const v = num(r[1]), bh2 = Math.max(0, v / max) * (hh - 30), bx = x + i * bw + bw * 0.18;
    g.appendChild(el("rect", { x: bx, y: y + hh - bh2, width: bw * 0.64, height: bh2, rx: 4, class: `f c-${col(r[2] || cs[i % cs.length])} grow`, style: `transform-origin:${bx}px ${y + hh}px` }));
    g.appendChild(label(bx + bw * 0.32, y + hh - bh2 - 8, String(r[1]), { anchor: "middle", size: 15 }));
    g.appendChild(label(bx + bw * 0.32, y + hh + 22, r[0], { anchor: "middle", size: 15, c: "gray", max: 14 }));
  });
  if (d.ylabel) g.appendChild(label(x - 6, y - 10, d.ylabel, { size: 15, c: "gray" }));
  return g;
};

R.pie = d => {
  const data = (d.data || []).slice(0, 8).filter(r => Array.isArray(r) && num(r[1]) > 0), cx = X(d.x ?? 10), cy = Y(d.y ?? 6), r = clamp(num(d.r, 4), 1, 5.5) * G;
  const total = data.reduce((s, x) => s + num(x[1]), 0) || 1, g = el("g"), cs = ["b", "y", "g", "o", "p", "r", "w", "gray"];
  let a = -Math.PI / 2;
  data.forEach((row, i) => {
    const frac = num(row[1]) / total, b = a + frac * 2 * Math.PI, large = frac > 0.5 ? 1 : 0;
    const p1 = [cx + r * Math.cos(a), cy + r * Math.sin(a)], p2 = [cx + r * Math.cos(b), cy + r * Math.sin(b)];
    const d0 = frac >= 0.999 ? circlePath(cx, cy, r) : `M${cx} ${cy}L${p1[0]} ${p1[1]}A${r} ${r} 0 ${large} 1 ${p2[0]} ${p2[1]}Z`;
    g.appendChild(el("path", { d: d0, class: `f c-${cs[i % cs.length]} pop slice` }));
    const m = (a + b) / 2, lx = cx + (r + 26) * Math.cos(m), ly = cy + (r + 26) * Math.sin(m);
    g.appendChild(label(lx, ly, `${row[0]} ${Math.round(frac * 100)}%`, { anchor: Math.cos(m) >= 0 ? "start" : "end", base: "middle", size: 16 }));
    a = b;
  });
  return g;
};

R.graph = (d, env) => {
  const x = X(d.x ?? 2), y = Y(d.y ?? 1), w = clamp(num(d.w, 12), 3, 19) * G, hh = clamp(num(d.h, 9), 2, 11) * G;
  const xmin = num(d.xmin, -5), xmax = num(d.xmax, 5) > xmin ? num(d.xmax, 5) : xmin + 1;
  const curves = (d.curves || (d.expr ? [{ expr: d.expr, label: d.label, c: d.c }] : [])).slice(0, 5);
  const samples = curves.map(cv => Array.from({ length: 121 }, (_, i) => {
    const xv = xmin + (xmax - xmin) * i / 120; let yv = NaN;
    try { yv = evalExpr(cv.expr, { ...env, x: xv }); } catch { /* skip */ }
    return [xv, yv];
  }));
  let ymin = d.ymin, ymax = d.ymax;
  const ys = samples.flat().map(s => s[1]).filter(Number.isFinite);
  if (ymin == null) ymin = Math.min(0, ...(ys.length ? ys : [0]));
  if (ymax == null) ymax = Math.max(1, ...(ys.length ? ys : [1]));
  ymin = num(ymin); ymax = num(ymax); if (ymax <= ymin) ymax = ymin + 1;
  const PX = v => x + (v - xmin) / (xmax - xmin) * w, PY = v => y + hh - (v - ymin) / (ymax - ymin) * hh;
  const g = el("g");
  if (d.axes !== false) {
    const ax = clamp(PY(0), y, y + hh), ay = clamp(PX(0), x, x + w);
    for (let i = 1; i < 5; i++) g.appendChild(line(x + w * i / 5, y, x + w * i / 5, y + hh, "gray", { class: "s c-gray faint" }));
    g.appendChild(arrow(x, ax, x + w + 14, ax, "gray"));
    g.appendChild(arrow(ay, y + hh, ay, y - 14, "gray"));
    g.appendChild(label(x + w + 10, ax + 22, d.xlabel || "x", { size: 16, c: "gray", anchor: "end" }));
    g.appendChild(label(ay + 8, y - 4, d.ylabel || "y", { size: 16, c: "gray" }));
    g.appendChild(label(x, ax + 20, fmtTick(xmin), { size: 13, c: "gray" }));
    g.appendChild(label(x + w, ax + 20, fmtTick(xmax), { size: 13, c: "gray", anchor: "end" }));
    g.appendChild(label(ay - 6, y + 12, fmtTick(ymax), { size: 13, c: "gray", anchor: "end" }));
    g.appendChild(label(ay - 6, y + hh, fmtTick(ymin), { size: 13, c: "gray", anchor: "end" }));
  }
  const cs = ["y", "b", "o", "g", "p"];
  samples.forEach((pts, k) => {
    let seg = [], segs = [];
    for (const [xv, yv] of pts) {
      if (Number.isFinite(yv) && yv >= ymin - (ymax - ymin) * 0.05 && yv <= ymax + (ymax - ymin) * 0.05) seg.push([PX(xv), PY(clamp(yv, ymin, ymax))]);
      else if (seg.length) { segs.push(seg); seg = []; }
    }
    if (seg.length) segs.push(seg);
    const c = curves[k].c || cs[k % cs.length];
    for (const s of segs) if (s.length > 1) g.appendChild(path("M" + s.map(p => p.map(v => v.toFixed(1)).join(" ")).join("L"), c, { class: `s c-${col(c)} thick` }));
    const last = segs.flat().slice(-1)[0];
    if (last && curves[k].label) g.appendChild(label(Math.min(last[0] + 6, W - 120), clamp(last[1] - 8, 16, H - 8), curves[k].label, { size: 16, c }));
  });
  for (const p of (d.points || []).slice(0, 8)) {
    if (!Array.isArray(p)) continue;
    const px = PX(num(p[0])), py = PY(num(p[1]));
    g.appendChild(line(px, py, px, PY(clamp(0, ymin, ymax)), "gray", { "stroke-dasharray": "5 6", class: "s c-gray dash" }));
    g.appendChild(el("circle", { cx: px, cy: py, r: 7, class: `f c-${col(p[3] || "r")} pop` }));
    if (p[2]) g.appendChild(label(px + 11, py - 10, p[2], { size: 16, c: p[3] || "r" }));
  }
  return g;
};
const fmtTick = v => { const a = Math.abs(v); return String(a >= 100 ? Math.round(v) : Math.round(v * 100) / 100); };

R.number_line = d => {
  const x = X(d.x ?? 1), y = Y(d.y ?? 6), w = clamp(num(d.w, 18), 3, 20) * G, mn = num(d.min, -5), mx = num(d.max, 5) > mn ? num(d.max, 5) : mn + 1;
  const P = v => x + 20 + (v - mn) / (mx - mn) * (w - 40), g = el("g", {}, arrow(x, y, x + w, y, "gray"));
  const step = Math.pow(10, Math.floor(Math.log10((mx - mn) / 4))) * ((mx - mn) / Math.pow(10, Math.floor(Math.log10((mx - mn) / 4))) > 20 ? 5 : 1);
  for (let v = Math.ceil(mn / step) * step; v <= mx + 1e-9; v += step) { g.appendChild(line(P(v), y - 7, P(v), y + 7, "gray")); g.appendChild(label(P(v), y + 26, fmtTick(v), { size: 13, anchor: "middle", c: "gray" })); }
  for (const r of (d.ranges || []).slice(0, 3)) g.appendChild(line(P(num(r[0])), y - 16, P(num(r[1])), y - 16, r[2] || "b", { class: `s c-${col(r[2] || "b")} thick` }));
  (d.marks || []).slice(0, 8).forEach((m, i) => {
    const px = P(num(m[0])), c = m[2] || ["y", "b", "g", "o"][i % 4];
    g.appendChild(el("circle", { cx: px, cy: y, r: 8, class: `f c-${col(c)} pop` }));
    g.appendChild(label(px, y - 22, m[1] ?? m[0], { size: 17, anchor: "middle", c }));
  });
  return g;
};

R.code = d => {
  const lines = (d.lines || String(d.code || "").split("\n")).slice(0, 18).map(s => txt(s, 90));
  const hl = new Set((d.highlight || []).map(Number)), notes = Object.fromEntries((d.notes || []).filter(Array.isArray).map(n => [Number(n[0]), txt(n[1], 50)]));
  const x = X(d.x ?? 1), y = Y(d.y ?? 1), w = clamp(num(d.w, 11), 4, 19) * G, lh = 27, hgt = 46 + lines.length * lh;
  const rows = lines.map((s, i) => `<div class="cl ${hl.has(i + 1) ? "hl" : ""}"><span class="ln">${i + 1}</span><span class="src">${highlightCode(s)}</span></div>`).join("");
  const g = el("g", {}, html(x, y, w, hgt, `<div class="codebar"><i></i><i></i><i></i><span>${esc(d.lang || "code")}</span></div>${rows}`, "codebox"));
  Object.entries(notes).forEach(([ln, s]) => {
    const ly = y + 36 + (Number(ln) - 0.5) * lh;
    g.appendChild(arrow(x + w + 70, ly, x + w + 8, ly, "y"));
    g.appendChild(label(x + w + 78, ly + 6, s, { size: 17, c: "y" }));
  });
  return g;
};
const KW = /\b(def|return|if|else|elif|for|while|in|import|from|class|function|const|let|var|new|true|false|True|False|None|null|public|static|void|int|print|lambda|and|or|not|try|except|catch|async|await|SELECT|FROM|WHERE|JOIN|GROUP|BY|ORDER)\b/g;
const highlightCode = s => esc(s).replace(/(#.*|\/\/.*)$/, "<i class='cm'>$1</i>").replace(/(&quot;.*?&quot;|&#39;.*?&#39;)/g, "<i class='st'>$1</i>").replace(KW, "<b>$1</b>").replace(/\b(\d+)\b/g, "<i class='nu'>$1</i>");

R.array = d => {
  const cells = (d.cells || []).slice(0, 14), x = X(d.x ?? 2), y = Y(d.y ?? 4), cw = clamp(num(d.cw, 1.2), 0.6, 2.5) * G, hl = new Set((d.highlight || []).map(Number));
  const g = el("g");
  cells.forEach((c, i) => {
    g.appendChild(path(rr(x + i * cw, y, cw - 4, 56, 6), hl.has(i) ? "y" : "w", { class: `s c-${hl.has(i) ? "y" : "w"} ${hl.has(i) ? "fillsoft" : ""}` }));
    g.appendChild(label(x + i * cw + cw / 2 - 2, y + 35, String(c), { anchor: "middle", size: 20, c: hl.has(i) ? "y" : "w" }));
    g.appendChild(label(x + i * cw + cw / 2 - 2, y + 76, String(i), { anchor: "middle", size: 13, c: "gray" }));
  });
  for (const [i, name] of (d.pointers || []).filter(Array.isArray)) {
    const px = x + num(i) * cw + cw / 2 - 2;
    g.appendChild(arrow(px, y - 48, px, y - 8, "b"));
    g.appendChild(label(px, y - 54, name, { anchor: "middle", size: 17, c: "b" }));
  }
  if (d.label) g.appendChild(label(x, y - 70, d.label, { size: 17, c: "gray" }));
  return g;
};

R.tree = d => {
  const x = X(d.x ?? 1), y = Y(d.y ?? 1), w = clamp(num(d.w, 18), 4, 20) * G, g = el("g");
  const levels = [], walk = (n, depth) => { if (!n || depth > 5) return 0; (levels[depth] ||= []).push(n); const kids = (n.children || []).slice(0, 6); n._k = kids; let leaves = 0; for (const k of kids) leaves += walk(k, depth + 1); n._leaves = Math.max(1, leaves); return n._leaves; };
  const root = d.root || { text: "root" };
  walk(root, 0);
  const depthN = levels.length, vgap = Math.min(110, (H - y - 70) / Math.max(1, depthN - 1 || 1)), bw = Math.min(170, w / Math.max(1, root._leaves) - 14);
  const place = (n, x0, x1, depth) => {
    n._x = (x0 + x1) / 2; n._y = y + depth * vgap;
    let cur = x0;
    for (const k of n._k) { const span = (x1 - x0) * k._leaves / n._leaves; place(k, cur, cur + span, depth + 1); cur += span; }
  };
  place(root, x, x + w, 0);
  const draw = n => {
    for (const k of n._k) { g.appendChild(line(n._x, n._y + 46, k._x, k._y, "gray")); draw(k); }
  };
  draw(root);
  const boxes = n => { g.appendChild(node({ x: n._x - bw / 2, y: n._y, w: bw, h: 46 }, n.text ?? n.label ?? "", n.c || (n === root ? "y" : "w"))); n._k.forEach(boxes); };
  boxes(root);
  return g;
};

R.stack = d => {
  const fr = (d.frames || []).slice(0, 8), x = X(d.x ?? 14), y = Y(d.y ?? 1), w = clamp(num(d.w, 5), 2, 10) * G, g = el("g");
  if (d.label) g.appendChild(label(x, y + 4, d.label, { size: 16, c: "gray" }));
  fr.forEach((f, i) => g.appendChild(node({ x, y: y + 16 + i * 52, w, h: 46 }, f, i === 0 ? "y" : "w")));
  g.appendChild(path(`M${x - 8} ${y + 16}V${y + 24 + fr.length * 52}H${x + w + 8}V${y + 16}`, "gray"));
  return g;
};

R.venn = d => {
  const cx = X(d.x ?? 10), cy = Y(d.y ?? 6), r = clamp(num(d.r, 3.4), 1.5, 5) * G, off = r * 0.62;
  return el("g", {},
    el("circle", { cx: cx - off, cy, r, class: "s c-b fillsoft" }), el("circle", { cx: cx + off, cy, r, class: "s c-y fillsoft" }),
    label(cx - off, cy - r - 14, d.labelA || "A", { anchor: "middle", size: 19, c: "b", cls: "bold" }), label(cx + off, cy - r - 14, d.labelB || "B", { anchor: "middle", size: 19, c: "y", cls: "bold" }),
    html(cx - off - r * 0.95, cy - 60, r * 0.95, 120, `<div class="center small">${esc(txt(d.a, 90))}</div>`),
    html(cx - r * 0.36, cy - 60, r * 0.72, 120, `<div class="center small">${esc(txt(d.ab, 70))}</div>`),
    html(cx + off, cy - 60, r * 0.95, 120, `<div class="center small">${esc(txt(d.b, 90))}</div>`));
};

R.molecule = d => {
  const atoms = (d.atoms || []).slice(0, 16).filter(Array.isArray), g = el("g"), C = { H: "w", O: "r", N: "b", C: "gray", Cl: "g", Na: "p", S: "y" };
  for (const b of (d.bonds || []).slice(0, 20)) {
    const A = atoms[b[0]], B = atoms[b[1]]; if (!A || !B) continue;
    const ax = X(A[1]), ay = Y(A[2]), bx = X(B[1]), by = Y(B[2]), n = clamp(num(b[2], 1), 1, 3), dx = by - ay, dy = ax - bx, L = Math.hypot(dx, dy) || 1;
    for (let k = 0; k < n; k++) { const o = (k - (n - 1) / 2) * 7; g.appendChild(line(ax + dx / L * o, ay + dy / L * o, bx + dx / L * o, by + dy / L * o, "gray")); }
  }
  for (const a of atoms) {
    const c = C[a[0]] || "o", r = a[0] === "H" ? 18 : 26;
    g.appendChild(el("circle", { cx: X(a[1]), cy: Y(a[2]), r, class: `s c-${c} fillsolid pop` }));
    g.appendChild(label(X(a[1]), Y(a[2]) + 1, a[0], { anchor: "middle", base: "middle", size: 18, cls: "bold atom" }));
  }
  if (d.label) g.appendChild(label(X(d.lx ?? 1), Y(d.ly ?? 11), d.label, { size: 18 }));
  return g;
};

R.triangle = d => {
  const p = (d.pts || [[3, 9], [11, 9], [3, 3]]).slice(0, 3).map(q => [X(q[0]), Y(q[1])]);
  if (p.length < 3) return el("g");
  const g = el("g", {}, path(`M${p[0][0]} ${p[0][1]}L${p[1][0]} ${p[1][1]}L${p[2][0]} ${p[2][1]}Z`, d.c || "y", { class: `s c-${col(d.c || "y")} fillsoft` }));
  const cx = (p[0][0] + p[1][0] + p[2][0]) / 3, cy = (p[0][1] + p[1][1] + p[2][1]) / 3;
  (d.labels || []).forEach((s, i) => { const q = p[i]; if (!q) return; const dx = q[0] - cx, dy = q[1] - cy, L = Math.hypot(dx, dy) || 1; g.appendChild(label(q[0] + dx / L * 22, q[1] + dy / L * 22 + 6, s, { anchor: "middle", size: 19, cls: "bold" })); });
  (d.sides || []).forEach((s, i) => { if (!s) return; const a = p[(i + 1) % 3], b = p[(i + 2) % 3], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = mx - cx, dy = my - cy, L = Math.hypot(dx, dy) || 1; g.appendChild(label(mx + dx / L * 22, my + dy / L * 22 + 6, s, { anchor: "middle", size: 17, c: "b" })); });
  if (d.right !== undefined && p[d.right]) { const q = p[d.right], a = p[(d.right + 1) % 3], b = p[(d.right + 2) % 3], u = (v => { const L = Math.hypot(v[0], v[1]) || 1; return [v[0] / L * 18, v[1] / L * 18]; }); const ua = u([a[0] - q[0], a[1] - q[1]]), ub = u([b[0] - q[0], b[1] - q[1]]); g.appendChild(path(`M${q[0] + ua[0]} ${q[1] + ua[1]}L${q[0] + ua[0] + ub[0]} ${q[1] + ua[1] + ub[1]}L${q[0] + ub[0]} ${q[1] + ub[1]}`, "w")); }
  return g;
};

R.box = d => {
  const p = d.p || [d.x ?? 1, d.y ?? 1, d.w ?? 6, d.h ?? 2], x = X(p[0]), y = Y(p[1]), w = clamp(num(p[2], 6), 1, 20) * G, hh = clamp(num(p[3], 2), 0.6, 12) * G;
  return el("g", {}, path(rr(x, y, w, hh, 12), d.c || "y", { class: `s c-${col(d.c || "y")} fillsoft` }), html(x + 10, y + 4, w - 20, hh - 8, `<div class="center c-${col(d.c || "y")} boxtext">${esc(txt(d.s ?? d.text, 240))}</div>`));
};

R.list = d => {
  const items = (d.items || []).slice(0, 8), x = X(d.x ?? 1), y = Y(d.y ?? 1), w = clamp(num(d.w, 9), 2, 20) * G;
  const hgt = Math.min(H - y, 30 + (d.title ? 34 : 0) + items.length * 44);
  const ol = d.ordered ? "ol" : "ul";
  return el("g", {}, html(x, y, w, hgt, `${d.title ? `<div class="ltitle">${esc(txt(d.title, 80))}</div>` : ""}<${ol}>${items.map(i => `<li>${esc(txt(i, 140))}</li>`).join("")}</${ol}>`, "listbox"));
};

R.text = d => { const p = d.p || [d.x ?? 1, d.y ?? 1]; return el("g", {}, label(X(p[0]), Y(p[1]), d.s ?? d.text, { size: { s: 16, m: 21, l: 28, xl: 36 }[d.size] || 21, c: d.c || "w", max: 90 })); };
R.eq = d => { const p = d.p || [d.x ?? 1, d.y ?? 1]; return el("g", {}, label(X(p[0]), Y(p[1]), d.s, { size: 26, c: d.c || "y", cls: "eq", max: 70 })); };
R.emoji = d => { const p = d.p || [d.x ?? 1, d.y ?? 1]; return el("g", {}, el("text", { x: X(p[0]), y: Y(p[1]), "font-size": { s: 28, m: 42, l: 64, xl: 88 }[d.size] || 56, class: "emoji pop", "dominant-baseline": "middle" }, txt(d.s, 4))); };
R.arrow = R.vector = d => { const p = d.p || []; if (p.length < 4) return el("g"); const g = el("g", {}, arrow(X(p[0]), Y(p[1]), X(p[2]), Y(p[3]), d.c || "w", d.dash)); if (d.label) g.appendChild(label(X(p[2]) + 8, Y(p[3]) - 8, d.label, { size: 18, c: d.c || "w" })); return g; };
R.line = d => { const p = d.p || []; if (p.length < 4) return el("g"); return el("g", {}, line(X(p[0]), Y(p[1]), X(p[2]), Y(p[3]), d.c || "w", d.dash ? { "stroke-dasharray": "8 7", class: `s c-${col(d.c || "w")} dash` } : {}), d.label ? label(X(p[2]) + 8, Y(p[3]) - 6, d.label, { size: 17, c: d.c }) : null); };
R.rect = d => { const p = d.p || []; if (p.length < 4) return el("g"); const x = X(p[0]), y = Y(p[1]), w = num(p[2]) * G, hh = num(p[3]) * G; return el("g", {}, path(rr(x, y, w, hh, 6), d.c || "w", { class: `s c-${col(d.c || "w")} ${d.fill ? "fillsoft" : ""}` }), d.label ? html(x, y, w, hh, `<div class="center">${esc(txt(d.label, 80))}</div>`) : null); };
R.circle = d => { const p = d.p || []; if (p.length < 3) return el("g"); return el("g", {}, path(circlePath(X(p[0]), Y(p[1]), clamp(num(p[2]), 0.05, 6) * G), d.c || "w", { class: `s c-${col(d.c || "w")} ${d.fill ? "fillsoft" : ""}` }), d.label ? label(X(p[0]), Y(p[1]) + 6, d.label, { anchor: "middle", size: 18, c: d.c }) : null); };
R.point = d => { const p = d.p || []; return el("g", {}, el("circle", { cx: X(p[0]), cy: Y(p[1]), r: 7, class: `f c-${col(d.c || "y")} pop` }), d.label ? label(X(p[0]) + 11, Y(p[1]) - 9, d.label, { size: 17, c: d.c || "y" }) : null); };
R.curve = R.poly = R.polyline = d => {
  let pts = (d.pts || d.points || []).filter(q => Array.isArray(q)).slice(0, 40).map(q => [X(q[0]), Y(q[1])]);
  if (pts.length < 2) return el("g");
  if (d.close) pts = pts.concat([pts[0]]);
  return el("g", {}, path((d.t === "curve" ? smooth(pts) : "M" + pts.map(p => p.join(" ")).join("L")), d.c || "w", { class: `s c-${col(d.c || "w")} ${d.fill ? "fillsoft" : ""}` }));
};

/* ---------------------------------------------------------------- Board */
export class Board {
  constructor(host, opts = {}) {
    this.host = host;
    this.hand = !!opts.handwriting; // desktop overlay: text is "written" left to right instead of fading in
    this.svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "board-svg", role: "img", "aria-label": "Whiteboard" });
    this.svg.appendChild(el("defs", {}, el("pattern", { id: "grid", width: G, height: G, patternUnits: "userSpaceOnUse" }, el("path", { d: `M${G} 0H0V${G}`, class: "gridline" }))));
    this.svg.appendChild(el("rect", { width: W, height: H, fill: "url(#grid)", class: "gridbg" }));
    this.layer = el("g"); this.marks = el("g");
    this.pen = el("g", { class: "pen hidden" }, el("circle", { r: 9, class: "pen-dot" }), el("circle", { r: 18, class: "pen-ring" }));
    this.svg.append(this.layer, this.marks, this.pen);
    host.appendChild(this.svg);
    this.token = 0;
  }
  clear() { this.layer.replaceChildren(); this.marks.replaceChildren(); this.ids = {}; }
  /* render all steps up to `upto` (inclusive). Only the last one animates. Returns a promise that resolves when drawing ends. */
  async show(steps, upto, env = {}, animate = true) {
    const tok = ++this.token;
    this.clear();
    for (let i = 0; i <= upto; i++) {
      const items = (steps[i] && steps[i].visual) || [];
      const anim = animate && i === upto;
      this.marks.replaceChildren(); // highlights belong to the step that made them
      this.stepStart = this.layer.childElementCount;
      for (const it of items) {
        if (tok !== this.token) return;
        const g = this.add(it, env, i === upto);
        if (anim && g) await this.animate(g, tok);
      }
    }
    this.pen.classList.add("hidden");
  }
  add(it, env, current) {
    if (!it || typeof it !== "object") return null;
    const t = it.t || it.type;
    if (t === "erase") {
      const tg = String(it.target || "all");
      if (this.ids[tg]) { this.ids[tg].remove(); delete this.ids[tg]; }
      else if (["all", "*", "x", "board"].includes(tg)) this.clear();
      return null;
    }
    if (t === "highlight" || t === "mark_wrong") {
      const target = this.ids[it.target]; if (!target) return null;
      const b = target.getBBox(), wrong = t === "mark_wrong";
      const g = el("g", { class: "mark" }, path(rr(b.x - 10, b.y - 10, b.width + 20, b.height + 20, 14), wrong ? "r" : "o", { class: `s c-${wrong ? "r" : "o"} thick` }));
      if (wrong && it.reason) g.appendChild(label(b.x, Math.min(H - 8, b.y + b.height + 34), "✗ " + it.reason, { size: 17, c: "r" }));
      this.marks.appendChild(g);
      return current ? g : null;
    }
    const fn = R[t];
    if (!fn) return null;
    let g;
    const resolved = JSON.parse(JSON.stringify(it), (k, v) => typeof v === "string" && k !== "expr" ? fillVars(v, env) : v);
    try { g = fn(resolved, env); } catch (e) { console.warn("visual", t, e); return null; }
    g.classList.add("vi", "vi-" + t);
    if (!current) g.classList.add("past");
    this.layer.appendChild(g);
    if (it.id) this.ids[String(it.id)] = g;
    if (!(t === "graph" && it.axes === false)) this.makeRoom(g);
    return g;
  }
  /* Keep the board readable: when a new item lands on top of an item from an EARLIER step, the older item is erased.
     Small labels placed inside a bigger diagram are allowed. */
  makeRoom(g) {
    let b; try { b = g.getBBox(); } catch { return; }
    const area = r => Math.max(1, r.width * r.height);
    const older = [...this.layer.children].slice(0, this.stepStart ?? 0);
    for (const o of older) {
      if (o === g) continue;
      let ob; try { ob = o.getBBox(); } catch { continue; }
      const ix = Math.max(0, Math.min(b.x + b.width, ob.x + ob.width) - Math.max(b.x, ob.x)), iy = Math.max(0, Math.min(b.y + b.height, ob.y + ob.height) - Math.max(b.y, ob.y));
      const inter = ix * iy, small = Math.min(area(b), area(ob));
      if (inter > 0.2 * small && area(b) > 0.12 * area(ob)) {
        for (const [id, node] of Object.entries(this.ids)) if (node === o) delete this.ids[id];
        o.remove();
        this.stepStart--;
      }
    }
  }
  async animate(g, tok) {
    const strokes = [...g.querySelectorAll(".s")], others = [...g.querySelectorAll("text, foreignObject, .f, .pop, .grow")];
    const total = this.hand ? Math.min(4200, 500 + strokes.length * 110 + others.filter(o => o.tagName === "text" || o.tagName === "foreignObject").length * 420)
      : Math.min(1600, 300 + strokes.length * 90 + others.length * 40);
    let bb; try { bb = g.getBBox(); } catch { bb = { x: 500, y: 300, width: 0, height: 0 }; }
    this.pen.classList.remove("hidden");
    this.pen.setAttribute("transform", `translate(${bb.x + bb.width / 2} ${bb.y + bb.height / 2})`);
    strokes.forEach((s, i) => {
      let L = 400; try { L = s.getTotalLength(); } catch { /* ignore */ }
      s.style.strokeDasharray = s.classList.contains("dash") ? "" : `${L} ${L}`;
      if (!s.classList.contains("dash")) { s.style.strokeDashoffset = L; s.style.transition = `stroke-dashoffset ${Math.min(900, 250 + L * 0.9)}ms ease ${i * 70}ms`; }
      else { s.style.opacity = 0; s.style.transition = `opacity 400ms ease ${i * 70}ms`; }
    });
    others.forEach((o, i) => {
      if (this.hand && (o.tagName === "text" || o.tagName === "foreignObject")) {
        const len = Math.min(1400, 260 + ((o.textContent || "").length * 28));
        o.style.clipPath = "inset(-20% 100% -20% 0)";
        o.style.transition = `clip-path ${len}ms linear ${120 + i * 160}ms`;
        o.dataset.hand = "1";
      } else { o.style.opacity = 0; o.style.transition = `opacity 380ms ease ${120 + i * 45}ms, transform 380ms ease ${120 + i * 45}ms`; }
    });
    g.getBoundingClientRect();
    requestAnimationFrame(() => {
      strokes.forEach(s => { s.style.strokeDashoffset = 0; s.style.opacity = ""; });
      others.forEach(o => { if (o.dataset.hand) o.style.clipPath = "inset(-20% 0 -20% 0)"; else o.style.opacity = 1; });
    });
    if (this.hand) { // pen glides over the written text
      const texts = others.filter(o => o.dataset.hand);
      texts.forEach((o, i) => setTimeout(() => { try { const b = o.getBBox(); this.pen.setAttribute("transform", `translate(${b.x + b.width} ${b.y + b.height * 0.8})`); } catch { /* hidden */ } }, 120 + i * 160 + 200));
    }
    await new Promise(r => setTimeout(r, document.hidden ? 0 : total));
    if (tok !== this.token) return;
    strokes.forEach(s => { s.style.strokeDasharray = ""; s.style.transition = ""; });
  }
  /* static snapshot (used for thumbnails in the library) */
  static thumb(lesson) {
    const holder = document.createElement("div");
    holder.style.cssText = "position:absolute;left:-9999px;top:0;width:500px;height:300px";
    document.body.appendChild(holder); // must be in the document so sizes can be measured
    const b = new Board(holder);
    const steps = lesson.steps || [];
    let upto = steps.length - 1;
    while (upto > 0 && !(steps[upto].visual || []).length) upto--;
    b.show(steps, Math.max(0, upto), lesson.env || {}, false);
    b.svg.classList.add("thumb");
    holder.remove();
    return b.svg;
  }
}
export const VISUAL_TYPES = Object.keys(R);
