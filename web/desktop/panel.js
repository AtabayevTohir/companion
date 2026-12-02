/* Floating tutor panel (desktop app). Uses the SAME backend tutor as the website (/api/ask, /api/check),
   so lessons and conversations appear in the website's history too. It drives the drawing overlay through window.desktop. */
import { api, h, icon, md, mdNode, fmt, toast, fill } from "../js/util.js";
import { say, stop, voice, setNeural } from "../js/voice.js";
import { createMascot, MASCOT } from "./mascot.js";

const D = window.desktop || {
  // browser preview without Electron: no-op bridge so the page can still be opened and tested
  payload: async () => window.__testPayload || null, overlay: async (c) => (window.__overlay?.[c.type] ? window.__overlay[c.type](c) : { ok: true }),
  selectRegion: async () => toast("Region selection works in the Mac app."), close: async () => {}, minimize: async () => {}, openDashboard: async (h) => { location.href = "/" + (h || ""); },
  config: async () => ({ pretty: "⌥ Space", mode: "screen" }), onNewSelection: () => {},
};
const P = { payload: null, lesson: null, lessonId: null, conv: null, step: 0, playing: false, tok: 0, level: "", mode: "screen", minimized: false, busy: false };
const mascot = createMascot(54);
voice.onTalk = on => { if (on) mascot.set("teaching"); else if (!P.busy) mascot.set("idle"); };

/* ---------------------------------------------------------------- UI */
const title = h("div.p-title", "Ready when you are");
const status = h("div.p-status", "");
const thumb = h("img.p-thumb.hidden", { alt: "Your selection", title: "Click to enlarge", onclick: () => thumb.classList.toggle("big") });
const body = h("div.p-body");
const counter = h("span.p-counter");
const playBtn = h("button.p-icon.p-play", { title: "Play / pause", onclick: () => P.playing ? pause() : play() }, icon("play", 18));
const voiceBtn = h("button.p-icon", { title: "Voice on/off", onclick: () => { voice.enabled = !voice.enabled; fill(voiceBtn, icon(voice.enabled ? "volume" : "mute", 17)); if (!voice.enabled) stop(); } }, icon("volume", 17));
const modeBtn = h("button.p-chip", { title: "Draw next to the selection, or in a side workspace", onclick: toggleMode }, "");
const level = h("select.p-level", { title: "Explanation level", onchange: () => { P.level = level.value; } },
  ...[["", "Auto level"], ["beginner", "Beginner"], ["intermediate", "Intermediate"], ["advanced", "Advanced"]].map(([v, l]) => h("option", { value: v }, l)));
const input = h("input.p-input", { placeholder: "Ask a follow-up… e.g. Why did you do this?", maxlength: 1000, onfocus: () => mascot.set("listening"), onblur: () => mascot.set("idle"),
  onkeydown: e => { if (e.key === "Enter" && input.value.trim()) { const q = input.value.trim(); input.value = ""; followUp(q); } } });
const chips = h("div.p-chips",
  ...[["Why this step?", () => followUp(`Why did you do step ${P.step + 1}? Explain the reasoning.`)],
    ["Simpler", () => followUp("", "simpler")], ["Another example", () => followUp("", "example")],
    ["In Uzbek", () => followUp("Explain this again in Uzbek (Latin script).", null, "uz")], ["Similar exercise", () => followUp("Give me a similar exercise to try, with a check question.")]]
    .map(([l, fn]) => h("button.p-chip", { onclick: fn }, l)));

const panel = h("div.panel",
  h("header.p-head", mascot.el, h("div.p-titles", title, status),
    h("button.p-icon.nodrag", { title: "Minimize", onclick: () => setMin(true) }, h("span.p-minus", "–")),
    h("button.p-icon.nodrag", { title: "Close", onclick: closeTutor }, icon("x", 16))),
  thumb, body,
  h("div.p-controls", h("button.p-icon", { title: "Previous step", onclick: () => goStep(P.step - 1) }, icon("prev", 16)), playBtn,
    h("button.p-icon", { title: "Next step", onclick: () => goStep(P.step + 1) }, icon("next", 16)), counter, h("span.grow"), voiceBtn,
    h("button.p-icon", { title: "Clear drawings", onclick: () => D.overlay({ type: "clear" }) }, icon("trash", 16))),
  h("div.p-row", modeBtn, level, h("span.grow"), h("button.p-chip", { title: "Select another part of the screen", onclick: () => D.selectRegion() }, icon("crop", 13), " New")),
  chips,
  h("div.p-ask", input, h("button.p-send", { title: "Ask", onclick: () => { const q = input.value.trim(); if (q) { input.value = ""; followUp(q); } } }, icon("send", 15))));
const bubble = h("button.bubble.hidden", { title: "Open tutor", onclick: () => setMin(false) });
document.body.append(panel, bubble);

function setStatus(t) { status.textContent = t; }
function setMin(v) {
  P.minimized = v; D.minimize(v);
  panel.classList.toggle("hidden", v); bubble.classList.toggle("hidden", !v);
  if (v) bubble.appendChild(mascot.el); else panel.querySelector(".p-head").prepend(mascot.el);
}
async function closeTutor() { pause(); await D.close(); }
async function toggleMode() {
  P.mode = P.mode === "screen" ? "panel" : "screen";
  modeBtn.textContent = P.mode === "screen" ? "✎ On screen" : "▣ Side panel";
  await D.overlay({ type: "mode", mode: P.mode });
}

/* ---------------------------------------------------------------- sign-in (shared account with the website) */
async function ensureSignedIn() {
  try { const me = await api("/api/auth/me", { noAuthRedirect: true }); voice.lang = me.profile.language || "en"; voice.enabled = me.profile.voice !== false; setNeural(me.status.neural_tts); return true; }
  catch {
    mascot.set("confused");
    fill(body, h("div.p-card", h("strong", "Sign in to start"), h("p", "The desktop tutor uses your website account, so lessons appear in your history."),
      h("div.p-actions", h("button.p-btn.primary", { onclick: async () => { await api("/api/auth/demo", { method: "POST", noAuthRedirect: true }); boot(); } }, "Use demo account"),
        h("button.p-btn", { onclick: () => D.openDashboard("") }, "Sign in in the app"))));
    return false;
  }
}

/* ---------------------------------------------------------------- explain a selection */
async function startFromPayload() {
  const p = await D.payload();
  if (!p) { fill(body, h("div.p-card", h("strong", "Select something to explain"), h("p", "Press the shortcut, then drag over any question, code, chart or text on your screen."), h("button.p-btn.primary", { onclick: () => D.selectRegion() }, "Select a region"))); return; }
  P.payload = p; P.conv = null; P.lesson = null;
  P.mode = p.mode || "screen";
  modeBtn.textContent = P.mode === "screen" ? "✎ On screen" : "▣ Side panel";
  thumb.src = "data:image/png;base64," + p.image; thumb.classList.remove("hidden", "big");
  await D.overlay({ type: "setup", rect: p.rect, mode: P.mode });
  await ask("Explain what I selected on my screen, step by step.", null, true);
}

async function ask(question, action, isFirst = false, lang = null) {
  if (P.busy) return;
  P.busy = true; pause();
  mascot.set("thinking"); title.textContent = isFirst ? "Reading your selection…" : "Thinking…"; setStatus("");
  fill(body, h("div.p-thinking", h("span.spinner"), isFirst ? "Working out the subject and the best way to explain it…" : "Preparing the explanation…"));
  try {
    const d = await api("/api/ask", { body: { question, action: action || null, conv_id: P.conv, level: P.level || null, mode: "desktop",
      files: [{ name: "selection.png", mime: "image/png", data: P.payload.image }] } });
    P.conv = d.conv_id; P.lesson = d.lesson; P.lessonId = d.lesson_id;
    if (lang) voice.lang = lang;
    title.textContent = d.lesson.title;
    setStatus(`${d.lesson.subject} · ${d.lesson.topic}${d.lesson.demo ? " · demo" : ""}`);
    await D.overlay({ type: "lesson", lesson: d.lesson });
    P.busy = false;
    play(0);
  } catch (e) {
    P.busy = false;
    mascot.set("error");
    title.textContent = "Couldn't explain that";
    fill(body, h("div.p-card.err", h("p", e.message), h("div.p-actions", h("button.p-btn.primary", { onclick: () => ask(question, action, isFirst, lang) }, "Try again"), h("button.p-btn", { onclick: () => D.selectRegion() }, "Select again"))));
  }
}
function followUp(q, action = null, lang = null) {
  if (!P.payload) return toast("Select something on the screen first.");
  const ctx = P.lesson ? ` (We are on step ${P.step + 1} of the lesson "${P.lesson.title}": ${(P.lesson.steps[P.step]?.say || "").slice(0, 200)})` : "";
  ask(q ? q + ctx : "", action, false, lang);
}

/* ---------------------------------------------------------------- playback */
function setPlaying(on) { P.playing = on; fill(playBtn, icon(on ? "pause" : "play", 18)); }
function pause() { P.tok++; setPlaying(false); stop(); }
function play(from) { if (!P.lesson) return; pause(); if (from !== undefined) P.step = from; setPlaying(true); run(P.tok); }
function goStep(i) { if (!P.lesson) return; pause(); i = Math.max(0, Math.min(P.lesson.steps.length - 1, i)); showStep(i, false); }

async function run(tok) {
  const L = P.lesson;
  while (tok === P.tok && P.playing) {
    await showStep(P.step, true);
    if (tok !== P.tok || !P.playing) return;
    if (L.steps[P.step].check) { setPlaying(false); return; }
    if (P.step >= L.steps.length - 1) { setPlaying(false); done(); return; }
    P.step++;
  }
}
async function showStep(i, speak) {
  const L = P.lesson, st = L.steps[i] || {};
  P.step = i;
  counter.textContent = `${i + 1} / ${L.steps.length}`;
  renderStep(st, i);
  const tok = P.tok;
  await Promise.all([D.overlay({ type: "step", index: i, animate: true }), speak ? say(st.say) : null]);
  if (speak && tok === P.tok) await new Promise(r => setTimeout(r, 300));
}
function renderStep(st, i) {
  const kids = [];
  if (i === 0 && P.lesson.summary) kids.push(mdNode(P.lesson.summary, "md p-summary"));
  if (st.say) kids.push(h("p.p-say", "🔊 " + st.say));
  if (st.text && st.text !== st.say) kids.push(mdNode(st.text, "md"));
  if (st.calcs?.length) kids.push(h("div.p-calcs", ...st.calcs.map(c => h("div", h("code", `${c.sym} = ${c.expr}`), h("strong", ` = ${fmt(c.value)} ${c.unit || ""}`), c.status === "fixed" ? h("span.p-fixed", " ✎ corrected") : null))));
  if (st.check) kids.push(checkCard(st.check, i));
  if (P.lesson.answer && i === P.lesson.steps.length - 1) kids.push(h("div.p-answer", "✓ " + P.lesson.answer));
  fill(body, ...kids);
  body.scrollTop = 0;
}
function checkCard(c, idx) {
  let attempts = 0, chosen = null;
  const fb = h("div.p-fb");
  const field = c.type === "choice"
    ? h("div.p-choices", ...c.choices.map((x, k) => h("button.p-choice", { onclick: e => { chosen = k; field.querySelectorAll(".p-choice").forEach(b => b.classList.remove("sel")); e.currentTarget.classList.add("sel"); } }, x)))
    : h("input.p-input", { placeholder: "Your answer" });
  const btn = h("button.p-btn.primary", { onclick: submit }, "Check");
  const actions = h("div.p-actions", btn);
  async function submit() {
    const ans = c.type === "choice" ? chosen : field.value.trim();
    if (ans === null || ans === "") return;
    attempts++;
    const r = await api("/api/check", { body: { lesson_id: P.lessonId, step: idx, answer: ans, attempt: attempts } });
    if (r.correct) { mascot.set("happy", 2500); fb.className = "p-fb ok"; fb.textContent = "Correct! " + (r.why || ""); say("Correct! " + (r.why || "")); next(); }
    else {
      mascot.set("confused", 2500); fb.className = "p-fb bad"; fb.textContent = "Not quite. " + (r.hint ? "Hint: " + r.hint : ""); say("Not quite. " + (r.hint || ""));
      btn.textContent = "Try again";
      if (!actions.querySelector(".reveal")) actions.append(h("button.p-btn.reveal", { onclick: async () => {
        const r2 = await api("/api/check", { body: { lesson_id: P.lessonId, step: idx, reveal: true, attempt: attempts + 1 } });
        fb.className = "p-fb info"; fb.textContent = `Answer: ${r2.answer}. ${r2.why || ""}`; next();
      } }, "Show answer"));
    }
  }
  function next() { fill(actions, P.step < P.lesson.steps.length - 1 ? h("button.p-btn.primary", { onclick: () => play(P.step + 1) }, "Continue →") : h("button.p-btn", { onclick: done }, "Finish")); }
  return h("div.p-check", h("div.p-check-label", "Your turn"), h("p.p-q", c.q), field, actions, fb);
}
function done() {
  mascot.set("celebrating", 3500);
  body.append(h("div.p-card", h("strong", "Done! What next?"),
    h("div.p-actions", h("button.p-btn", { onclick: () => followUp("Give me a similar exercise to try, with a check question.") }, "Similar exercise"),
      h("button.p-btn", { onclick: () => D.openDashboard(P.conv ? `#/tutor/c/${P.conv}` : "#/tutor") }, "Open in dashboard"),
      h("button.p-btn", { onclick: () => D.selectRegion() }, "Explain something else"))));
}

/* ---------------------------------------------------------------- boot */
async function boot() {
  const cfg = await D.config().catch(() => ({}));
  P.mode = cfg.mode || "screen";
  modeBtn.textContent = P.mode === "screen" ? "✎ On screen" : "▣ Side panel";
  if (await ensureSignedIn()) startFromPayload();
}
D.onNewSelection(() => { setMin(false); startFromPayload(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && document.activeElement !== input) pause(); });
boot();
export { MASCOT, md };
