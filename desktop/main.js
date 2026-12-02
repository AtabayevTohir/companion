/* Learning Companion — Mac desktop shell (Electron main process).
   - Opens the existing website in a native window (same account, same data).
   - A global shortcut opens a region selector over the screen; only the selected region is captured.
   - The selection is sent to the existing backend (/api/ask), and the lesson is drawn in a transparent overlay
     next to the selection, controlled from a small floating tutor panel. */
const { app, BrowserWindow, globalShortcut, desktopCapturer, screen, ipcMain, dialog, shell, systemPreferences, Tray, Menu, nativeImage, session } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");

const CONFIG_FILE = () => path.join(app.getPath("userData"), "config.json");
const DEFAULTS = { shortcut: "Alt+Space", backend: process.env.BACKEND_URL || "http://127.0.0.1:8000", mode: "screen" };
const FALLBACK_SHORTCUTS = ["Alt+Space", "Alt+Shift+Space", "CommandOrControl+Shift+E"];
let config = { ...DEFAULTS };
let mainWin = null, selWin = null, overlayWin = null, panelWin = null, settingsWin = null, tray = null;
let serverProc = null, activeShortcut = null, capturing = false;
let payload = null, seq = 0, overlayReady = null, overlayDisplayId = null;

/* ---------------------------------------------------------------- config */
function loadConfig() {
  try { config = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(CONFIG_FILE(), "utf8")) }; } catch { config = { ...DEFAULTS }; }
  if (process.env.BACKEND_URL) config.backend = process.env.BACKEND_URL;
}
function saveConfig() { try { fs.mkdirSync(path.dirname(CONFIG_FILE()), { recursive: true }); fs.writeFileSync(CONFIG_FILE(), JSON.stringify(config, null, 2)); } catch (e) { console.error(e); } }
const B = p => config.backend.replace(/\/$/, "") + p;

/* ---------------------------------------------------------------- backend: reuse the existing Python server */
async function backendUp() {
  try { const r = await fetch(B("/api/status"), { signal: AbortSignal.timeout(2500) }); return r.ok; } catch { return false; }
}
async function ensureBackend() {
  if (await backendUp()) return true;
  const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(config.backend);
  const root = process.env.COMPANION_PROJECT || config.projectDir || path.join(__dirname, "..");
  if (!local || !fs.existsSync(path.join(root, "server", "app.py"))) return false;
  const venvPy = path.join(root, ".venv", "bin", "python");
  const py = fs.existsSync(venvPy) ? venvPy : "python3";
  const port = (config.backend.match(/:(\d+)/) || [, "8000"])[1];
  serverProc = spawn(py, ["-m", "uvicorn", "server.app:app", "--host", "127.0.0.1", "--port", port], { cwd: root, stdio: "inherit" });
  serverProc.on("exit", c => { console.log("backend exited", c); serverProc = null; });
  for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 500)); if (await backendUp()) return true; }
  return false;
}

/* ---------------------------------------------------------------- secure window defaults */
const secure = (extra = {}) => ({ preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, ...extra });
function lockNavigation(win) {
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(config.backend.replace(/\/$/, "")) && !url.startsWith("file:")) { e.preventDefault(); shell.openExternal(url); } });
}

function openMain(hash = "") {
  if (mainWin && !mainWin.isDestroyed()) {
    if (hash) mainWin.loadURL(B("/" + hash));
    mainWin.show(); mainWin.focus(); return;
  }
  mainWin = new BrowserWindow({ width: 1320, height: 860, minWidth: 900, minHeight: 600, backgroundColor: "#000000", title: "Learning Companion",
    titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 16 }, webPreferences: secure() });
  lockNavigation(mainWin);
  mainWin.loadURL(B("/" + hash));
  mainWin.on("closed", () => { mainWin = null; });
}

/* ---------------------------------------------------------------- global shortcut */
function registerShortcut(preferred) {
  if (activeShortcut) { try { globalShortcut.unregister(activeShortcut); } catch { /* ignore */ } activeShortcut = null; }
  const list = [preferred, ...FALLBACK_SHORTCUTS.filter(s => s !== preferred)];
  for (const acc of list) {
    try { if (globalShortcut.register(acc, startSelection)) { activeShortcut = acc; break; } } catch { /* invalid accelerator */ }
  }
  buildMenus();
  return activeShortcut;
}
const prettyShortcut = acc => (acc || "none").replace("CommandOrControl", "⌘").replace("Alt", "⌥").replace("Shift", "⇧").replace("Control", "⌃").replace(/\+/g, " ");

/* ---------------------------------------------------------------- region selection + capture (only after the user presses the shortcut) */
async function startSelection() {
  if (capturing) return;
  capturing = true;
  try {
    // Don't trust getMediaAccessStatus here: for unsigned dev builds macOS often reports "denied" even after you allow it.
    // We simply try to capture; an empty image means permission is really missing.
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    // hide our own floating windows so they are not in the capture
    const hadPanel = panelWin && !panelWin.isDestroyed() && panelWin.isVisible();
    if (hadPanel) panelWin.hide();
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.hide();
    await new Promise(r => setTimeout(r, 140));
    const { width, height } = display.bounds, sf = display.scaleFactor || 1;
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: Math.round(width * sf), height: Math.round(height * sf) } });
    const src = sources.find(s => String(s.display_id) === String(display.id)) || sources[0];
    const img = src && src.thumbnail;
    if (!img || img.isEmpty() || isBlank(img)) { if (hadPanel) panelWin.show(); return askForScreenPermission(); }
    const shot = await openSelector(display, img);
    if (!shot) { if (hadPanel) { panelWin.show(); overlayWin && !overlayWin.isDestroyed() && overlayWin.showInactive(); } return; }
    await showTutor(display, shot);
  } catch (e) {
    console.error(e);
    dialog.showErrorBox("Couldn't capture the screen", String(e && e.message || e));
  } finally { capturing = false; }
}

/* without permission macOS returns only the wallpaper/blank pixels; a fully uniform image means "no permission" */
function isBlank(img) {
  try {
    const small = img.resize({ width: 32 }), bmp = small.toBitmap();
    for (let i = 4; i < bmp.length; i += 4) if (Math.abs(bmp[i] - bmp[0]) > 6 || Math.abs(bmp[i + 1] - bmp[1]) > 6) return false;
    return true;
  } catch { return false; }
}

function askForScreenPermission() {
  const r = dialog.showMessageBoxSync({ type: "info", buttons: ["Open System Settings", "Cancel"], defaultId: 0,
    message: "Screen Recording permission is needed",
    detail: "To explain what you select, macOS must allow Learning Companion (or Electron while developing) to record the screen.\n\nSystem Settings → Privacy & Security → Screen & System Audio Recording → turn it on, then quit and reopen the app. Only the region you select is ever captured." });
  if (r === 0) shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
}

function openSelector(display, img) {
  return new Promise(resolve => {
    const b = display.bounds;
    selWin = new BrowserWindow({ x: b.x, y: b.y, width: b.width, height: b.height, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false,
      enableLargerThanScreen: true, fullscreenable: false, skipTaskbar: true, show: false, backgroundColor: "#00000000", webPreferences: secure() });
    selWin.setAlwaysOnTop(true, "screen-saver");
    selWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    let done = false;
    const finish = (value) => {
      if (done) return; done = true;
      ipcMain.removeHandler("selection:done"); ipcMain.removeHandler("selection:cancel"); ipcMain.removeHandler("selection:image");
      if (selWin && !selWin.isDestroyed()) selWin.close();
      selWin = null; resolve(value);
    };
    const bg = "data:image/jpeg;base64," + img.toJPEG(82).toString("base64");
    ipcMain.handle("selection:image", () => ({ src: bg, width: b.width, height: b.height }));
    ipcMain.handle("selection:cancel", () => finish(null));
    ipcMain.handle("selection:done", (_e, r) => {
      const { width: iw, height: ih } = img.getSize();
      const kx = iw / b.width, ky = ih / b.height; // Retina: image pixels per screen point
      const rect = { x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)), width: Math.round(r.width), height: Math.round(r.height) };
      rect.width = Math.min(rect.width, b.width - rect.x); rect.height = Math.min(rect.height, b.height - rect.y);
      if (rect.width < 12 || rect.height < 12) return finish(null);
      let crop = img.crop({ x: Math.round(rect.x * kx), y: Math.round(rect.y * ky), width: Math.round(rect.width * kx), height: Math.round(rect.height * ky) });
      if (crop.getSize().width > 2000) crop = crop.resize({ width: 2000, quality: "best" });
      finish({ rect, png: crop.toPNG().toString("base64") });
    });
    selWin.on("closed", () => finish(null));
    selWin.loadFile(path.join(__dirname, "renderer", "selection.html"));
    selWin.once("ready-to-show", () => { if (process.platform === "darwin") app.focus({ steal: true }); selWin.show(); selWin.focus(); });
  });
}

/* ---------------------------------------------------------------- tutor: transparent overlay + floating panel */
function ensureOverlay(display) {
  if (overlayWin && !overlayWin.isDestroyed() && overlayDisplayId === display.id) return;
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy();
  const b = display.bounds;
  overlayDisplayId = display.id;
  overlayWin = new BrowserWindow({ x: b.x, y: b.y, width: b.width, height: b.height, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false,
    focusable: false, skipTaskbar: true, enableLargerThanScreen: true, fullscreenable: false, show: false, backgroundColor: "#00000000", webPreferences: secure() });
  overlayWin.setAlwaysOnTop(true, "floating");
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.setIgnoreMouseEvents(true); // never blocks the app underneath
  overlayReady = new Promise(res => ipcMain.once("overlay:ready", res));
  overlayWin.loadURL(B("/static/desktop/overlay.html"));
  overlayWin.on("closed", () => { overlayWin = null; overlayReady = null; });
}

function ensurePanel(display) {
  const wa = display.workArea, W = 400, H = Math.min(640, wa.height - 40);
  if (!panelWin || panelWin.isDestroyed()) {
    panelWin = new BrowserWindow({ width: W, height: H, x: wa.x + wa.width - W - 18, y: wa.y + wa.height - H - 18, frame: false, transparent: true, hasShadow: true,
      resizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, show: false, backgroundColor: "#00000000", webPreferences: secure() });
    panelWin.setAlwaysOnTop(true, "status");
    panelWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    lockNavigation(panelWin);
    panelWin.loadURL(B("/static/desktop/panel.html"));
    panelWin.once("ready-to-show", () => panelWin.show());
    panelWin.on("closed", () => { panelWin = null; });
  } else {
    panelWin.setBounds({ width: W, height: H, x: wa.x + wa.width - W - 18, y: wa.y + wa.height - H - 18 });
    panelWin.show();
    panelWin.webContents.send("tutor:new");
  }
}

async function showTutor(display, shot) {
  if (!(await backendUp()) && !(await ensureBackend())) {
    dialog.showErrorBox("The Learning Companion server isn't running", `Start it first (python -m uvicorn server.app:app --port 8000) or check the backend address: ${config.backend}`);
    return;
  }
  payload = { seq: ++seq, image: shot.png, rect: shot.rect, display: { width: display.bounds.width, height: display.bounds.height }, mode: config.mode };
  ensureOverlay(display);
  overlayWin.showInactive();
  ensurePanel(display);
}

/* overlay commands from the panel are relayed through the main process (renderers can't talk to each other directly) */
let cmdId = 0;
const pending = new Map();
ipcMain.on("overlay:reply", (_e, { id, result }) => { const p = pending.get(id); if (p) { pending.delete(id); p(result); } });
ipcMain.handle("overlay:cmd", async (_e, cmd) => {
  if (!overlayWin || overlayWin.isDestroyed()) return { ok: false };
  if (overlayReady) await overlayReady;
  if (cmd && cmd.type === "mode") { config.mode = cmd.mode; saveConfig(); }
  const id = ++cmdId;
  return new Promise(res => {
    pending.set(id, res);
    overlayWin.webContents.send("overlay:cmd", { id, cmd });
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); res({ ok: false, timeout: true }); } }, 20000);
  });
});

ipcMain.handle("tutor:payload", () => payload);
ipcMain.handle("tutor:select", () => { setTimeout(startSelection, 50); return true; });
ipcMain.handle("tutor:close", () => {
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.hide();
  if (panelWin && !panelWin.isDestroyed()) panelWin.hide();
  return true;
});
ipcMain.handle("tutor:size", (_e, { minimized }) => {
  if (!panelWin || panelWin.isDestroyed()) return;
  const d = screen.getDisplayMatching(panelWin.getBounds()), wa = d.workArea;
  const W = minimized ? 96 : 400, H = minimized ? 96 : Math.min(640, wa.height - 40);
  panelWin.setBounds({ width: W, height: H, x: wa.x + wa.width - W - 18, y: wa.y + wa.height - H - 18 }, true);
  if (overlayWin && !overlayWin.isDestroyed()) minimized ? overlayWin.hide() : overlayWin.showInactive();
});
ipcMain.handle("app:dashboard", (_e, hash) => { openMain(typeof hash === "string" && /^#\/[\w/-]*$/.test(hash) ? hash : ""); return true; });
ipcMain.handle("app:config", () => ({ shortcut: activeShortcut, pretty: prettyShortcut(activeShortcut), backend: config.backend, mode: config.mode }));
ipcMain.handle("app:setShortcut", (_e, acc) => {
  if (typeof acc !== "string" || acc.length > 60) return { ok: false };
  const prev = activeShortcut;
  if (prev) globalShortcut.unregister(prev);
  let ok = false;
  try { ok = globalShortcut.register(acc, startSelection); } catch { ok = false; }
  if (ok) { activeShortcut = acc; config.shortcut = acc; saveConfig(); buildMenus(); return { ok: true, pretty: prettyShortcut(acc) }; }
  if (prev) globalShortcut.register(prev, startSelection);
  return { ok: false, error: "That shortcut is unavailable (another app may use it). Try another one." };
});

/* ---------------------------------------------------------------- menus, tray, settings */
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) return settingsWin.focus();
  settingsWin = new BrowserWindow({ width: 420, height: 300, resizable: false, title: "Shortcut", backgroundColor: "#111113", webPreferences: secure() });
  settingsWin.loadFile(path.join(__dirname, "renderer", "settings.html"));
  settingsWin.on("closed", () => { settingsWin = null; });
}
function buildMenus() {
  const explain = { label: `Explain a screen region   ${prettyShortcut(activeShortcut)}`, click: startSelection };
  const items = [explain, { label: "Open dashboard", click: () => openMain() }, { label: "Change shortcut…", click: openSettings }, { type: "separator" }, { label: "Quit", role: "quit" }];
  if (tray) tray.setContextMenu(Menu.buildFromTemplate(items));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: [{ role: "about" }, { label: "Change shortcut…", accelerator: "CommandOrControl+,", click: openSettings }, { type: "separator" }, { role: "hide" }, { role: "quit" }] },
    { role: "editMenu" },
    { label: "Tutor", submenu: [explain, { label: "Open dashboard", accelerator: "CommandOrControl+1", click: () => openMain() }] },
    { role: "viewMenu" }, { role: "windowMenu" },
  ]));
}
function makeTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "renderer", "trayTemplate.png"));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip("Learning Companion");
}

/* ---------------------------------------------------------------- app lifecycle */
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => openMain());
app.whenReady().then(async () => {
  loadConfig();
  // the website's own "Capture my screen" button (AI Assistant page) uses getDisplayMedia; let macOS show its picker
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ["screen", "window"] }).then(s => cb(s[0] ? { video: s[0] } : {})).catch(() => cb({}));
  }, { useSystemPicker: true });
  makeTray();
  registerShortcut(config.shortcut);
  const ok = await ensureBackend();
  if (!ok) dialog.showErrorBox("Server not reachable", `Couldn't reach or start the Learning Companion server at ${config.backend}.\nStart it in Terminal from the project folder:\n  source .venv/bin/activate\n  python -m uvicorn server.app:app --port 8000`);
  openMain();
  if (!activeShortcut) dialog.showMessageBox({ message: "Couldn't register a global shortcut", detail: "Use the menu bar icon → Explain a screen region, or change the shortcut." });
});
app.on("activate", () => openMain());
app.on("window-all-closed", (e) => { /* keep running in the menu bar */ });
app.on("will-quit", () => { globalShortcut.unregisterAll(); if (serverProc) serverProc.kill(); });
