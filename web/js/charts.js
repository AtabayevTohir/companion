/* Small dependency-free SVG charts for the dashboard. All charts read real data passed in; nothing is invented here. */
import { h } from "./util.js";

const NS = "http://www.w3.org/2000/svg";
const s = (tag, a = {}, ...kids) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) n.setAttribute(k, v); kids.flat().forEach(k => k && n.appendChild(typeof k === "string" ? document.createTextNode(k) : k)); return n; };

export function bars(values, labels, { height = 160, unit = "", color = "var(--accent)", every = 1, title = "" } = {}) {
  const W = 600, H = height, pad = 34, n = values.length || 1, max = nice(Math.max(...values, 0)), bw = (W - pad) / n;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": title });
  for (let k = 0; k <= 2; k++) { const y = 8 + (H - pad - 8) * k / 2; svg.append(s("line", { x1: pad, x2: W, y1: y, y2: y, class: "gl" }), s("text", { x: pad - 4, y: y + 4, class: "ax", "text-anchor": "end" }, tick(max * (1 - k / 2)))); }
  values.forEach((v, i) => {
    const bh = (H - pad - 8) * v / max, x = pad + i * bw + bw * 0.18;
    const r = s("rect", { x, y: H - pad - bh, width: Math.max(2, bw * 0.64), height: Math.max(0, bh), rx: 3, fill: color, class: "bar" });
    r.append(s("title", {}, `${labels[i]}: ${v}${unit}`));
    svg.append(r);
    if (i % every === 0 || i === n - 1) svg.append(s("text", { x: x + bw * 0.32, y: H - 8, class: "ax", "text-anchor": "middle" }, labels[i]));
  });
  return svg;
}

const nice = v => { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); return [1, 2, 2.5, 5, 10].map(m => m * p).find(m => m >= v); };
const tick = v => String(Math.round(v * 10) / 10);

export function line(points, { height = 170, min = 0, max = 100, unit = "%", title = "" } = {}) {
  const W = 600, H = height, pad = 42, n = points.length;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": title });
  for (let k = 0; k <= 2; k++) { const y = 10 + (H - pad - 10) * k / 2; svg.append(s("line", { x1: pad, x2: W - 10, y1: y, y2: y, class: "gl" }), s("text", { x: pad - 5, y: y + 4, class: "ax", "text-anchor": "end" }, Math.round(max - (max - min) * k / 2) + unit)); }
  const X = i => pad + (n === 1 ? (W - pad - 10) / 2 : (W - pad - 20) * i / (n - 1)), Y = v => 10 + (H - pad - 10) * (1 - (v - min) / (max - min || 1));
  if (n > 1) svg.append(s("path", { d: "M" + points.map((p, i) => `${X(i)} ${Y(p.value)}`).join("L"), class: "ln" }));
  points.forEach((p, i) => { const c = s("circle", { cx: X(i), cy: Y(p.value), r: 5, class: "pt" + (p.demo ? " demo" : "") }); c.append(s("title", {}, `${p.label}: ${Math.round(p.value)}${unit}`)); svg.append(c); });
  if (n) { svg.append(s("text", { x: X(0), y: H - 8, class: "ax" }, points[0].short || "")); if (n > 1) svg.append(s("text", { x: X(n - 1), y: H - 8, class: "ax", "text-anchor": "end" }, points[n - 1].short || "")); }
  return svg;
}

export function meter(frac, label) {
  const pct = frac === null || frac === undefined ? null : Math.round(frac * 100);
  return h("div.meter", { title: label || "" }, h("div.meter-fill", { style: { width: (pct ?? 0) + "%" } }));
}

export function ring(frac, size = 64) {
  const r = size / 2 - 6, c = 2 * Math.PI * r, v = Math.max(0, Math.min(1, frac || 0));
  return s("svg", { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: "ring" },
    s("circle", { cx: size / 2, cy: size / 2, r, class: "ring-bg" }),
    s("circle", { cx: size / 2, cy: size / 2, r, class: "ring-fg", "stroke-dasharray": `${c * v} ${c}`, transform: `rotate(-90 ${size / 2} ${size / 2})` }));
}

export function dots(daily) {
  return h("div.dots", ...daily.map(d => h("span.dotday" + (d.minutes > 0 || d.events > 0 ? ".on" : ""), { title: `${d.day}: ${d.minutes} min`, style: { "--a": Math.min(1, 0.25 + d.minutes / 45) } })));
}
