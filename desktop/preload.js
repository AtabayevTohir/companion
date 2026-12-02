/* Only these approved native functions are exposed to web pages (contextIsolation on, no Node in renderers). */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  isDesktop: true,
  // floating tutor panel
  payload: () => ipcRenderer.invoke("tutor:payload"),
  onNewSelection: (cb) => ipcRenderer.on("tutor:new", () => cb()),
  overlay: (cmd) => ipcRenderer.invoke("overlay:cmd", cmd),
  selectRegion: () => ipcRenderer.invoke("tutor:select"),
  close: () => ipcRenderer.invoke("tutor:close"),
  minimize: (minimized) => ipcRenderer.invoke("tutor:size", { minimized: !!minimized }),
  openDashboard: (hash) => ipcRenderer.invoke("app:dashboard", hash || ""),
  config: () => ipcRenderer.invoke("app:config"),
  setShortcut: (acc) => ipcRenderer.invoke("app:setShortcut", String(acc)),
  // drawing overlay
  overlayReady: () => ipcRenderer.send("overlay:ready"),
  onOverlayCmd: (cb) => ipcRenderer.on("overlay:cmd", (_e, msg) => cb(msg)),
  overlayReply: (id, result) => ipcRenderer.send("overlay:reply", { id, result }),
  // region selector
  selectionImage: () => ipcRenderer.invoke("selection:image"),
  selectionDone: (rect) => ipcRenderer.invoke("selection:done", rect),
  selectionCancel: () => ipcRenderer.invoke("selection:cancel"),
});
