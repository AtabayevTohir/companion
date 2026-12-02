# Learning Companion for Mac (desktop app)

The desktop app adds a screen tutor on top of the existing website. It uses the same server, the same account and the same lessons. The website itself is unchanged and still works on its own.

**The flow:**
1. Press **⌥ Space** anywhere, for example over a PDF in Preview.
2. Drag over a question.
3. The tutor reads it and works out the subject.
4. It draws the explanation next to your selection, highlights the key parts, and speaks.
5. The floating panel lets you pause, step through, answer the check, and ask follow-ups such as "Why this step?", "Simpler", "In Uzbek" or "Similar exercise".

## First-time setup

1. **Install Node.js (LTS)** from https://nodejs.org.
2. Set up the Python server, if you haven't already:
   ```bash
   cd ~/Downloads/companion
   python3 -m venv .venv && source .venv/bin/activate
   pip install -r requirements.txt
   ```
   Put your AI key in `.env`.
3. Install the desktop app's packages:
   ```bash
   cd ~/Downloads/companion/desktop
   npm install
   ```

## Run it

```bash
cd ~/Downloads/companion/desktop
npm start
```

The app starts the Python server by itself, using `../.venv`. If a server is already running on port 8000, it uses that one.

**Screen Recording permission.** The first time you press the shortcut, macOS asks for it. While developing, the permission is for **Electron**:
1. Go to System Settings → Privacy & Security → Screen & System Audio Recording.
2. Turn **Electron** on.
3. **Quit the app with ⌘Q and run `npm start` again.**

## Using it

| Action | How |
|---|---|
| Explain something on screen | **⌥ Space** (or the menu bar icon → Explain a screen region), then drag. **Esc** or right-click cancels. |
| Change the shortcut | Menu bar icon → Change shortcut… (or ⌘,) |
| Draw next to the selection, or in a side workspace | The **✎ On screen / ▣ Side panel** button in the tutor panel |
| Follow-up questions | Type in the panel, or use the quick buttons |
| Dashboard, progress, library | The main window (the same website) |

If ChatGPT or another app already uses ⌥ Space, the app falls back to ⌥⇧ Space or ⌘⇧E. The menu shows which shortcut is active.

## Build a .app / .dmg

```bash
cd ~/Downloads/companion/desktop
npm run dist
```

The result is in `desktop/dist/`.

The packaged app does not include the Python server. Start the server first (`python -m uvicorn server.app:app --port 8000` in the project folder), or point the app at an online server with `BACKEND_URL=https://your-site npm start`.

The build is unsigned. The first time you open it, right-click the app → Open.

## How it is built

| Part | What it does |
|---|---|
| `desktop/main.js` | Main process. Handles the global shortcut, screen capture (only after the shortcut, and only the selected region, with Retina scaling handled), the windows (main website window, region selector, click-through overlay, floating panel), the menu bar icon, and starting the server. |
| `desktop/preload.js` | The only native functions web pages can use. Context isolation is on, Node integration is off, and renderers are sandboxed. |
| `desktop/renderer/selection.html` | The frozen-screen region selector. |
| `web/desktop/overlay.*` | The transparent layer that draws over the screen. It reuses the website's whiteboard engine (`web/js/board.js`) with a handwriting animation. |
| `web/desktop/panel.*` | The floating tutor panel. It calls the same `/api/ask` and `/api/check` as the website, so lessons appear in your website history. |
| `web/desktop/mascot.js` | The mascot and its moods: idle, thinking, teaching, listening, happy, confused, celebrating, error. |

API keys stay on the server. The desktop app never sees them.

## Known limits

- **Highlights on the original content** (the red boxes and underlines) come from the AI estimating positions in the image, so they can be a little off. The yellow frame around your selection is always exact.
- **Voice input (microphone)** doesn't work inside the desktop app (Electron has no free speech recognition), so type your follow-ups. Spoken explanations do work.
- **Without an AI key**, the desktop tutor shows a labelled sample lesson, because it can't read your selection.
- **Multiple displays:** the selector opens on the display where your mouse is.
