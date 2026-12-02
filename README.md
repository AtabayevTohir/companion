# Personal AI Learning Companion

One platform that combines:

- **AI Tutor**: ask about *any* subject. It decides whether a short answer is enough or a step-by-step lesson is needed, then teaches on an animated whiteboard with voice, a "check your understanding" question, and simpler / more advanced / another example / quiz buttons.
- **AI Assistant**: share a screenshot (only when you choose to), ask a question, and get numbered pointers on the screenshot plus step-by-step guidance. Advice only: it never clicks or types for you.
- **Personal dashboard**: streak, study time, quiz average, evidence-based mastery, goals with deadlines and milestones, and recommendations built from your weak topics.

All three share one learner profile (goals, interests, level, language, weak and recent topics).

## Mac desktop app (screen tutor)

Press ⌥ Space over anything on screen (a PDF, code, a chart), select it, and the tutor explains it right next to it with handwriting, voice and a floating panel. The desktop app shares the same server, account and lessons as the website.

See **desktop/README.md** for setup. In short: install Node.js, then run `cd desktop && npm install && npm start`.

## Run it on a Mac

You need Python 3.10 or newer (`python3 --version`).

```bash
cd companion
./run.sh
```

Then open **http://localhost:8000** in Chrome or Edge.

If you prefer to run the steps by hand:

```bash
pip3 install -r requirements.txt
python3 -m uvicorn server.app:app --port 8000
```

On Windows, double-click `run.bat`. In VS Code, open the folder and run the same command in the terminal.

### Demo mode vs live AI

With no key, the app runs in **Demo mode**. Built-in lessons cover:

- recursion
- supply and demand
- photosynthesis
- World War II
- present perfect
- quadratic equations
- neural networks

Demo mode also includes quizzes and a sample screenshot for the assistant. Every demo answer is labelled "Demo response".

To ask about anything:

1. Get a free key at https://aistudio.google.com → **Get API key**.
2. Copy `.env.example` to `.env` and set `GEMINI_API_KEY=...`.
3. Restart the server.

The key stays on the server and is never sent to the browser. Groq (`GROQ_API_KEY`) also works, but it reads images only, not PDFs. An OpenAI / ChatGPT key (`OPENAI_API_KEY`, starts with `sk-`) works too, uses `gpt-4o-mini`, and needs billing on your OpenAI account.

## Try these journeys

1. **Sign in.** Create an account, or click **Explore with a demo account** to get one with labelled sample progress.
2. **Tutor.** Type in the top bar, "What would you like to learn or understand today?" (press ⌘K to focus it), then:
   - watch the whiteboard;
   - answer the check (it is graded on the server and the answer is not revealed automatically);
   - press **Quiz me**;
   - press **Save**.
3. **Assistant.** Go to AI Assistant → **Try a sample** → **Get guidance**. Then click a step and the pointer moves to that part of the screenshot. **Guide me** reads the steps aloud.
4. **My Learning.** Add a goal with a deadline. The AI plans the milestones; tick them off as you go.
5. **Progress.** See study time, quiz scores, and mastery per topic.
6. **Library.** Find saved lessons and uploaded study files. Use **Study this** or **Exam prep** on an upload.
7. **Settings.** Here you can:
   - edit your profile, theme (dark or light) and language;
   - see which AI provider is in use;
   - export your data;
   - delete single results, demo data, all data, or your account.

## How it works

| Part | Files |
|---|---|
| API server (Starlette + Pydantic + Uvicorn) | `server/app.py` |
| AI providers, prompts, output checking, safe math evaluator | `server/ai.py` |
| Demo-mode content | `server/mock.py` |
| Storage (SQLite, one file per install) | `server/db.py` → `server/data/companion.db` |
| Universal visual engine (SVG) | `web/js/board.js` |
| Tutor, assistant, dashboard pages | `web/js/tutor.js`, `assistant.js`, `views.js` |

### Lesson format

The AI returns one structured format for every subject: a title, subject, topic, level and summary, then a list of steps. Each step has text to say, text to show, visual items, calculations and an optional check. The visual items can be any of these:

- diagrams: flow, cycle, timeline, mind map, Venn diagram
- data: table, bar chart, pie, function graph, number line
- code and data structures: code with highlighted lines, array, tree, call stack
- science and maths: molecule, triangle
- text and shapes: boxes, lists, equations, emoji, arrows, shapes
- annotations: highlight, mark wrong, erase

The board picks whichever of these fits the subject, so a history lesson never gets a physics diagram.

### Trust and evidence

- **Numbers are verified.** Every calculation the AI writes is recomputed on the server by a safe evaluator (it never uses `eval`). Wrong values are corrected and the answer shows a "checked by the app" note.
- **Mastery comes from evidence only.** It is calculated from first-attempt check answers and quiz answers as (correct + 1) / (answers + 2). A topic needs at least 3 answers before it can count as mastered. Opening a lesson does not raise mastery.
- **Study time is real.** It is recorded every 30 seconds, only while the tab is visible and you are active.
- **Demo data is always marked.** Demo rows are stored with `demo=1`, shown with a "Demo" badge, and can be removed in one click.

### Security

- Passwords are hashed with salted PBKDF2.
- Sessions use an HttpOnly cookie with SameSite=Strict.
- Requests that change data must carry a custom header.
- Every query is scoped to the signed-in user.
- Uploads are limited to 8 MB and to an allow-list of file types, and the server checks that each file's content matches its type.
- There is a per-user limit on AI requests.
- Screenshots go to the AI provider for one request and are never stored on the server.

## Honest status

**Works and tested.** An API test and a browser test (in `tests/`) run against demo mode and cover:

- register / login / demo login, logout, account deletion;
- tutor answers across 7 subjects, step playback, checks, quizzes;
- saving lessons, conversation history;
- the screen assistant with the sample screenshot;
- goals with milestones, progress charts, library and uploads;
- data export and deletion;
- light and dark themes, and the mobile layout.

**Not verified here.** Live Gemini and Groq calls could not be tested in the build environment because no key and no internet were available. The provider code handles free-tier limits (HTTP 429) and falls back between models, but run one real question after adding your key.

**Deviations from the requested stack.**

- **Starlette instead of FastAPI.** Starlette is the framework FastAPI is built on, and moving the routes over is mechanical.
- **SQLite instead of PostgreSQL.** The schema is plain SQL, so it can move to PostgreSQL later.
- **Plain JavaScript modules instead of React, Vite and Tailwind.** This means there is no build step.

These changes were made because packages couldn't be installed where the app was built.

**Limitations.**

- **Voice.** Uses the browser's built-in voice. Install `edge-tts` for a nicer free neural voice. Speaking your questions needs Chrome, Edge or Safari.
- **Screen assistant.** It works from still screenshots. A live desktop overlay (Electron) is planned and not built.
- **Mastery and recommendations.** These are simple, explainable rules, not a trained model.
- **Demo-mode coverage.** Without a key, only the built-in topics give real answers.
