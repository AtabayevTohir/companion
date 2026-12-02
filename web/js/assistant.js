/* Screen Assistant: the learner shares a screenshot (only when they choose to), asks a question,
   and gets an answer with numbered pointers on the screenshot plus step-by-step guidance. Advice only: it never clicks or types. */
import { api, h, icon, toast, mdNode, demoBadge, subjectChip, fill } from "./util.js";
import { askAnywhere, dictate } from "./app.js";
import { say, stop, canListen } from "./voice.js";

const A = { img: null, mime: "image/png", sample: false, result: null, active: null };

export async function renderAssistant(view) {
  stop();
  const stageBox = h("div.as-stage");
  const side = h("div.as-side");
  fill(view, h("div.page-head", h("div", h("h1", "AI Assistant"), h("p.muted", "Share a screenshot of what you're working on and ask about it. I'll point to the right places and guide you step by step."))),
    h("div.assistant", stageBox, side));
  A.stageBox = stageBox; A.side = side;
  document.onpaste = e => { if (!document.contains(stageBox)) return; const f = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith("image/")); if (f) loadFile(f); };
  if (A.img) { showImage(); if (A.result) showResult(A.result); else askPanel(); } else permissionPanel();
}

function permissionPanel() {
  const file = h("input.hidden", { type: "file", accept: "image/png,image/jpeg,image/webp", onchange: () => file.files[0] && loadFile(file.files[0]) });
  fill(A.stageBox, h("div.share-card",
    h("div.share-ic", icon("assistant", 30)),
    h("h3", "Show me your screen"),
    h("p.muted", "Nothing is captured until you choose. When you share, your browser asks which window or screen to use, I take one still image, and screen sharing stops immediately."),
    h("div.actions.center",
      h("button.btn.primary", { onclick: capture }, icon("camera", 16), "Capture my screen"),
      h("button.btn", { onclick: () => file.click() }, icon("upload", 16), "Upload a screenshot"), file,
      h("button.btn.ghost", { onclick: () => { A.sample = true; A.img = "/static/img/sample-screen.svg"; A.result = null; showImage(); askPanel("Why does my program crash?"); } }, icon("eye", 16), "Try a sample")),
    h("p.tiny.muted", "Tip: you can also paste a screenshot with Ctrl/⌘ + V.")));
  fill(A.side, h("div.card.privacy", h("h4", icon("shield", 16), " What happens to your screenshot"),
    h("ul.tiny", h("li", "It is sent once to the AI provider to answer your question."), h("li", "It is not saved on our server or in your history."),
      h("li", "Crop out anything private before asking."), h("li", "The assistant gives advice only: it cannot click, type or change anything on your computer."))));
}

async function capture() {
  if (!navigator.mediaDevices?.getDisplayMedia) return toast("Screen capture isn't supported here. Upload a screenshot instead.", "warn");
  let stream;
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }); }
  catch { return toast("Screen sharing was cancelled. Nothing was captured.", "info"); }
  try {
    const v = h("video", { muted: true, playsinline: true }); v.srcObject = stream; await v.play();
    await new Promise(r => setTimeout(r, 250));
    const c = h("canvas"); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext("2d").drawImage(v, 0, 0);
    A.img = c.toDataURL("image/png"); A.mime = "image/png"; A.sample = false; A.result = null;
  } finally { stream.getTracks().forEach(t => t.stop()); }
  showImage(); askPanel();
}

function loadFile(f) {
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return toast("Please use a PNG, JPG or WEBP image.", "warn");
  if (f.size > 8 * 1024 * 1024) return toast("Image must be under 8 MB.", "warn");
  const r = new FileReader();
  r.onload = () => { A.img = r.result; A.mime = f.type; A.sample = false; A.result = null; showImage(); askPanel(); };
  r.readAsDataURL(f);
}

function showImage() {
  const img = h("img.shot", { src: A.img, alt: "Your screenshot" });
  const overlay = h("div.overlay");
  const pointer = h("div.pointer.hidden", icon("pointer", 30));
  const wrap = h("div.shot-wrap", img, overlay, pointer);
  const tools = h("div.shot-tools",
    !A.sample ? h("button.btn.sm", { onclick: () => cropMode(wrap, img) }, icon("crop", 14), "Crop") : null,
    h("button.btn.sm.ghost", { onclick: () => { A.img = null; A.result = null; A.sample = false; permissionPanel(); } }, icon("trash", 14), "Discard"),
    A.sample ? h("span.badge.demo", "Sample screenshot") : null);
  fill(A.stageBox, wrap, tools);
  Object.assign(A, { overlay, pointer, wrap });
}

function cropMode(wrap, img) {
  const sel = h("div.crop-sel"); let start = null;
  const done = h("button.btn.sm.primary", { onclick: apply }, "Apply crop");
  const cancel = h("button.btn.sm", { onclick: () => { wrap.classList.remove("cropping"); sel.remove(); done.remove(); cancel.remove(); } }, "Cancel");
  wrap.classList.add("cropping"); wrap.append(sel); A.stageBox.querySelector(".shot-tools").append(done, cancel);
  wrap.onpointerdown = e => { const r = wrap.getBoundingClientRect(); start = [e.clientX - r.left, e.clientY - r.top]; Object.assign(sel.style, { left: start[0] + "px", top: start[1] + "px", width: 0, height: 0 }); wrap.setPointerCapture(e.pointerId); };
  wrap.onpointermove = e => { if (!start) return; const r = wrap.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; Object.assign(sel.style, { left: Math.min(x, start[0]) + "px", top: Math.min(y, start[1]) + "px", width: Math.abs(x - start[0]) + "px", height: Math.abs(y - start[1]) + "px" }); };
  wrap.onpointerup = () => { start = null; };
  function apply() {
    const r = wrap.getBoundingClientRect(), s = sel.getBoundingClientRect();
    if (s.width < 20 || s.height < 20) return toast("Drag over the part you want to keep.");
    const k = img.naturalWidth / r.width, c = h("canvas");
    c.width = s.width * k; c.height = s.height * k;
    c.getContext("2d").drawImage(img, (s.left - r.left) * k, (s.top - r.top) * k, c.width, c.height, 0, 0, c.width, c.height);
    A.img = c.toDataURL("image/png"); A.mime = "image/png"; wrap.onpointerdown = wrap.onpointermove = wrap.onpointerup = null;
    showImage(); askPanel();
  }
}

function askPanel(prefill = "") {
  const q = h("textarea", { rows: 3, placeholder: "What do you need help with? e.g. \"Why is this formula wrong?\", \"Where do I change the margins?\"", maxlength: 2000 }, prefill);
  q.value = prefill;
  const mic = h("button.iconbtn", { type: "button", title: "Speak", onclick: () => dictate(q, mic) }, icon("mic"));
  if (!canListen()) mic.classList.add("hidden");
  const go = h("button.btn.primary.wide", { onclick: () => ask(q.value, go) }, icon("spark", 16), "Get guidance");
  fill(A.side, h("div.card", h("h4", "Your question"), q, h("div.row", mic, h("span.grow")), go,
    h("p.tiny.muted", A.sample ? "This sample works without an AI key." : "Your screenshot is sent to the AI provider for this question only and isn't stored.")));
  q.focus();
}

async function ask(question, btn) {
  btn.disabled = true; fill(btn, h("span.spinner"), "Looking at your screen…");
  try {
    const body = A.sample ? { sample: true, question } : { image: A.img.split(",")[1], mime: A.mime, question };
    A.result = await api("/api/assistant", { body });
    A.result.question = question;
    showResult(A.result);
  } catch (e) { toast(e.message, "error"); btn.disabled = false; fill(btn, icon("spark", 16), "Get guidance"); }
}

function showResult(r) {
  fill(A.overlay, ...r.targets.map((t, i) => {
    const [x, y, w, hh] = t.box;
    return h("button.target", { style: { left: x * 100 + "%", top: y * 100 + "%", width: w * 100 + "%", height: hh * 100 + "%" }, title: t.label, onclick: () => point(i) }, h("span.tnum", String(i + 1)), h("span.tlabel", t.label));
  }));
  const steps = r.steps.map((s, i) => h("li.gstep", { onclick: () => { if (s.target !== null) point(s.target); markStep(i); say(s.text); } },
    h("span.gnum", String(i + 1)), h("span.grow", s.text), s.target !== null ? h("span.gptr", { title: `Pointer ${s.target + 1} on the screenshot` }, icon("pointer", 12), String(s.target + 1)) : null));
  A.steps = steps;
  fill(A.side, h("div.card.result",
    h("div.answer-head", subjectChip(r.subject), r.demo ? demoBadge(true, "Demo response") : null),
    h("p.tiny.muted", "I see: " + (r.app || "your screen")),
    mdNode(r.answer),
    r.caution ? h("div.caution", icon("info", 15), " ", r.caution) : null,
    steps.length ? h("div", h("h4", "Do this"), h("ol.guide", ...steps)) : null,
    h("div.advice", icon("shield", 14), " Advice only: I can't click or type for you. Follow the steps yourself."),
    h("div.actions",
      steps.length ? h("button.btn.sm.primary", { onclick: walk }, icon("play", 14), "Guide me") : null,
      r.teach ? h("button.btn.sm", { onclick: () => askAnywhere(`Teach me ${r.teach}`) }, icon("tutor", 14), `Learn: ${r.teach}`) : null,
      h("button.btn.sm", { onclick: () => askPanel(r.question || "") }, "Ask another question"))));
  if (r.targets.length) point(r.steps[0]?.target ?? 0, false);
}

function markStep(i) { A.steps?.forEach((s, k) => s.classList.toggle("on", k === i)); }
function point(i, flash = true) {
  const t = A.result?.targets[i]; if (!t) return;
  const [x, y, w, hh] = t.box;
  A.pointer.classList.remove("hidden");
  Object.assign(A.pointer.style, { left: (x + w / 2) * 100 + "%", top: (y + hh) * 100 + "%" });
  A.overlay.querySelectorAll(".target").forEach((b, k) => b.classList.toggle("on", k === i));
  if (flash) A.overlay.children[i]?.animate([{ transform: "scale(1.04)" }, { transform: "scale(1)" }], { duration: 400 });
}
async function walk() {
  const r = A.result;
  for (let i = 0; i < r.steps.length; i++) {
    if (!document.contains(A.overlay)) return;
    markStep(i); if (r.steps[i].target !== null) point(r.steps[i].target);
    await say(r.steps[i].text);
    await new Promise(res => setTimeout(res, 900));
  }
}
