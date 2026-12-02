/* Transparent, click-through drawing layer over the whole display (desktop app only).
   It highlights the learner's selection, draws "marks" on it, and plays the lesson on a whiteboard placed next to it,
   reusing the website's whiteboard engine with handwriting animation. Commands come from the floating tutor panel. */
import { Board } from "../js/board.js";

const NS = "http://www.w3.org/2000/svg";
const PANEL_W = 430; // the floating panel lives in the bottom-right corner; keep the board out of its way
const S = { rect: null, mode: "screen", lesson: null, step: -1, marksShown: new Set() };

const stage = document.getElementById("stage");
const deco = document.createElementNS(NS, "svg");
deco.setAttribute("class", "deco");
stage.appendChild(deco);
const card = document.createElement("div");
card.className = "boardcard hidden";
const cardHead = document.createElement("div");
cardHead.className = "cardhead";
const host = document.createElement("div");
host.className = "boardhost";
card.append(cardHead, host);
stage.appendChild(card);
const board = new Board(host, { handwriting: true });
board.svg.querySelector(".gridbg")?.remove();

const el = (tag, attrs = {}) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
function drawIn(node, ms = 700, delay = 0) {
  let L = 600; try { L = node.getTotalLength(); } catch { /* ignore */ }
  node.style.strokeDasharray = `${L} ${L}`; node.style.strokeDashoffset = L;
  node.getBoundingClientRect();
  node.style.transition = `stroke-dashoffset ${ms}ms ease ${delay}ms`;
  requestAnimationFrame(() => { node.style.strokeDashoffset = 0; });
  setTimeout(() => { node.style.strokeDasharray = ""; }, ms + delay + 50);
}

/* ---------------------------------------------------------------- layout: put the board where there is free space */
function layout() {
  const W = innerWidth, H = innerHeight, m = 18, gap = 26, r = S.rect;
  const usableW = W - PANEL_W;
  let box = null;
  if (S.mode === "screen" && r) {
    const cands = [
      { x: r.x + r.width + gap, y: m + 30, w: usableW - (r.x + r.width + gap) - m, h: H - 2 * m - 30 },      // right
      { x: m, y: m + 30, w: r.x - gap - m, h: H - 2 * m - 30 },                                              // left
      { x: m, y: r.y + r.height + gap, w: usableW - 2 * m, h: H - (r.y + r.height + gap) - m },             // below
      { x: m, y: m + 30, w: usableW - 2 * m, h: r.y - gap - m - 30 },                                        // above
    ].map(c => { const bw = Math.min(c.w, (c.h - 44) * 5 / 3, 980); return { ...c, bw, bh: bw * 3 / 5 + 44 }; })
      .filter(c => c.bw >= 360);
    cands.sort((a, b) => b.bw - a.bw);
    const c = cands[0];
    if (c) {
      // stay close to the selection: align with it where possible, never leave the free area
      const right = c.x > r.x + r.width, left = c.x + c.w < r.x;
      const x = right ? c.x : left ? c.x + c.w - c.bw : Math.min(Math.max(c.x, r.x), c.x + c.w - c.bw);
      const y = right || left ? Math.min(Math.max(c.y, r.y + r.height / 2 - c.bh / 2), c.y + c.h - c.bh) : c.y + (c.y > r.y ? 0 : c.h - c.bh);
      box = { x, y, w: c.bw, h: c.bh };
    }
  }
  if (!box) { // side-panel mode (or no room next to the selection): a solid workspace on the left part of the screen
    const bw = Math.min(usableW - 2 * m, (H - 2 * m - 44) * 5 / 3, 1100), bh = bw * 3 / 5 + 44;
    box = { x: m + Math.max(0, (usableW - 2 * m - bw) / 2), y: (H - bh) / 2, w: bw, h: bh };
    card.classList.add("solid");
  } else card.classList.toggle("solid", S.mode !== "screen");
  Object.assign(card.style, { left: box.x + "px", top: box.y + "px", width: box.w + "px", height: box.h + "px" });
  return box;
}

/* ---------------------------------------------------------------- selection frame, connector arrow, marks */
function drawFrame(box) {
  deco.replaceChildren();
  const r = S.rect; if (!r) return;
  deco.setAttribute("viewBox", `0 0 ${innerWidth} ${innerHeight}`);
  const frame = el("rect", { x: r.x - 6, y: r.y - 6, width: r.width + 12, height: r.height + 12, rx: 10, class: "selframe" });
  deco.appendChild(frame); drawIn(frame, 900);
  const covered = box && !(box.x >= r.x + r.width || box.x + box.w <= r.x || box.y >= r.y + r.height || box.y + box.h <= r.y);
  if (box && !covered) {
    const sx = box.x > r.x + r.width ? r.x + r.width + 8 : box.x + box.w < r.x ? r.x - 8 : r.x + r.width / 2;
    const sy = box.y > r.y + r.height ? r.y + r.height + 8 : box.y + box.h < r.y ? r.y - 8 : r.y + r.height / 2;
    const ex = box.x > r.x + r.width ? box.x - 6 : box.x + box.w < r.x ? box.x + box.w + 6 : box.x + box.w / 2;
    const ey = box.y > r.y + r.height ? box.y - 6 : box.y + box.h < r.y ? box.y + box.h + 6 : Math.max(box.y + 30, Math.min(box.y + box.h - 30, sy));
    const mx = (sx + ex) / 2, my = Math.min(sy, ey) - 30;
    const p = el("path", { d: `M${sx} ${sy} Q${mx} ${my} ${ex} ${ey}`, class: "connector" });
    deco.appendChild(p); drawIn(p, 700, 500);
    const a = Math.atan2(ey - my, ex - mx), s = 12;
    const head = el("path", { d: `M${ex} ${ey}L${ex - s * Math.cos(a - .45)} ${ey - s * Math.sin(a - .45)}L${ex - s * Math.cos(a + .45)} ${ey - s * Math.sin(a + .45)}Z`, class: "connector-head" });
    head.style.opacity = 0; head.style.transition = "opacity .3s 1.1s"; deco.appendChild(head); requestAnimationFrame(() => { head.style.opacity = 1; });
  }
  S.marksShown = new Set();
}

function drawMarks(upto, animate) {
  const r = S.rect, L = S.lesson; if (!r || !L) return;
  (L.marks || []).forEach((m, i) => {
    if (m.step > upto || S.marksShown.has(i)) return;
    S.marksShown.add(i);
    const [fx, fy, fw, fh] = m.box, x = r.x + fx * r.width, y = r.y + fy * r.height, w = fw * r.width, h = fh * r.height;
    const g = el("g", { class: "mark" });
    let shape;
    if (m.style === "underline") shape = el("path", { d: `M${x} ${y + h + 3} Q${x + w / 2} ${y + h + 8} ${x + w} ${y + h + 2}`, class: "markline" });
    else if (m.style === "circle") shape = el("ellipse", { cx: x + w / 2, cy: y + h / 2, rx: w / 2 + 10, ry: h / 2 + 8, class: "markline" });
    else shape = el("rect", { x: x - 4, y: y - 3, width: w + 8, height: h + 6, rx: 6, class: "markline" });
    const fill = el("rect", { x: x - 4, y: y - 3, width: w + 8, height: h + 6, rx: 6, class: "markfill" });
    g.append(fill, shape);
    if (m.label) {
      const ly = y - 12 < 14 ? y + h + 24 : y - 10;
      const t = el("text", { x: x, y: ly, class: "marklabel" }); t.textContent = m.label;
      const bgr = el("rect", { class: "marklabel-bg" });
      g.append(bgr, t);
      requestAnimationFrame(() => { try { const b = t.getBBox(); Object.entries({ x: b.x - 6, y: b.y - 3, width: b.width + 12, height: b.height + 6, rx: 6 }).forEach(([k, v]) => bgr.setAttribute(k, v)); } catch { /* ignore */ } });
    }
    deco.appendChild(g);
    if (animate) drawIn(shape, 650, i * 120);
  });
}

/* ---------------------------------------------------------------- commands from the panel */
const handlers = {
  async setup({ rect, mode }) {
    S.rect = rect; S.mode = mode || S.mode; S.lesson = null; S.step = -1;
    board.clear(); cardHead.textContent = ""; card.classList.add("hidden");
    drawFrame(null);
    return { ok: true };
  },
  async lesson({ lesson }) {
    S.lesson = lesson; S.step = -1;
    const box = layout();
    cardHead.textContent = lesson.title || "";
    card.classList.remove("hidden");
    drawFrame(box);
    return { ok: true };
  },
  async step({ index, animate = true }) {
    if (!S.lesson) return { ok: false };
    const back = index < S.step;
    S.step = index;
    if (back) { S.marksShown = new Set(); deco.querySelectorAll(".mark").forEach(n => n.remove()); }
    drawMarks(index, animate && !back);
    await board.show(S.lesson.steps, index, S.lesson.env || {}, animate);
    return { ok: true };
  },
  async mode({ mode }) {
    S.mode = mode;
    if (!S.lesson) return { ok: true };
    const box = layout(); drawFrame(box); drawMarks(S.step, false);
    await board.show(S.lesson.steps, Math.max(0, S.step), S.lesson.env || {}, false);
    return { ok: true };
  },
  async clear() { board.clear(); deco.querySelectorAll(".mark").forEach(n => n.remove()); S.marksShown = new Set(); return { ok: true }; },
  async hideBoard() { card.classList.add("hidden"); deco.replaceChildren(); return { ok: true }; },
};

if (window.desktop) {
  window.desktop.onOverlayCmd(async ({ id, cmd }) => {
    let result;
    try { result = await (handlers[cmd.type] || (async () => ({ ok: false, error: "unknown" })))(cmd); }
    catch (e) { result = { ok: false, error: String(e) }; }
    window.desktop.overlayReply(id, result);
  });
  window.desktop.overlayReady();
}
window.__overlay = handlers; // used by the browser test
