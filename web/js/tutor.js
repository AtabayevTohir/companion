/* AI Tutor workspace: conversation + animated whiteboard + voice + checks + quizzes, for any subject. */
import { api, h, $, icon, toast, md, mdNode, fileToBase64, subjectChip, demoBadge, timeAgo, fmt, esc, fill } from "./util.js";
import { Board } from "./board.js";
import { say, stop, voice } from "./voice.js";
import { S, go, dictate } from "./app.js";
import { canListen } from "./voice.js";

const T = { conv: null, lesson: null, lessonId: null, step: 0, playing: false, busy: false, attach: [], level: "", el: {}, board: null, run: 0 };
export const currentTopic = () => T.lesson ? { subject: T.lesson.subject, topic: T.lesson.topic } : {};

export async function renderTutor(view, rest) {
  stop();
  T.run++;
  const [kind, id] = rest;
  T.conv = null; T.lesson = null; T.lessonId = null; T.attach = [];
  const thread = h("div.thread", { "aria-live": "polite" });
  const input = h("textarea#tq", { rows: 2, placeholder: "Ask anything: a concept, a problem, code, a topic to learn…", maxlength: 6000, onkeydown: e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } } });
  const chips = h("div.attach-chips");
  const file = h("input.hidden", { type: "file", accept: ".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv,.json", onchange: () => { if (file.files[0]) upload(file.files[0]); file.value = ""; } });
  const level = h("select.level", { "aria-label": "Explanation level", onchange: () => { T.level = level.value; } },
    ...[["", "Auto level"], ["beginner", "Beginner"], ["intermediate", "Intermediate"], ["advanced", "Advanced"]].map(([v, l]) => h("option", { value: v }, l)));
  level.value = T.level;
  const mic = h("button.iconbtn", { type: "button", title: "Speak", "aria-label": "Speak your question", onclick: () => dictate(input, mic) }, icon("mic"));
  if (!canListen()) mic.classList.add("hidden");
  const composer = h("form.composer", { onsubmit: e => { e.preventDefault(); send(); } }, chips, input,
    h("div.composer-row", h("button.iconbtn", { type: "button", title: "Attach a PDF, image or text file", "aria-label": "Attach file", onclick: () => file.click() }, icon("clip")), file, level, mic,
      h("span.grow"), h("button.btn.primary", { type: "submit" }, icon("send", 16), "Ask")));
  function send() { const v = input.value.trim(); if (!v && !T.attach.length) return input.focus(); input.value = ""; tutorAsk(v); }

  const host = h("div.board-host");
  T.board = new Board(host);
  const caption = h("div.caption", { "aria-live": "polite" });
  const counter = h("span.counter");
  const playBtn = h("button.iconbtn.big", { title: "Play / pause", "aria-label": "Play or pause", onclick: () => T.playing ? pause() : play() }, icon("play"));
  const voiceBtn = h("button.iconbtn", { title: "Voice on/off", "aria-label": "Toggle voice", onclick: () => { voice.enabled = !voice.enabled; fill(voiceBtn, icon(voice.enabled ? "volume" : "mute")); if (!voice.enabled) stop(); } }, icon(voice.enabled ? "volume" : "mute"));
  const controls = h("div.player",
    h("button.iconbtn", { title: "Previous step", "aria-label": "Previous step", onclick: () => goStep(T.step - 1) }, icon("prev")), playBtn,
    h("button.iconbtn", { title: "Next step", "aria-label": "Next step", onclick: () => goStep(T.step + 1) }, icon("next")), counter, h("span.grow"), voiceBtn);
  const steppanel = h("div.steppanel");
  const boardTitle = h("div.board-title");
  const stage = h("section.stage", boardTitle, h("div.board-frame", host, h("div.board-empty", h("div", icon("spark", 28)), h("p", "Ask a question and I'll explain it here, step by step, with visuals."))), caption, controls, steppanel);

  const histList = h("div.hist-list");
  const hist = h("aside.history", h("div.hist-head", h("strong", "Conversations"), h("button.btn.sm", { onclick: () => go("#/tutor") }, icon("plus", 14), "New")), histList);
  const chat = h("section.chatcol", h("div.chat-head", h("button.btn.sm.ghost", { onclick: () => hist.classList.toggle("open") }, icon("chat", 15), "History"), h("span.grow"), h("span.muted.tiny", "Shift+Enter for a new line")), thread, composer);

  fill(view, h("div.tutor", hist, stage, chat));
  Object.assign(T.el, { thread, input, chips, host, caption, counter, playBtn, steppanel, stage, boardTitle, histList, view, hist });
  loadHistory();

  if (kind === "c" && id) await openConversation(+id);
  else if (kind === "l" && id) await openLesson(+id);
  else thread.appendChild(welcome());
  const pending = sessionStorage.getItem("pendingAsk");
  const pendingQuiz = sessionStorage.getItem("pendingQuiz");
  if (pending) { sessionStorage.removeItem("pendingAsk"); const p = JSON.parse(pending); tutorAsk(p.question, p); }
  else if (pendingQuiz) { sessionStorage.removeItem("pendingQuiz"); const p = JSON.parse(pendingQuiz); thread.querySelector(".welcome")?.remove(); startQuiz(p.topic, p.subject); }
  else if (!id) input.focus();
}

function scrollThread(node, toTop = false) {
  const t = T.el.thread; if (!t || !node) return;
  t.scrollTo({ top: toTop ? node.offsetTop - t.offsetTop - 8 : t.scrollHeight, behavior: "smooth" });
}

function welcome() {
  const ex = ["Explain recursion in Python", "Teach me supply and demand", "How does photosynthesis work?", "Solve x^2 - x - 6 = 0", "Give me an overview of World War II", "When do I use the present perfect?", "How does a neural network learn?"];
  return h("div.welcome", h("h2", `Hi${S.profile.name ? ", " + S.profile.name.split(" ")[0] : ""}! What shall we learn?`),
    h("p.muted", "Ask about any subject. I'll answer directly when that's enough, or teach it step by step on the whiteboard with a quick check of your understanding."),
    S.status.mock ? h("p.note", icon("info", 15), " Demo mode: only these sample topics have real answers until a free AI key is added (Settings → AI provider).") : null,
    h("div.suggest", ...ex.map(q => h("button.chipbtn", { onclick: () => tutorAsk(q) }, q))));
}

async function loadHistory() {
  try {
    const rows = await api("/api/conversations");
    fill(T.el.histList, ...(rows.length ? rows.map(c => h("a.hist-item" + (T.conv === c.id ? ".active" : ""), { href: `#/tutor/c/${c.id}` },
      h("span.hist-title", c.title || "Conversation"), h("span.tiny.muted", `${c.subject || ""} · ${timeAgo(c.updated_at)}`), c.demo ? demoBadge(true, "demo") : null)) : [h("p.muted.tiny", "No conversations yet.")]));
  } catch { /* shown elsewhere */ }
}

async function upload(f) {
  if (f.size > 8 * 1024 * 1024) return toast("Files must be under 8 MB.", "warn");
  const fd = new FormData(); fd.append("file", f);
  try {
    const d = await api("/api/documents", { form: fd });
    T.attach.push(d); renderChips(); toast(`${d.name} attached. It's also saved in your Library.`, "ok");
  } catch (e) { toast(e.message, "error"); }
}
function renderChips() {
  fill(T.el.chips, ...T.attach.map((d, i) => h("span.attach", icon("file", 14), d.name, h("button", { type: "button", "aria-label": "Remove attachment", onclick: () => { T.attach.splice(i, 1); renderChips(); } }, icon("x", 13)))));
}

/* ---------------------------------------------------------------- asking */
export async function tutorAsk(question, opts = {}) {
  if (T.busy) return toast("Still working on the last answer…");
  if (opts.doc) T.attach = [opts.doc];
  const thread = T.el.thread; if (!thread) return;
  thread.querySelector(".welcome")?.remove();
  const label = { simpler: "Explain it more simply", advanced: "Go deeper", example: "Show another example", quiz_feedback: "I got that wrong, explain it differently" }[opts.action] || question;
  thread.appendChild(h("div.msg.user", h("div.bubble", label || "(attached file)", T.attach.length ? h("div.tiny.muted", "📎 " + T.attach.map(d => d.name).join(", ")) : null)));
  const thinking = h("div.msg.ai", h("div.card.thinking", h("span.spinner"), h("span", opts.action ? "Re-explaining…" : "Thinking about the best way to explain this…")));
  thread.appendChild(thinking); scrollThread(thinking);
  T.busy = true;
  const run = T.run;
  try {
    const d = await api("/api/ask", { body: { question, conv_id: T.conv, action: opts.action || null, level: T.level || null, doc_ids: T.attach.map(x => x.id) } });
    if (run !== T.run) return;
    T.attach = []; renderChips();
    thinking.remove();
    const firstTime = !T.conv;
    T.conv = d.conv_id;
    if (firstTime) history.replaceState(null, "", `#/tutor/c/${d.conv_id}`);
    addAnswer(d.lesson, d.lesson_id, false, true);
    loadHistory();
  } catch (e) {
    fill(thinking, h("div.card.error", h("strong", "Couldn't answer. "), e.message, h("div", h("button.btn.sm", { onclick: () => { thinking.remove(); thread.lastChild?.remove(); tutorAsk(question, opts); } }, icon("refresh", 14), "Try again"))));
  } finally { T.busy = false; }
}

function addAnswer(lesson, lessonId, saved, autoplay) {
  const hasSteps = (lesson.steps || []).length > 0;
  const ver = lesson.verification || {};
  const saveBtn = h("button.btn.sm" + (saved ? ".on" : ""), { onclick: async () => {
    try { const r = await api(`/api/lessons/${lessonId}`, { method: "PUT", body: { saved: !saveBtn.classList.contains("on") } }); saveBtn.classList.toggle("on", r.saved); saveBtn.lastChild.textContent = r.saved ? "Saved" : "Save"; toast(r.saved ? "Saved to your Library." : "Removed from Library.", "ok"); } catch (e) { toast(e.message, "error"); }
  } }, icon("bookmark", 14), saved ? "Saved" : "Save");
  const card = h("div.card.answer",
    h("div.answer-head", subjectChip(lesson.subject), h("span.tiny.muted", `${lesson.topic} · ${lesson.level}`), lesson.demo ? demoBadge(true, "Demo response") : null),
    h("h3", lesson.title),
    mdNode(lesson.summary),
    lesson.answer ? h("div.final", icon("check", 15), " ", lesson.answer) : null,
    ver.total ? h("div.verify" + (ver.errors ? ".bad" : ""), icon("shield", 14), ver.fixed ? ` ${ver.total} calculations recomputed by the app; ${ver.fixed} AI mistake${ver.fixed > 1 ? "s" : ""} corrected.` : ver.errors ? ` ${ver.errors} calculation could not be verified.` : ` ${ver.total} calculation${ver.total > 1 ? "s" : ""} checked by the app.`) : null,
    h("div.actions",
      hasSteps ? h("button.btn.sm.primary", { onclick: () => { activate(lesson, lessonId, card); play(0); } }, icon("play", 14), "Teach me on the board") : null,
      h("button.btn.sm", { onclick: () => tutorAsk("", { action: "simpler" }) }, "Simpler"),
      h("button.btn.sm", { onclick: () => tutorAsk("", { action: "advanced" }) }, "More advanced"),
      h("button.btn.sm", { onclick: () => tutorAsk("", { action: "example" }) }, "Another example"),
      lesson.topic ? h("button.btn.sm", { onclick: () => startQuiz(lesson.topic, lesson.subject) }, icon("quiz", 14), "Quiz me") : null,
      saveBtn),
    lesson.followups?.length ? h("div.followups", h("span.tiny.muted", "Ask next:"), ...lesson.followups.map(f => h("button.chipbtn.sm", { onclick: () => tutorAsk(f) }, f))) : null);
  T.el.thread.appendChild(h("div.msg.ai", card));
  scrollThread(card, true);
  if (hasSteps) {
    activate(lesson, lessonId, card);
    if (autoplay && lesson.kind !== "answer") play(0); else showStep(lesson.kind === "answer" ? 0 : 0, false);
  }
}

function activate(lesson, lessonId, card) {
  pause();
  T.lesson = lesson; T.lessonId = lessonId; T.step = 0;
  T.el.thread.querySelectorAll(".answer.active").forEach(c => c.classList.remove("active"));
  card?.classList.add("active");
  T.el.stage.classList.add("has-lesson");
  fill(T.el.boardTitle, h("span", lesson.title), lesson.demo ? demoBadge(true, "Demo") : null);
}

/* ---------------------------------------------------------------- player */
function setPlaying(on) { T.playing = on; fill(T.el.playBtn, icon(on ? "pause" : "play")); }
function pause() { T.tok = (T.tok || 0) + 1; setPlaying(false); stop(); }
function play(from) { if (!T.lesson) return; pause(); if (from !== undefined) T.step = from; setPlaying(true); runSteps(T.tok); }
function goStep(i) { if (!T.lesson) return; pause(); showStep(Math.max(0, Math.min(T.lesson.steps.length - 1, i)), true); }

async function runSteps(tok) {
  const L = T.lesson;
  while (tok === T.tok && T.playing) {
    await showStep(T.step, true, true);
    if (tok !== T.tok || !T.playing) return;
    if (L.steps[T.step].check) { setPlaying(false); return; } // wait for the learner's answer
    if (T.step >= L.steps.length - 1) { setPlaying(false); finished(); return; }
    T.step++;
  }
}

async function showStep(i, animate, speak = false) {
  const L = T.lesson; if (!L) return;
  T.step = i;
  const st = L.steps[i] || {};
  T.el.counter.textContent = `Step ${i + 1} of ${L.steps.length}`;
  T.el.caption.textContent = st.say || "";
  T.el.caption.classList.toggle("hidden", !st.say);
  renderStepPanel(st, i);
  const tok = T.tok;
  await Promise.all([T.board.show(L.steps, i, L.env || {}, animate), speak ? say(st.say) : null]);
  if (speak && tok === T.tok) await new Promise(r => setTimeout(r, 350));
}

function renderStepPanel(st, i) {
  const kids = [];
  if (st.text) kids.push(mdNode(st.text, "md steptext"));
  if (st.notes?.length) kids.push(h("ul.notes", ...st.notes.map(n => h("li", n))));
  if (st.calcs?.length) kids.push(h("div.calcs", ...st.calcs.map(c => h("div.calc." + c.status, h("code", `${c.sym} = ${c.expr.replace(/\*/g, "·")}`), h("strong", ` = ${fmt(c.value)} ${c.unit || ""}`),
    c.status === "fixed" ? h("span.tiny", " ✎ corrected by the app") : c.status === "error" ? h("span.tiny", " ⚠ could not verify") : h("span.tiny.muted", " ✓ verified")))));
  if (st.check) kids.push(checkCard(st.check, i));
  fill(T.el.steppanel, ...kids);
}

function checkCard(c, stepIdx) {
  let attempts = 0, chosen = null;
  const fb = h("div.feedback", { role: "status" });
  const btns = h("div.check-actions");
  let field;
  if (c.type === "choice") {
    field = h("div.choices", ...c.choices.map((ch, k) => h("button.choice", { type: "button", onclick: e => { chosen = k; field.querySelectorAll(".choice").forEach(b => b.classList.remove("sel")); e.currentTarget.classList.add("sel"); } }, h("span.letter", "ABCDE"[k]), ch)));
  } else {
    field = h("div.inline-field", h("input", { placeholder: c.type === "number" ? "Your answer (a number or expression)" : "Your answer", onkeydown: e => { if (e.key === "Enter") submit(); } }), c.unit ? h("span.unit", c.unit) : null);
  }
  const submitBtn = h("button.btn.primary.sm", { onclick: () => submit() }, "Check");
  btns.append(submitBtn);
  async function submit() {
    const ans = c.type === "choice" ? chosen : field.querySelector("input").value.trim();
    if (ans === null || ans === "") return toast("Choose or type an answer first.");
    attempts++;
    submitBtn.disabled = true;
    try {
      const r = await api("/api/check", { body: { lesson_id: T.lessonId, step: stepIdx, answer: ans, attempt: attempts } });
      if (r.correct) {
        fb.className = "feedback ok"; fill(fb, icon("check", 16), h("strong", " Correct! "), r.why || "");
        say("Correct! " + (r.why || ""));
        finishCheck();
      } else {
        fb.className = "feedback bad"; fill(fb, h("strong", "Not quite. "), r.hint ? "Hint: " + r.hint : "Try again.");
        say("Not quite. " + (r.hint || ""));
        submitBtn.disabled = false; submitBtn.textContent = "Try again";
        if (!btns.querySelector(".reveal")) btns.append(
          h("button.btn.sm.reveal", { onclick: async () => {
            const r2 = await api("/api/check", { body: { lesson_id: T.lessonId, step: stepIdx, reveal: true, attempt: attempts + 1 } });
            fb.className = "feedback info"; fill(fb, h("strong", "Answer: "), r2.answer, r2.why ? h("div", r2.why) : null); finishCheck();
          } }, "Show answer"),
          h("button.btn.sm", { onclick: () => tutorAsk("", { action: "quiz_feedback" }) }, "Explain it differently"));
      }
    } catch (e) { toast(e.message, "error"); submitBtn.disabled = false; }
  }
  function finishCheck() {
    fill(btns, T.step < T.lesson.steps.length - 1 ? h("button.btn.primary.sm", { onclick: () => play(T.step + 1) }, "Continue", icon("arrow", 14)) : h("button.btn.sm", { onclick: finished }, "Finish"));
    field.querySelectorAll("button, input").forEach(x => { x.disabled = true; });
  }
  return h("div.check-card", h("div.check-label", icon("target", 15), " Check your understanding"), h("p.check-q", c.q), field, btns, fb);
}

function finished() {
  const L = T.lesson; if (!L) return;
  T.el.caption.classList.add("hidden");
  T.el.steppanel.append(h("div.done-card", h("strong", "Lesson complete."), " What next?",
    h("div.actions", L.topic ? h("button.btn.sm.primary", { onclick: () => startQuiz(L.topic, L.subject) }, icon("quiz", 14), "Take a short quiz") : null,
      ...(L.next_topics || []).map(t => h("button.chipbtn.sm", { onclick: () => tutorAsk("Explain " + t) }, t)))));
}

/* ---------------------------------------------------------------- quiz (graded on the server; answers never sent to the browser first) */
export async function startQuiz(topic, subject = "") {
  const thread = T.el.thread;
  const box = h("div.msg.ai", h("div.card.thinking", h("span.spinner"), `Writing a quiz on ${topic}…`));
  thread.appendChild(box); scrollThread(box);
  let q;
  try { q = await api("/api/quiz", { body: { topic, subject } }); } catch (e) { fill(box, h("div.card.error", e.message)); return; }
  const answers = q.questions.map(() => null);
  const items = q.questions.map((x, i) => {
    let f;
    if (x.type === "choice") f = h("div.choices", ...x.choices.map((c, k) => h("button.choice", { type: "button", onclick: e => { answers[i] = k; f.querySelectorAll(".choice").forEach(b => b.classList.remove("sel")); e.currentTarget.classList.add("sel"); } }, h("span.letter", "ABCDE"[k]), c)));
    else f = h("div.inline-field", h("input", { placeholder: "Your answer", oninput: e => { answers[i] = e.target.value; } }), x.unit ? h("span.unit", x.unit) : null);
    const hint = h("p.tiny.muted.hidden", "Hint: " + (x.hint || "—"));
    return h("li.qitem", h("p.check-q", x.q), f, x.hint ? h("button.linkbtn.tiny", { type: "button", onclick: () => hint.classList.toggle("hidden") }, "Show hint") : null, hint);
  });
  const submit = h("button.btn.primary", { onclick: async () => {
    if (answers.some(a => a === null || a === "") && !confirm("Some questions are unanswered. Submit anyway?")) return;
    submit.disabled = true;
    try {
      const r = await api(`/api/quiz/${q.id}/submit`, { body: { answers } });
      r.results.forEach((res, i) => {
        items[i].classList.add(res.correct ? "right" : "wrong");
        items[i].querySelectorAll("button, input").forEach(x => { x.disabled = true; });
        items[i].append(h("div.feedback." + (res.correct ? "ok" : "bad"), res.correct ? "✓ Correct. " : `✗ Correct answer: ${res.answer}. `, res.why || ""));
      });
      const m = r.mastery;
      submit.replaceWith(h("div.quiz-result", h("div.score", `${r.correct}/${r.total}`), h("div", h("strong", r.score >= 0.8 ? "Great work!" : r.score >= 0.5 ? "Good progress." : "Let's review this."),
        m ? h("p.tiny.muted", `Mastery of ${m.topic}: ${m.mastery !== null ? Math.round(m.mastery * 100) + "%" : "—"} (${m.status}, based on ${m.total} answers)`) : null,
        r.score < 0.8 ? h("button.btn.sm", { onclick: () => tutorAsk(`Explain ${q.topic} again, focusing on what I got wrong`) }, "Review the mistakes") : null)));
    } catch (e) { toast(e.message, "error"); submit.disabled = false; }
  } }, "Submit answers");
  fill(box, h("div.card.quiz", h("div.answer-head", icon("quiz", 16), h("strong", `Quiz: ${q.topic}`), q.demo ? demoBadge(true, "Demo quiz") : null),
    h("p.tiny.muted", "Your answers are checked on the server and count as evidence for your mastery."), h("ol.qlist", ...items), submit));
}

/* ---------------------------------------------------------------- loading saved work */
async function openConversation(id) {
  try {
    const c = await api(`/api/conversations/${id}`);
    T.conv = c.id;
    for (const t of c.turns) {
      if (t.role === "user") T.el.thread.appendChild(h("div.msg.user", h("div.bubble", t.text)));
      else addAnswer(t.lesson, t.lesson_id, t.saved, false);
    }
  } catch (e) { T.el.thread.appendChild(h("div.card.error", e.message)); }
}
async function openLesson(id) {
  try {
    const r = await api(`/api/lessons/${id}`);
    if (r.conv_id) { T.conv = r.conv_id; }
    addAnswer(r.lesson, r.id, r.saved, false);
  } catch (e) { T.el.thread.appendChild(h("div.card.error", e.message)); }
}
export { esc, md };
