/* Home dashboard, My Learning, Progress, Library and Settings. Every number shown comes from the learner's real activity
   (or from rows marked as demo data, which are labelled). */
import { api, h, icon, toast, subjectChip, demoBadge, timeAgo, mdNode, fill } from "./util.js";
import { bars, line, meter, ring, dots } from "./charts.js";
import { S, go, askAnywhere, applyTheme, updateMode } from "./app.js";
import { Board } from "./board.js";
import { voice } from "./voice.js";

const pct = v => v === null || v === undefined ? "—" : Math.round(v * 100) + "%";
const daysLeft = d => { if (!d) return null; const n = Math.ceil((new Date(d + "T23:59:59") - new Date()) / 86400000); return n; };
const STATUS = { mastered: "ok", developing: "mid", weak: "bad", "needs more evidence": "info", "not assessed": "none", "not started": "none" };
const statusPill = s => h("span.pill." + (STATUS[s] || "none"), s);

function runAction(a) {
  if (a.ask) askAnywhere(a.ask);
  else if (a.quiz) { sessionStorage.setItem("pendingQuiz", JSON.stringify({ topic: a.quiz, subject: a.subject || "" })); go("#/tutor"); }
}
export function quizFromAnywhere() {
  const p = sessionStorage.getItem("pendingQuiz"); if (!p) return null;
  sessionStorage.removeItem("pendingQuiz"); return JSON.parse(p);
}

function demoBanner(has) {
  if (!has) return null;
  return h("div.banner.demo", icon("info", 16), h("span", "You're looking at ", h("strong", "sample demo data"), ". It shows how the dashboard works and is labelled \"Demo\" everywhere. "),
    h("button.btn.sm", { onclick: async () => { await api("/api/demo", { method: "DELETE" }); toast("Demo data removed.", "ok"); go(location.hash); } }, "Remove demo data"));
}

/* ================================================================ HOME */
export async function renderHome(view) {
  const [p, recs, goals, convs] = await Promise.all([api("/api/progress"), api("/api/recommendations"), api("/api/goals"), api("/api/conversations")]);
  const name = (S.profile.name || "").split(" ")[0];
  const hour = new Date().getHours(), greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const empty = !p.lessons && !p.answers && !goals.length;
  const assessed = p.mastery.filter(m => m.mastery !== null), mastered = p.mastery.filter(m => m.status === "mastered");
  const goalMin = S.profile.daily_minutes || 20, today = p.daily[p.daily.length - 1];

  const tiles = h("div.tiles",
    tile("flame", "Day streak", p.streak, p.streak ? `${p.active_days_14} active days in the last 2 weeks` : "Study today to start a streak"),
    tile("clock", "Study time this week", `${Math.round(p.minutes_7)} min`, `${Math.round(today.minutes)} of ${goalMin} min today`, h("div", meter(Math.min(1, today.minutes / goalMin)))),
    tile("quiz", "Quiz average", pct(p.avg_quiz), p.quizzes.length ? `${p.quizzes.length} quiz${p.quizzes.length > 1 ? "zes" : ""} taken` : "No quizzes yet"),
    tile("brain", "Topics mastered", `${mastered.length}/${assessed.length || 0}`, assessed.length ? "Based on your quiz and check answers" : "Mastery appears once you answer questions"));

  const cont = convs[0] ? h("a.card.continue", { href: `#/tutor/c/${convs[0].id}` }, h("div", h("span.tiny.muted", "Continue where you left off"), h("h3", convs[0].title), h("span.tiny.muted", `${convs[0].subject || ""} · ${timeAgo(convs[0].updated_at)}`)), convs[0].demo ? demoBadge(true, "Demo") : null, icon("arrow", 22)) : null;

  const recList = h("div.card", h("div.card-head", h("h3", icon("target", 17), " Recommended for you"), h("span.tiny.muted", "From your quiz results, goals and recent lessons")),
    recs.length ? h("ul.recs", ...recs.map(r => h("li.rec", h("span.rec-ic." + r.type, icon({ review: "refresh", quiz: "quiz", revise: "clock", goal: "flag", next: "arrow" }[r.type] || "spark", 16)),
      h("div.grow", h("strong", r.title), h("p.tiny.muted", r.reason)), r.demo ? demoBadge(true, "Demo") : null,
      h("button.btn.sm", { onclick: () => runAction(r.action) }, r.action.quiz ? "Quiz" : "Start"))))
      : h("p.muted", "Ask your first question or take a quiz, and recommendations will appear here."));

  const goalCard = h("div.card", h("div.card-head", h("h3", icon("flag", 17), " Goals"), h("a.btn.sm.ghost", { href: "#/learning" }, "Manage")),
    goals.length ? h("div.goals", ...goals.slice(0, 3).map(goalRow)) : h("div", h("p.muted", "Set a goal with a deadline and I'll break it into milestones."), h("a.btn.sm", { href: "#/learning" }, icon("plus", 14), "Add a goal")));

  const week = p.daily.slice(-7);
  const actCard = h("div.card", h("div.card-head", h("h3", icon("progress", 17), " This week"), h("a.btn.sm.ghost", { href: "#/progress" }, "All progress")),
    bars(week.map(d => d.minutes), week.map(d => new Date(d.day + "T12:00").toLocaleDateString(undefined, { weekday: "short" })), { height: 140, unit: " min", title: "Minutes studied per day this week" }),
    p.minutes_7 ? null : h("p.tiny.muted", "Study time is measured while you actively use the app."));

  const weak = p.mastery.filter(m => m.status === "weak" || m.status === "developing").slice(0, 4);
  const masteryCard = h("div.card", h("div.card-head", h("h3", icon("brain", 17), " Needs attention")),
    weak.length ? h("ul.mlist", ...weak.map(m => h("li", h("div.grow", h("strong", m.topic), h("div.tiny.muted", `${m.correct}/${m.total} correct`)), statusPill(m.status), h("button.btn.sm", { onclick: () => askAnywhere(`Explain ${m.topic} more simply, with a new example`) }, "Review"))))
      : h("p.muted", assessed.length ? "Nothing weak right now. Nice!" : "Weak areas appear after quizzes."));

  const onboarding = empty ? h("div.card.onboard", h("h3", "Let's personalise your companion"),
    h("p.muted", "Tell me what you're working towards. Your goals and interests shape explanations and recommendations."),
    profileMini(), h("div.divider", h("span", "or")),
    h("div.actions", h("button.btn", { onclick: () => askAnywhere("Explain recursion in Python") }, "Try a first question"),
      h("button.btn.ghost", { onclick: async () => { await api("/api/demo", { method: "POST" }); toast("Demo data loaded. It's labelled and removable.", "ok"); go(location.hash); } }, icon("eye", 15), "See it with demo data"))) : null;

  fill(view, 
    h("div.page-head", h("div", h("h1", `${greet}${name ? ", " + name : ""}`), h("p.muted", new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })))),
    demoBanner(p.has_demo), onboarding, empty ? null : tiles, cont,
    h("div.grid2", recList, h("div.stack", goalCard, masteryCard, empty ? null : actCard)));
}
const tile = (ic, label, value, sub, extra) => h("div.tile", h("div.tile-top", icon(ic, 17), h("span", label)), h("div.tile-val", String(value)), h("div.tiny.muted", sub), extra);

function goalRow(g) {
  const done = g.milestones.filter(m => m.done).length, n = g.milestones.length, left = daysLeft(g.deadline), next = g.milestones.find(m => !m.done);
  return h("div.goal", h("div.goal-top", h("strong", g.title), g.demo ? demoBadge(true, "Demo") : null, h("span.grow"),
    left !== null ? h("span.pill." + (left < 0 ? "bad" : left <= 7 ? "mid" : "info"), left < 0 ? "overdue" : left === 0 ? "due today" : `${left} days left`) : null),
    meter(n ? done / n : 0), h("div.tiny.muted", n ? `${done}/${n} milestones` + (next ? ` · next: ${next.title}` : " · complete!") : "No milestones yet"));
}

function profileMini() {
  const goals = h("input", { placeholder: "e.g. pass my economics exam, learn Python for data analysis", value: S.profile.goals || "" });
  const interests = h("input", { placeholder: "e.g. football, startups, music", value: S.profile.interests || "" });
  const level = h("select", ...[["", "Let the AI decide"], ["beginner", "Beginner"], ["intermediate", "Intermediate"], ["advanced", "Advanced"]].map(([v, l]) => h("option", { value: v }, l)));
  return h("form.mini-form", { onsubmit: async e => { e.preventDefault(); S.profile = await api("/api/profile", { method: "PUT", body: { ...S.profile, goals: goals.value, interests: interests.value, level: level.value } }); toast("Saved. Explanations will use this.", "ok"); } },
    h("label.field", "What are you learning for?", goals), h("label.field", "Your interests (used for examples)", interests), h("label.field", "Explanation level", level), h("button.btn.primary.sm", { type: "submit" }, "Save"));
}

/* ================================================================ MY LEARNING */
export async function renderLearning(view) {
  const [goals, paths, p, lessons] = await Promise.all([api("/api/goals"), api("/api/paths"), api("/api/progress"), api("/api/lessons")]);
  const title = h("input", { placeholder: "Goal, e.g. \"Pass the statistics exam\" or \"Build a website\"", required: true, minlength: 2, maxlength: 200 });
  const deadline = h("input", { type: "date", min: new Date().toISOString().slice(0, 10) });
  const add = h("button.btn.primary", { type: "submit" }, icon("plus", 15), "Add goal");
  const form = h("form.goal-form", { onsubmit: async e => {
    e.preventDefault(); add.disabled = true; fill(add, h("span.spinner"), "Planning milestones…");
    try { await api("/api/goals", { body: { title: title.value.trim(), deadline: deadline.value, auto: true } }); toast("Goal added with milestones.", "ok"); go("#/learning"); }
    catch (x) { toast(x.message, "error"); add.disabled = false; fill(add, icon("plus", 15), "Add goal"); }
  } }, title, deadline, add);

  const goalCards = goals.map(g => {
    const list = h("ul.milestones", ...g.milestones.map((m, i) => h("li" + (m.done ? ".done" : ""),
      h("label.check", h("input", { type: "checkbox", checked: m.done || null, onchange: async e => { g.milestones[i].done = e.target.checked; await saveGoal(g); go("#/learning"); } }), h("span", m.title)),
      h("button.btn.xs.ghost", { onclick: () => askAnywhere(`Teach me: ${m.title}`) }, "Study"))));
    return h("div.card.goalcard", goalRow(g), list,
      h("div.actions", h("button.btn.xs.ghost", { onclick: async () => { const t = prompt("Add a milestone:"); if (t) { g.milestones.push({ title: t, topic: t, done: false }); await saveGoal(g); go("#/learning"); } } }, icon("plus", 13), "Milestone"),
        h("button.btn.xs.ghost", { onclick: async () => { const t = prompt("Goal title:", g.title); if (t) { g.title = t; const d = prompt("Deadline (YYYY-MM-DD, empty for none):", g.deadline || ""); g.deadline = d === null ? g.deadline : d.trim(); await saveGoal(g); go("#/learning"); } } }, icon("edit", 13), "Edit"),
        h("button.btn.xs.ghost.danger", { onclick: async () => { if (confirm(`Delete the goal "${g.title}"?`)) { await api(`/api/goals/${g.id}`, { method: "DELETE" }); go("#/learning"); } } }, icon("trash", 13), "Delete")));
  });

  const topics = h("div.card", h("div.card-head", h("h3", icon("brain", 17), " Your topics"), h("span.tiny.muted", "Mastery comes from your answers, not from opening lessons")),
    p.mastery.length ? h("table.topics", h("thead", h("tr", h("th", "Topic"), h("th", "Subject"), h("th", "Evidence"), h("th", "Mastery"), h("th", ""))),
      h("tbody", ...p.mastery.map(m => h("tr", h("td", h("strong", m.topic), m.demo ? demoBadge(true, "Demo") : null), h("td", subjectChip(m.subject)), h("td.tiny", m.total ? `${m.correct}/${m.total} correct` : "none yet"),
        h("td", statusPill(m.status), m.mastery !== null ? h("span.tiny.muted", " " + pct(m.mastery)) : null),
        h("td.right", h("button.btn.xs", { onclick: () => runAction({ quiz: m.topic, subject: m.subject }) }, "Quiz"), h("button.btn.xs.ghost", { onclick: () => askAnywhere(`Explain ${m.topic}`) }, "Study"))))))
      : h("p.muted", "Topics you study appear here."));

  const pathCards = paths.map(pa => h("div.card", h("div.card-head", h("h3", icon("layers", 17), " " + pa.title), pa.demo ? demoBadge(true, "Demo") : null, h("button.btn.xs.ghost", { onclick: async () => { if (confirm("Delete this learning path?")) { await api(`/api/paths/${pa.id}`, { method: "DELETE" }); go("#/learning"); } } }, icon("trash", 13))),
    h("ol.path", ...pa.topics.map(t => h("li", h("span.grow", t.title), statusPill(t.mastery), h("button.btn.xs", { onclick: () => askAnywhere(`Teach me: ${t.title}`) }, "Learn"))))));

  fill(view, h("div.page-head", h("div", h("h1", "My Learning"), h("p.muted", "Goals, learning paths and every topic you've studied."))), demoBanner(p.has_demo),
    h("div.card", h("h3", icon("flag", 17), " Goals"), form, goals.length ? null : h("p.tiny.muted", "Milestones are planned by the AI; you can edit them.")),
    h("div.grid2", h("div.stack", ...goalCards), h("div.stack", ...pathCards)),
    topics,
    h("div.card", h("div.card-head", h("h3", icon("chat", 17), " Recent lessons"), h("a.btn.sm.ghost", { href: "#/library" }, "Library")),
      lessons.length ? h("ul.lessons", ...lessons.slice(0, 8).map(l => h("li", h("a", { href: `#/tutor/l/${l.id}` }, l.title), subjectChip(l.subject), l.demo ? demoBadge(true, "Demo") : null, h("span.tiny.muted", timeAgo(l.created_at))))) : h("p.muted", "No lessons yet.")));
}
const saveGoal = g => api(`/api/goals/${g.id}`, { method: "PUT", body: { title: g.title, deadline: g.deadline || "", milestones: g.milestones, auto: false } }).catch(e => toast(e.message, "error"));

/* ================================================================ PROGRESS */
export async function renderProgress(view) {
  const p = await api("/api/progress");
  const short = d => new Date(d + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const quizPts = p.quizzes.map(q => ({ value: q.score * 100, label: `${q.topic} (${short(new Date(q.at * 1000).toISOString().slice(0, 10))})`, short: short(new Date(q.at * 1000).toISOString().slice(0, 10)), demo: q.demo }));
  const nothing = !p.answers && !p.minutes_30;
  fill(view, 
    h("div.page-head", h("div", h("h1", "Progress"), h("p.muted", "Real numbers from your activity: study time, quiz results and evidence-based mastery."))), demoBanner(p.has_demo),
    nothing ? h("div.empty", icon("progress", 30), h("h3", "No progress yet"), h("p.muted", "Ask questions, answer the checks in lessons, and take quizzes. Your charts fill in as you learn."), h("button.btn.primary", { onclick: () => go("#/tutor") }, "Start learning")) : null,
    h("div.tiles",
      tile("clock", "Last 30 days", `${Math.round(p.minutes_30)} min`, `${Math.round(p.minutes_7)} min in the last 7 days`),
      tile("flame", "Consistency", `${p.active_days_14}/14 days`, `Current streak: ${p.streak} day${p.streak === 1 ? "" : "s"}`, dots(p.daily.slice(-14))),
      tile("check", "Answer accuracy", pct(p.accuracy), `${p.answers} answers checked`),
      tile("bookmark", "Lessons", p.lessons, `${p.saved} saved to your library`)),
    h("div.grid2",
      h("div.card", h("h3", "Study time per day (30 days)"), bars(p.daily.map(d => d.minutes), p.daily.map(d => short(d.day)), { every: 6, unit: " min", title: "Minutes studied per day" })),
      h("div.card", h("h3", "Quiz scores over time"), quizPts.length ? line(quizPts, { title: "Quiz scores" }) : h("p.muted", "Take a quiz to see your scores here."))),
    h("div.grid2",
      h("div.card", h("div.card-head", h("h3", "Mastery by topic"), h("span.tiny.muted", "estimate = (correct + 1) / (answers + 2)")),
        p.mastery.length ? h("ul.mbars", ...p.mastery.map(m => h("li", h("div.mrow", h("strong", m.topic), m.demo ? demoBadge(true, "Demo") : null, h("span.grow"), statusPill(m.status)),
          meter(m.mastery), h("div.tiny.muted", m.total ? `${m.correct}/${m.total} correct · ${pct(m.mastery)}` : "No answers yet: take a quiz to measure this.")))) : h("p.muted", "No topics yet."),
        h("p.tiny.muted", "A topic counts as mastered at 80%+ with at least 3 answers. Fewer than 3 answers shows as \"needs more evidence\".")),
      h("div.card", h("h3", "Time by subject"),
        p.subjects.length ? h("ul.mbars", ...p.subjects.map(s => h("li", h("div.mrow", subjectChip(s.subject), h("span.grow"), h("span.tiny", `${Math.round(s.minutes)} min`)), meter(s.minutes / Math.max(...p.subjects.map(x => x.minutes)))))) : h("p.muted", "No study time recorded yet."))));
}

/* ================================================================ LIBRARY */
export async function renderLibrary(view) {
  let showAll = false, query = "";
  const [docs] = await Promise.all([api("/api/documents")]);
  const grid = h("div.lib-grid");
  const search = h("input.search", { placeholder: "Search lessons…", oninput: e => { query = e.target.value.toLowerCase(); draw(); } });
  const toggle = h("button.btn.sm", { onclick: () => { showAll = !showAll; toggle.textContent = showAll ? "Show saved only" : "Show all lessons"; load(); } }, "Show all lessons");
  let rows = [];
  async function load() { rows = await api("/api/lessons" + (showAll ? "" : "?saved=1")); draw(); }
  function draw() {
    const list = rows.filter(r => !query || `${r.title} ${r.subject} ${r.topic}`.toLowerCase().includes(query));
    fill(grid, ...(list.length ? list.map(r => libCard(r, load)) : [h("div.empty.small", icon("bookmark", 26), h("p.muted", showAll ? "No lessons yet." : "Nothing saved yet. Press Save on any answer in the AI Tutor."))]));
  }
  const file = h("input.hidden", { type: "file", accept: ".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv,.json", onchange: async () => {
    const f = file.files[0]; if (!f) return; const fd = new FormData(); fd.append("file", f);
    try { await api("/api/documents", { form: fd }); toast("Uploaded.", "ok"); go("#/library"); } catch (e) { toast(e.message, "error"); }
  } });
  const docList = h("ul.docs", ...(docs.length ? docs.map(d => h("li", icon("file", 16), h("a", { href: `/api/documents/${d.id}`, target: "_blank", rel: "noopener" }, d.name), h("span.tiny.muted", `${Math.round(d.size / 1024)} KB · ${timeAgo(d.created_at)}`), h("span.grow"),
    h("button.btn.xs", { onclick: () => askAnywhere(`Explain the key ideas in "${d.name}" and quiz me on them`, { doc: d }) }, "Study this"),
    h("button.btn.xs", { onclick: () => askAnywhere(`Make an exam-preparation lesson from "${d.name}"`, { doc: d }) }, "Exam prep"),
    h("button.btn.xs.ghost.danger", { onclick: async () => { if (confirm(`Delete ${d.name}?`)) { await api(`/api/documents/${d.id}`, { method: "DELETE" }); go("#/library"); } } }, icon("trash", 13)))) : [h("p.muted.tiny", "Upload notes, slides (PDF) or photos of textbook pages to learn from them.")]));
  fill(view, h("div.page-head", h("div", h("h1", "Library"), h("p.muted", "Saved lessons and your study materials."))),
    h("div.card", h("div.card-head", h("h3", icon("file", 17), " Study materials"), h("button.btn.sm", { onclick: () => file.click() }, icon("upload", 14), "Upload"), file), docList,
      h("p.tiny.muted", "PDF, PNG, JPG, WEBP, TXT, MD, CSV, JSON · max 8 MB. Files are stored in your account; delete them any time.")),
    h("div.lib-bar", h("h3", "Lessons"), h("span.grow"), search, toggle), grid);
  load();
}
function libCard(r, reload) {
  const thumb = h("div.thumb-host");
  api(`/api/lessons/${r.id}`).then(d => { try { thumb.append(Board.thumb(d.lesson)); } catch { /* no visual */ } }).catch(() => {});
  return h("div.card.libcard", h("a.thumb-link", { href: `#/tutor/l/${r.id}` }, thumb),
    h("div.lib-meta", subjectChip(r.subject), r.demo ? demoBadge(true, "Demo") : null, h("span.tiny.muted", timeAgo(r.created_at))),
    h("a.lib-title", { href: `#/tutor/l/${r.id}` }, r.title), h("p.tiny.muted.clamp", r.summary.replace(/[*`#]/g, "")),
    h("div.actions",
      h("button.btn.xs", { onclick: () => go(`#/tutor/l/${r.id}`) }, icon("play", 12), "Open"),
      h("button.btn.xs.ghost", { onclick: async () => { const t = prompt("Rename lesson:", r.title); if (t) { await api(`/api/lessons/${r.id}`, { method: "PUT", body: { title: t } }); reload(); } } }, icon("edit", 12)),
      h("button.btn.xs.ghost", { title: r.saved ? "Remove from library" : "Save", onclick: async () => { await api(`/api/lessons/${r.id}`, { method: "PUT", body: { saved: !r.saved } }); reload(); } }, icon("bookmark", 12), r.saved ? "Unsave" : "Save"),
      h("button.btn.xs.ghost.danger", { onclick: async () => { if (confirm("Delete this lesson permanently?")) { await api(`/api/lessons/${r.id}`, { method: "DELETE" }); reload(); } } }, icon("trash", 12))));
}

/* ================================================================ SETTINGS */
export async function renderSettings(view) {
  const [prof, data, st] = await Promise.all([api("/api/profile"), api("/api/data"), api("/api/status")]);
  const f = {};
  const inp = (k, attrs = {}) => (f[k] = h("input", { value: prof[k] ?? "", ...attrs }));
  const sel = (k, opts) => { f[k] = h("select", ...opts.map(([v, l]) => h("option", { value: v }, l))); f[k].value = prof[k] ?? ""; return f[k]; };
  const voiceBox = h("input", { type: "checkbox", checked: prof.voice || null });
  const form = h("form.settings-form", { onsubmit: async e => {
    e.preventDefault();
    try {
      const body = { name: f.name.value, goals: f.goals.value, interests: f.interests.value, level: f.level.value, language: f.language.value, theme: f.theme.value, voice: voiceBox.checked, daily_minutes: +f.daily_minutes.value || 20 };
      S.profile = await api("/api/profile", { method: "PUT", body });
      applyTheme(S.profile.theme); voice.enabled = S.profile.voice; voice.lang = S.profile.language; toast("Settings saved.", "ok");
    } catch (x) { toast(x.message, "error"); }
  } },
    h("label.field", "Name", inp("name", { maxlength: 80 })),
    h("label.field", "Learning goals", inp("goals", { maxlength: 600, placeholder: "What are you working towards?" })),
    h("label.field", "Interests (used for examples)", inp("interests", { maxlength: 400 })),
    h("div.row2", h("label.field", "Explanation level", sel("level", [["", "Let the AI decide"], ["beginner", "Beginner"], ["intermediate", "Intermediate"], ["advanced", "Advanced"]])),
      h("label.field", "Language of explanations", sel("language", [["en", "English"], ["uz", "Uzbek"], ["ru", "Russian"]]))),
    h("div.row2", h("label.field", "Theme", sel("theme", [["dark", "Dark"], ["light", "Light"]])), h("label.field", "Daily study goal (minutes)", inp("daily_minutes", { type: "number", min: 5, max: 600 }))),
    h("label.check", voiceBox, h("span", "Read explanations aloud")),
    h("button.btn.primary", { type: "submit" }, "Save settings"));

  const provider = h("div.card", h("h3", icon("spark", 17), " AI provider"),
    h("p", h("span.dot." + (st.mock ? "warn" : "ok")), st.mock ? h("strong", " Demo mode") : h("strong", ` ${st.provider} (${st.model})`)),
    st.mock ? h("div.md", h("p", "No AI key is configured on the server, so answers come from a small set of built-in demo lessons."),
      h("p", "To ask about anything, get a free key at ", h("strong", "aistudio.google.com"), " → \"Get API key\", put it in the ", h("code", ".env"), " file next to the server as ", h("code", "GEMINI_API_KEY=…"), " and restart. Keys stay on the server; the browser never sees them."))
      : h("p.muted.tiny", "Keys are read from the server's .env file and never sent to the browser. Free-tier limits apply; if a limit is hit you'll see a friendly message."),
    h("p.tiny.muted", `Neural voice: ${st.neural_tts ? "on (edge-tts)" : "browser voice (install edge-tts on the server for a better voice)"}`));
  S.status = st; updateMode();

  const evid = h("ul.evid", ...(data.evidence_rows || []).slice().reverse().slice(0, 12).map(e => h("li", h("span", `${e.topic} · ${e.kind}`), h("span.tiny.muted", `${e.correct}/${e.total} · ${timeAgo(e.created_at)}`), e.demo ? demoBadge(true, "Demo") : null, h("span.grow"),
    h("button.btn.xs.ghost.danger", { title: "Delete this result", onclick: async () => { await api(`/api/evidence/${e.id}`, { method: "DELETE" }); toast("Result deleted; mastery updated.", "ok"); go("#/settings"); } }, icon("trash", 12)))));
  const counts = [["conversations", "Conversations"], ["lessons", "Lessons"], ["quizzes", "Quizzes"], ["evidence", "Answer results"], ["activity", "Activity records"], ["goals", "Goals"], ["documents", "Documents"]];
  const danger = (label, scope, msg) => h("button.btn.sm.danger", { onclick: async () => { if (!confirm(msg)) return; await api(`/api/data?scope=${scope}`, { method: "DELETE" }); toast("Deleted.", "ok"); if (scope === "account") location.reload(); else go("#/settings"); } }, icon("trash", 14), label);
  const dataCard = h("div.card", h("h3", icon("shield", 17), " Your data"),
    h("p.muted.tiny", "Everything the companion knows about you is listed here. You can export it, delete single results, or delete it all."),
    h("div.counts", ...counts.map(([k, l]) => h("div", h("strong", String(data[k] ?? 0)), h("span.tiny.muted", l)))),
    h("h4", "Latest answer results (used for mastery)"), evid.children.length ? evid : h("p.tiny.muted", "None yet."),
    h("div.actions",
      h("a.btn.sm", { href: "/api/data?download=1", download: "my-learning-data.json" }, icon("download", 14), "Export all (JSON)"),
      h("button.btn.sm", { onclick: async () => { await api("/api/demo", { method: "POST" }); toast("Demo data loaded (labelled).", "ok"); go("#/home"); } }, "Load demo data"),
      h("button.btn.sm", { onclick: async () => { await api("/api/demo", { method: "DELETE" }); toast("Demo data removed.", "ok"); go("#/settings"); } }, "Remove demo data")),
    h("div.actions.dangerzone",
      danger("Delete all learning data", "learning", "Delete all conversations, lessons, quizzes, results, goals, activity and documents? Your account stays. This can't be undone."),
      danger("Delete my account", "account", "Delete your account and everything in it? This can't be undone.")));

  fill(view, h("div.page-head", h("div", h("h1", "Settings"), h("p.muted", `Signed in as ${S.user.username}`))),
    h("div.grid2", h("div.card", h("h3", icon("settings", 17), " Profile & preferences"), form), h("div.stack", provider, dataCard)),
    h("div.card", h("h3", icon("info", 17), " About"), mdNode("**Personal AI Learning Companion.** Answers can contain mistakes: numbers in calculations are recomputed by the app, but always double-check important facts. The screen assistant gives advice only and never controls your computer. A desktop overlay version (Electron) is planned.")));
}
