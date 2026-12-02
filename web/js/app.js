/* App shell: authentication, navigation, the universal "What would you like to learn?" input, and study-time heartbeats. */
import { api, h, $, icon, toast, fill } from "./util.js";
import { voice, setNeural, listen, canListen } from "./voice.js";
import { renderTutor, tutorAsk, currentTopic } from "./tutor.js";
import { renderAssistant } from "./assistant.js";
import { renderHome, renderLearning, renderProgress, renderLibrary, renderSettings } from "./views.js";

export const S = { user: null, profile: {}, status: {}, section: "home" };

const NAV = [
  ["home", "Home", "home"], ["tutor", "AI Tutor", "tutor"], ["assistant", "AI Assistant", "assistant"],
  ["learning", "My Learning", "learning"], ["progress", "Progress", "progress"], ["library", "Library", "library"], ["settings", "Settings", "settings"],
];
const VIEWS = { home: renderHome, tutor: renderTutor, assistant: renderAssistant, learning: renderLearning, progress: renderProgress, library: renderLibrary, settings: renderSettings };

export function applyTheme(t) { document.documentElement.dataset.theme = t === "light" ? "light" : "dark"; }
export const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

/* ---------------------------------------------------------------- auth */
function renderAuth(msg) {
  const root = $("#app");
  let mode = "login";
  const err = h("div.form-error", { role: "alert" }, msg || "");
  const user = h("input", { name: "username", autocomplete: "username", required: true, minlength: 3, placeholder: "username" });
  const pass = h("input", { name: "password", type: "password", autocomplete: "current-password", required: true, minlength: 6, placeholder: "password (6+ characters)" });
  const name = h("input", { name: "name", autocomplete: "name", placeholder: "your name (optional)" });
  const nameRow = h("label.field.hidden", "Name", name);
  const submit = h("button.btn.primary.wide", { type: "submit" }, "Sign in");
  const swap = h("button.linkbtn", { type: "button", onclick: () => {
    mode = mode === "login" ? "register" : "login";
    nameRow.classList.toggle("hidden", mode === "login");
    submit.textContent = mode === "login" ? "Sign in" : "Create account";
    swap.textContent = mode === "login" ? "New here? Create an account" : "Have an account? Sign in";
    pass.autocomplete = mode === "login" ? "current-password" : "new-password";
  } }, "New here? Create an account");
  const form = h("form.auth-card", { onsubmit: async e => {
    e.preventDefault(); err.textContent = ""; submit.disabled = true;
    try {
      await api(`/api/auth/${mode}`, { body: { username: user.value.trim(), password: pass.value, name: name.value.trim() }, noAuthRedirect: true });
      await boot();
    } catch (x) { err.textContent = x.message; } finally { submit.disabled = false; }
  } },
  h("div.brand.big", h("span.logo", icon("spark", 22)), h("span", "Learning Companion")),
  h("p.muted", "Your personal AI tutor for any subject: it explains with visuals, checks what you understand, and tracks real progress."),
  h("label.field", "Username", user), h("label.field", "Password", pass), nameRow, err, submit, swap,
  h("div.divider", h("span", "or")),
  h("button.btn.ghost.wide", { type: "button", onclick: async () => { try { await api("/api/auth/demo", { method: "POST", noAuthRedirect: true }); await boot(); } catch (x) { err.textContent = x.message; } } },
    icon("eye", 16), "Explore with a demo account"),
  h("p.tiny.muted", "The demo account comes with clearly labelled sample progress so you can see the dashboard. Your own account starts empty."));
  fill(root, h("div.auth-wrap", form));
  user.focus();
}

/* ---------------------------------------------------------------- shell */
function shell() {
  const nav = h("nav.side", { "aria-label": "Main" },
    h("a.brand", { href: "#/home" }, h("span.logo", icon("spark", 18)), h("span.brand-text", "Companion")),
    ...NAV.map(([id, label, ic]) => h("a.navlink", { href: `#/${id}`, "data-id": id, title: label }, icon(ic, 19), h("span", label))),
    h("div.side-foot",
      h("button.navlink", { onclick: () => { const t = document.documentElement.dataset.theme === "light" ? "dark" : "light"; applyTheme(t); S.profile.theme = t; api("/api/profile", { method: "PUT", body: S.profile }).catch(() => {}); }, title: "Switch theme" }, icon("moon", 19), h("span", "Theme")),
      h("button.navlink", { onclick: async () => { await api("/api/auth/logout", { method: "POST" }).catch(() => {}); location.hash = ""; renderAuth(); }, title: "Sign out" }, icon("logout", 19), h("span", "Sign out"))));
  const q = h("input#uq", { placeholder: "What would you like to learn or understand today?", "aria-label": "Ask anything", autocomplete: "off", maxlength: 6000 });
  const mic = h("button.iconbtn", { type: "button", title: "Speak your question", "aria-label": "Speak your question", onclick: () => dictate(q, mic) }, icon("mic"));
  if (!canListen()) mic.classList.add("hidden");
  const bar = h("form.ubar", { onsubmit: e => { e.preventDefault(); const v = q.value.trim(); if (!v) return q.focus(); q.value = ""; askAnywhere(v); } },
    icon("spark", 18, "ubar-ic"), q, h("kbd.hint", navigator.platform.includes("Mac") ? "⌘K" : "Ctrl K"), mic, h("button.btn.primary.sm", { type: "submit" }, "Ask"));
  const modeBadge = h("button.mode", { onclick: () => go("#/settings"), title: "AI provider status" });
  const top = h("header.top", bar, modeBadge);
  const main = h("main#view", { tabindex: "-1" });
  $("#app").replaceChildren(h("div.layout", nav, h("div.content", top, main)));
  updateMode();
}
export function updateMode() {
  const b = $(".mode"); if (!b) return;
  const st = S.status;
  fill(b, h("span.dot." + (st.mock ? "warn" : "ok")), st.mock ? "Demo mode" : `${st.provider} · live`);
  b.title = st.mock ? "No AI key configured: answers come from built-in demos. Add a free Gemini key in .env to ask anything." : `AI provider: ${st.provider} (${st.model})`;
}

export function askAnywhere(question, opts = {}) {
  if (S.section !== "tutor") { sessionStorage.setItem("pendingAsk", JSON.stringify({ question, ...opts })); go("#/tutor"); }
  else tutorAsk(question, opts);
}

let rec = null;
export function dictate(input, btn) {
  if (rec) { rec.stop(); return; }
  try {
    btn.classList.add("rec");
    rec = listen(voice.lang, t => { input.value = t; });
    rec.onend = () => { btn.classList.remove("rec"); rec = null; input.focus(); };
    rec.onerror = e => { btn.classList.remove("rec"); rec = null; if (e.error !== "aborted") toast(e.error === "not-allowed" ? "Microphone permission was denied." : "Couldn't hear you. Try again.", "warn"); };
  } catch (e) { btn.classList.remove("rec"); toast(e.message, "warn"); }
}

/* ---------------------------------------------------------------- router */
async function route() {
  if (!S.user) return;
  const [, sec = "home", ...rest] = location.hash.replace(/^#/, "").split("/");
  const id = VIEWS[sec] ? sec : "home";
  S.section = id;
  document.querySelectorAll(".navlink[data-id]").forEach(a => a.classList.toggle("active", a.dataset.id === id));
  const view = $("#view");
  view.className = "view-" + id;
  fill(view, h("div.loading", h("span.spinner"), "Loading…"));
  try { await VIEWS[id](view, rest); } catch (e) { if (e.status !== 401) fill(view, h("div.empty", h("h3", "Something went wrong"), h("p", e.message))); }
  view.focus({ preventScroll: true });
}

/* ---------------------------------------------------------------- study-time heartbeat (only while visible and active) */
let lastInput = Date.now();
["pointerdown", "keydown", "scroll", "wheel"].forEach(ev => window.addEventListener(ev, () => { lastInput = Date.now(); }, { passive: true }));
setInterval(() => {
  if (!S.user || document.hidden || Date.now() - lastInput > 90_000) return;
  const t = currentTopic();
  api("/api/events", { body: { kind: S.section, seconds: 30, subject: t.subject || "", topic: t.topic || "" } }).catch(() => {});
}, 30_000);

/* ---------------------------------------------------------------- boot */
export async function boot() {
  try {
    const me = await api("/api/auth/me", { noAuthRedirect: true });
    S.user = me.user; S.profile = me.profile; S.status = me.status;
  } catch { S.user = null; applyTheme("dark"); renderAuth(); return; }
  applyTheme(S.profile.theme);
  voice.enabled = S.profile.voice !== false; voice.lang = S.profile.language || "en";
  setNeural(S.status.neural_tts);
  shell();
  if (!location.hash || location.hash === "#") location.hash = "#/home"; else route();
}
document.addEventListener("auth:required", () => { S.user = null; renderAuth("Your session ended. Please sign in again."); });
window.addEventListener("hashchange", route);
window.addEventListener("keydown", e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("#uq")?.focus(); } });
boot();
