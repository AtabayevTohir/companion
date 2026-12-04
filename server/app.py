"""Personal AI Learning Companion — API server (Starlette + Pydantic, the same stack FastAPI is built on).

Run:  python3 -m uvicorn server.app:app --port 8000
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import math
import random
import secrets
import time
from collections import defaultdict, deque
from datetime import date, timedelta
from pathlib import Path
from typing import Any, List, Optional

from pydantic import BaseModel, Field, ValidationError
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from . import ai, db, mock

WEB = Path(__file__).resolve().parent.parent / "web"
COOKIE = "companion_session"
SESSION_DAYS = 14
# Vercel rejects request bodies over 4.5 MB, so uploads are capped lower there
MAX_UPLOAD = (3 if __import__("os").environ.get("VERCEL") else 8) * 1024 * 1024
ALLOWED_MIME = {"application/pdf", "image/png", "image/jpeg", "image/webp", "text/plain", "text/markdown", "text/csv", "application/json"}
EXT_MIME = {"pdf": "application/pdf", "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp", "txt": "text/plain", "md": "text/markdown", "csv": "text/csv", "json": "application/json"}
MAGIC = {"application/pdf": [b"%PDF"], "image/png": [b"\x89PNG"], "image/jpeg": [b"\xff\xd8\xff"], "image/webp": [b"RIFF"]}


class ApiError(Exception):
    def __init__(self, msg: str, status: int = 400):
        super().__init__(msg)
        self.status = status


# ---------------------------------------------------------------- helpers
def ok(data: Any = None, status: int = 200) -> JSONResponse:
    return JSONResponse(data if data is not None else {"ok": True}, status_code=status)


async def body(request: Request, model: type[BaseModel]) -> Any:
    try:
        raw = await request.json()
    except ValueError:
        raise ApiError("Request body must be JSON.") from None
    try:
        return model.model_validate(raw)
    except ValidationError as e:
        first = e.errors()[0]
        raise ApiError(f"Invalid field '{'.'.join(str(x) for x in first['loc'])}': {first['msg']}", 422) from None


def hash_pw(pw: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), 200_000).hex()


def user_of(request: Request) -> dict[str, Any]:
    tok = request.cookies.get(COOKIE, "")
    row = db.one("SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires > ?", (tok, db.now())) if tok else None
    if not row:
        raise ApiError("Please sign in.", 401)
    return row


def new_session(user_id: int) -> JSONResponse:
    tok = secrets.token_urlsafe(32)
    db.run("INSERT INTO sessions(token, user_id, expires) VALUES (?,?,?)", (tok, user_id, db.now() + SESSION_DAYS * 86400))
    r = ok({"ok": True})
    r.set_cookie(COOKIE, tok, max_age=SESSION_DAYS * 86400, httponly=True, samesite="strict", path="/")
    return r


def profile(uid: int) -> dict[str, Any]:
    row = db.one("SELECT data FROM profiles WHERE user_id = ?", (uid,))
    base = {"name": "", "goals": "", "interests": "", "level": "", "language": "en", "theme": "dark", "voice": True, "daily_minutes": 20}
    return {**base, **db.loads(row["data"] if row else None, {})}


_hits: dict[int, deque[float]] = defaultdict(deque)


def rate_limit(uid: int, per_min: int = 20) -> None:
    dq, t = _hits[uid], time.time()
    while dq and t - dq[0] > 60:
        dq.popleft()
    if len(dq) >= per_min:
        raise ApiError("Too many AI requests in a minute. Please wait a moment.", 429)
    dq.append(t)


def log_activity(uid: int, kind: str, subject: str = "", topic: str = "", seconds: int = 0) -> None:
    db.run("INSERT INTO activity(user_id, day, subject, topic, kind, seconds, created_at) VALUES (?,?,?,?,?,?,?)", (uid, db.today(), subject, topic, kind, seconds, db.now()))


# ---------------------------------------------------------------- learner model
def mastery_table(uid: int) -> list[dict[str, Any]]:
    """Mastery comes only from evidence (checkpoints and quizzes). Opening a lesson is not evidence."""
    ev = db.q("SELECT MIN(subject) subject, MIN(topic) topic, SUM(correct) c, SUM(total) t, MAX(created_at) last, MAX(demo) demo FROM evidence WHERE user_id = ? GROUP BY lower(topic)", (uid,))
    studied = db.q("SELECT MIN(subject) subject, MIN(topic) topic, MAX(created_at) last, MAX(demo) demo, COUNT(*) n FROM lessons WHERE user_id = ? AND topic != '' GROUP BY lower(topic)", (uid,))
    out: dict[str, dict[str, Any]] = {}
    for s in studied:
        out[s["topic"].lower()] = {"subject": s["subject"], "topic": s["topic"], "correct": 0, "total": 0, "mastery": None, "status": "not assessed", "last_evidence": None, "last_studied": s["last"], "lessons": s["n"], "demo": bool(s["demo"])}
    for e in ev:
        c, t = int(e["c"] or 0), int(e["t"] or 0)
        m = (c + 1) / (t + 2)
        status = "needs more evidence" if t < 3 else "mastered" if m >= 0.8 else "developing" if m >= 0.6 else "weak"
        prev = out.get(e["topic"].lower(), {"lessons": 0, "last_studied": None})
        out[e["topic"].lower()] = {"subject": e["subject"], "topic": e["topic"], "correct": c, "total": t, "mastery": round(m, 3), "status": status, "last_evidence": e["last"],
                                   "last_studied": prev.get("last_studied"), "lessons": prev.get("lessons", 0), "demo": bool(e["demo"]) or prev.get("demo", False)}
    return sorted(out.values(), key=lambda x: (x["mastery"] is None, x["mastery"] or 0))


def learner_ctx(uid: int) -> dict[str, Any]:
    m = mastery_table(uid)
    recent = [r["topic"] for r in db.q("SELECT topic FROM lessons WHERE user_id = ? AND topic != '' ORDER BY created_at DESC LIMIT 5", (uid,))]
    return {"profile": profile(uid), "weak": [x["topic"] for x in m if x["status"] == "weak"][:5], "recent": list(dict.fromkeys(recent))}


def recommendations(uid: int) -> list[dict[str, Any]]:
    recs: list[dict[str, Any]] = []
    now = db.now()
    m = mastery_table(uid)
    for x in m:
        if x["status"] == "weak":
            recs.append({"type": "review", "priority": 1, "title": f"Review {x['topic']}", "topic": x["topic"], "subject": x["subject"], "demo": x["demo"],
                         "reason": f"You got {x['correct']} of {x['total']} questions right on this topic.", "action": {"ask": f"Explain {x['topic']} more simply, with a new example"}})
    for x in m:
        if x["status"] == "not assessed":
            recs.append({"type": "quiz", "priority": 2, "title": f"Quick quiz: {x['topic']}", "topic": x["topic"], "subject": x["subject"], "demo": x["demo"],
                         "reason": "You studied this but haven't been tested on it yet, so its mastery is unknown.", "action": {"quiz": x["topic"], "subject": x["subject"]}})
        elif x["status"] == "needs more evidence":
            recs.append({"type": "quiz", "priority": 3, "title": f"Confirm {x['topic']}", "topic": x["topic"], "subject": x["subject"], "demo": x["demo"],
                         "reason": f"Only {x['total']} answers so far: a short quiz will show whether you really know it.", "action": {"quiz": x["topic"], "subject": x["subject"]}})
    for x in m:
        if x["status"] in ("developing", "mastered") and x["last_evidence"]:
            gap = 3 if x["status"] == "developing" else 7
            days = (now - x["last_evidence"]) / 86400
            if days >= gap:
                recs.append({"type": "revise", "priority": 3, "title": f"Revision due: {x['topic']}", "topic": x["topic"], "subject": x["subject"], "demo": x["demo"],
                             "reason": f"Last practised {int(days)} days ago. A quick revision now helps you keep it.", "action": {"quiz": x["topic"], "subject": x["subject"]}})
    for g in db.q("SELECT * FROM goals WHERE user_id = ? ORDER BY deadline", (uid,)):
        ms = db.loads(g["milestones"], [])
        nxt = next((x for x in ms if not x.get("done")), None)
        if nxt:
            due = ""
            if g["deadline"]:
                try:
                    left = (date.fromisoformat(g["deadline"]) - date.today()).days
                    due = f" Deadline in {left} days." if left >= 0 else " The deadline has passed."
                except ValueError:
                    pass
            recs.append({"type": "goal", "priority": 2, "title": nxt["title"], "topic": nxt.get("topic") or g["title"], "subject": "", "demo": bool(g["demo"]),
                         "reason": f"Next milestone of your goal \"{g['title']}\".{due}", "action": {"ask": f"Teach me: {nxt['title']}"}})
    seen = {x["topic"].lower() for x in m}
    for l in db.q("SELECT data, demo FROM lessons WHERE user_id = ? ORDER BY created_at DESC LIMIT 5", (uid,)):
        for t in db.loads(l["data"], {}).get("next_topics", [])[:2]:
            if t.lower() not in seen:
                seen.add(t.lower())
                recs.append({"type": "next", "priority": 4, "title": f"Learn next: {t}", "topic": t, "subject": db.loads(l["data"], {}).get("subject", ""), "demo": bool(l["demo"]),
                             "reason": "Builds on what you studied recently.", "action": {"ask": f"Explain {t}"}})
    recs.sort(key=lambda r: r["priority"])
    dedup, keys = [], set()
    for r in recs:
        k = (r["type"] if r["type"] != "quiz" else "q", r["topic"].lower())
        if k not in keys:
            keys.add(k)
            dedup.append(r)
    return dedup[:8]


def progress(uid: int) -> dict[str, Any]:
    days = [(date.today() - timedelta(days=i)).isoformat() for i in range(29, -1, -1)]
    act = {r["day"]: r for r in db.q("SELECT day, SUM(seconds) s, COUNT(*) n, MAX(demo) demo FROM activity WHERE user_id = ? AND day >= ? GROUP BY day", (uid, days[0]))}
    daily = [{"day": d, "minutes": round((act[d]["s"] or 0) / 60, 1) if d in act else 0, "events": act[d]["n"] if d in act else 0} for d in days]
    active = {d for d in days if d in act}
    streak = 0
    for d in reversed(days):
        if d in active:
            streak += 1
        elif d != days[-1]:
            break
    quizzes = [{"id": r["id"], "topic": r["topic"], "subject": r["subject"], "score": r["score"], "at": r["submitted_at"], "demo": bool(r["demo"])}
               for r in db.q("SELECT * FROM quizzes WHERE user_id = ? AND submitted_at IS NOT NULL ORDER BY submitted_at", (uid,))]
    subj = db.q("SELECT COALESCE(NULLIF(subject,''),'General') subject, SUM(seconds) s FROM activity WHERE user_id = ? GROUP BY 1 ORDER BY 2 DESC", (uid,))
    ev = db.q("SELECT SUM(correct) c, SUM(total) t FROM evidence WHERE user_id = ?", (uid,))[0]
    m = mastery_table(uid)
    demo = bool(db.one("SELECT 1 x FROM activity WHERE user_id = ? AND demo = 1 UNION SELECT 1 FROM evidence WHERE user_id = ? AND demo = 1 LIMIT 1", (uid, uid)))
    return {
        "daily": daily, "streak": streak, "active_days_14": len([d for d in days[-14:] if d in active]),
        "minutes_7": round(sum(x["minutes"] for x in daily[-7:]), 1), "minutes_30": round(sum(x["minutes"] for x in daily), 1),
        "quizzes": quizzes, "avg_quiz": round(sum(q["score"] for q in quizzes) / len(quizzes), 3) if quizzes else None,
        "subjects": [{"subject": r["subject"], "minutes": round((r["s"] or 0) / 60, 1)} for r in subj if r["s"]],
        "accuracy": round(ev["c"] / ev["t"], 3) if ev["t"] else None, "answers": ev["t"] or 0,
        "mastery": m, "lessons": db.one("SELECT COUNT(*) n FROM lessons WHERE user_id = ?", (uid,))["n"],
        "saved": db.one("SELECT COUNT(*) n FROM lessons WHERE user_id = ? AND saved = 1", (uid,))["n"], "has_demo": demo,
    }


# ---------------------------------------------------------------- schemas
class Auth(BaseModel):
    username: str = Field(min_length=3, max_length=40, pattern=r"^[A-Za-z0-9_.@-]+$")
    password: str = Field(min_length=6, max_length=200)
    name: str = Field(default="", max_length=80)


class Profile(BaseModel):
    name: str = Field(default="", max_length=80)
    goals: str = Field(default="", max_length=600)
    interests: str = Field(default="", max_length=400)
    level: str = Field(default="", pattern=r"^(|beginner|intermediate|advanced)$")
    language: str = Field(default="en", pattern=r"^(en|uz|ru)$")
    theme: str = Field(default="dark", pattern=r"^(dark|light)$")
    voice: bool = True
    daily_minutes: int = Field(default=20, ge=5, le=600)


class InFile(BaseModel):
    name: str = Field(default="file", max_length=200)
    mime: str
    data: str


class Ask(BaseModel):
    question: str = Field(default="", max_length=6000)
    conv_id: Optional[int] = None
    action: Optional[str] = Field(default=None, pattern=r"^(simpler|advanced|example|quiz_feedback)$")
    level: Optional[str] = Field(default=None, pattern=r"^(beginner|intermediate|advanced)$")
    doc_ids: list[int] = Field(default_factory=list, max_length=4)
    files: list[InFile] = Field(default_factory=list, max_length=3)
    mode: Optional[str] = Field(default=None, pattern=r"^(desktop)$")  # desktop = a screen selection from the Mac app


class Check(BaseModel):
    lesson_id: int
    step: int
    answer: Any = None
    reveal: bool = False
    attempt: int = 1


class QuizReq(BaseModel):
    topic: str = Field(min_length=1, max_length=120)
    subject: str = Field(default="", max_length=60)
    n: int = Field(default=5, ge=3, le=10)


class QuizSubmit(BaseModel):
    answers: list[Any]


class Assist(BaseModel):
    question: str = Field(default="", max_length=2000)
    image: str = ""
    mime: str = "image/png"
    sample: bool = False


class GoalIn(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    deadline: str = Field(default="", pattern=r"^(|\d{4}-\d{2}-\d{2})$")
    milestones: Optional[List[dict]] = None
    auto: bool = True


class PathIn(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    subject: str = Field(default="", max_length=60)
    topics: list[dict[str, Any]] = Field(default_factory=list, max_length=30)


class Event(BaseModel):
    kind: str = Field(default="study", max_length=30)
    subject: str = Field(default="", max_length=60)
    topic: str = Field(default="", max_length=120)
    seconds: int = Field(default=30, ge=0, le=300)


class LessonEdit(BaseModel):
    title: Optional[str] = Field(default=None, max_length=120)
    saved: Optional[bool] = None


# ---------------------------------------------------------------- auth routes
async def register(request: Request) -> Response:
    b = await body(request, Auth)
    if db.one("SELECT id FROM users WHERE lower(username) = lower(?)", (b.username,)):
        raise ApiError("That username is taken.", 409)
    salt = secrets.token_hex(16)
    uid = db.run("INSERT INTO users(username, pw_hash, salt, created_at) VALUES (?,?,?,?)", (b.username, hash_pw(b.password, salt), salt, db.now()))
    db.run("INSERT INTO profiles(user_id, data) VALUES (?,?)", (uid, db.dumps({"name": b.name or b.username})))
    return new_session(uid)


async def login(request: Request) -> Response:
    b = await body(request, Auth)
    u = db.one("SELECT * FROM users WHERE lower(username) = lower(?)", (b.username,))
    if not u or not hmac.compare_digest(u["pw_hash"], hash_pw(b.password, u["salt"])):
        time.sleep(0.3)
        raise ApiError("Wrong username or password.", 401)
    return new_session(u["id"])


async def demo_login(request: Request) -> Response:
    salt = secrets.token_hex(16)
    name = "demo-" + secrets.token_hex(3)
    uid = db.run("INSERT INTO users(username, pw_hash, salt, created_at) VALUES (?,?,?,?)", (name, hash_pw(secrets.token_hex(16), salt), salt, db.now()))
    db.run("INSERT INTO profiles(user_id, data) VALUES (?,?)", (uid, db.dumps({"name": "Demo learner", "goals": "Learn Python and prepare for an economics exam", "interests": "football, startups"})))
    load_demo(uid)
    return new_session(uid)


async def logout(request: Request) -> Response:
    db.run("DELETE FROM sessions WHERE token = ?", (request.cookies.get(COOKIE, ""),))
    r = ok()
    r.delete_cookie(COOKIE, path="/")
    return r


async def me(request: Request) -> Response:
    u = user_of(request)
    return ok({"user": u, "profile": profile(u["id"]), "status": status_info()})


def status_info() -> dict[str, Any]:
    cfg = ai.config()
    try:
        import edge_tts  # noqa: F401
        tts = True
    except ImportError:
        tts = False
    return {"provider": cfg["provider"], "model": cfg["model"] or ("auto" if not cfg["mock"] else "demo"), "mock": cfg["mock"], "neural_tts": tts,
            "providers": {k: bool(v) for k, v in ai._keys().items()}}


async def status(request: Request) -> Response:
    return ok(status_info())


async def profile_route(request: Request) -> Response:
    u = user_of(request)
    if request.method == "PUT":
        b = await body(request, Profile)
        db.run("INSERT INTO profiles(user_id, data) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data", (u["id"], db.dumps(b.model_dump())))
    return ok(profile(u["id"]))


# ---------------------------------------------------------------- tutor
def _files_for(uid: int, b: Ask) -> list[dict[str, str]]:
    files = []
    for f in b.files:
        raw = _b64(f.data)
        files.append({"name": f.name, "mime": _check_file(f.name, f.mime, raw), "data": base64.b64encode(raw).decode()})
    for did in b.doc_ids:
        d = db.one("SELECT name, mime, data FROM documents WHERE id = ? AND user_id = ?", (did, uid))
        if not d:
            raise ApiError("Document not found.", 404)
        files.append({"name": d["name"], "mime": d["mime"], "data": base64.b64encode(d["data"]).decode()})
    return files


async def ask(request: Request) -> Response:
    u = user_of(request)
    uid = u["id"]
    b = await body(request, Ask)
    if not b.question.strip() and not b.files and not b.doc_ids:
        raise ApiError("Type a question or attach a file.")
    rate_limit(uid)
    conv = db.one("SELECT * FROM conversations WHERE id = ? AND user_id = ?", (b.conv_id, uid)) if b.conv_id else None
    history = []
    if conv:
        history = [{"role": m["role"], "text": m["content"]} for m in db.q("SELECT role, content FROM messages WHERE conv_id = ? ORDER BY id DESC LIMIT 8", (conv["id"],))][::-1]
    files = _files_for(uid, b)
    question = b.question.strip()
    label = {"simpler": "Explain it more simply", "advanced": "Go deeper", "example": "Show another example", "quiz_feedback": "I got the check wrong, explain again"}.get(b.action or "", "")
    shown_q = question or label or "(attached file)"
    prompt = ai.ask_prompt(question or label, learner_ctx(uid), history, b.action, b.level, desktop=b.mode == "desktop" and bool(b.files))
    hint = question or (f"{conv['topic']} {conv['title']}" if conv else "")
    try:
        raw = ai.generate_json(prompt, files, task="ask", hint=hint)
        lesson = ai.check_lesson(raw)
    except ai.AIError as e:
        raise ApiError(str(e), e.status) from None
    lesson["demo"] = bool(raw.get("demo")) if isinstance(raw, dict) else False
    if isinstance(raw, dict) and raw.get("untracked"):
        lesson["topic"] = ""  # demo placeholder answers are not learning evidence
    t = db.now()
    if not conv:
        cid = db.run("INSERT INTO conversations(user_id, title, subject, topic, created_at, updated_at) VALUES (?,?,?,?,?,?)", (uid, lesson["title"], lesson["subject"], lesson["topic"], t, t))
    else:
        cid = conv["id"]
        db.run("UPDATE conversations SET updated_at = ? WHERE id = ?", (t, cid))
    db.run("INSERT INTO messages(conv_id, user_id, role, content, created_at) VALUES (?,?,?,?,?)", (cid, uid, "user", shown_q, t))
    lid = db.run("INSERT INTO lessons(user_id, conv_id, title, subject, topic, data, created_at) VALUES (?,?,?,?,?,?,?)", (uid, cid, lesson["title"], lesson["subject"], lesson["topic"], db.dumps(lesson), t))
    db.run("INSERT INTO messages(conv_id, user_id, role, content, created_at) VALUES (?,?,?,?,?)", (cid, uid, "assistant", db.dumps({"lesson_id": lid, "title": lesson["title"], "summary": lesson["summary"]}), t))
    log_activity(uid, "ask", lesson["subject"], lesson["topic"])
    return ok({"conv_id": cid, "lesson_id": lid, "lesson": public_lesson(lesson), "question": shown_q})


def public_lesson(lesson: dict[str, Any]) -> dict[str, Any]:
    """Strip check answers so the browser can't reveal them; checks are graded on the server."""
    out = json.loads(json.dumps(lesson))
    for st in out.get("steps", []):
        c = st.get("check")
        if c:
            for k in ("answer", "accept", "why", "tolerance"):
                c.pop(k, None)
    return out


def grade(check: dict[str, Any], answer: Any) -> bool:
    t = check["type"]
    if t == "choice":
        try:
            return int(answer) == int(check["answer"])
        except (TypeError, ValueError):
            return False
    if t == "number":
        try:
            v = ai.safe_eval(str(answer), {})
        except Exception:  # noqa: BLE001
            return False
        a = float(check["answer"])
        tol = float(check.get("tolerance") or 0.02)
        return abs(v - a) <= max(abs(a) * tol, 1e-6 if tol else 0, 0.0)
    norm = lambda s: " ".join(str(s).lower().replace(".", " ").split())  # noqa: E731
    return norm(answer) in {norm(x) for x in check.get("accept", [])}


async def check(request: Request) -> Response:
    u = user_of(request)
    b = await body(request, Check)
    l = db.one("SELECT * FROM lessons WHERE id = ? AND user_id = ?", (b.lesson_id, u["id"]))
    if not l:
        raise ApiError("Lesson not found.", 404)
    data = db.loads(l["data"], {})
    steps = data.get("steps", [])
    if not 0 <= b.step < len(steps) or not steps[b.step].get("check"):
        raise ApiError("This step has no exercise.")
    c = steps[b.step]["check"]
    if b.reveal:
        if b.attempt < 2:
            raise ApiError("Try at least once before revealing the answer.")
        return ok({"correct": False, "revealed": True, "answer": _answer_text(c), "why": c.get("why", "")})
    correct = grade(c, b.answer)
    if b.attempt == 1:  # first attempt is the evidence; retries are practice
        db.run("INSERT INTO evidence(user_id, subject, topic, kind, correct, total, created_at) VALUES (?,?,?,?,?,?,?)", (u["id"], l["subject"], l["topic"], "checkpoint", int(correct), 1, db.now()))
    return ok({"correct": correct, "why": c.get("why", "") if correct else "", "hint": "" if correct else c.get("hint", "")})


def _answer_text(c: dict[str, Any]) -> str:
    if c["type"] == "choice":
        return c["choices"][c["answer"]]
    if c["type"] == "number":
        return f"{ai.fmt(c['answer'])} {c.get('unit', '')}".strip()
    return c["accept"][0]


# ---------------------------------------------------------------- quizzes
def _clean_quiz(raw: Any) -> list[dict[str, Any]]:
    qs = []
    for x in (raw.get("questions") if isinstance(raw, dict) else None) or []:
        c = ai._check(x, {})
        if c:
            if x.get("tolerance") is not None:
                try:
                    c["tolerance"] = float(x["tolerance"])
                except (TypeError, ValueError):
                    pass
            qs.append(c)
    if not qs:
        raise ApiError("The AI could not make a quiz for this topic. Try rephrasing it.", 502)
    return qs[:10]


async def quiz_new(request: Request) -> Response:
    u = user_of(request)
    b = await body(request, QuizReq)
    rate_limit(u["id"])
    try:
        raw = ai.generate_json(ai.quiz_prompt(b.subject, b.topic, learner_ctx(u["id"]), b.n), task="quiz", hint=b.topic)
    except ai.AIError as e:
        raise ApiError(str(e), e.status) from None
    qs = _clean_quiz(raw)
    subject = b.subject or (raw.get("subject") if isinstance(raw, dict) else "") or "General"
    topic = (raw.get("topic") if isinstance(raw, dict) and raw.get("demo") else None) or b.topic
    qid = db.run("INSERT INTO quizzes(user_id, subject, topic, data, created_at) VALUES (?,?,?,?,?)", (u["id"], subject, topic, db.dumps({"questions": qs, "demo": bool(raw.get("demo"))}), db.now()))
    pub = [{k: v for k, v in q.items() if k not in ("answer", "accept", "why", "tolerance")} for q in qs]
    return ok({"id": qid, "topic": topic, "subject": subject, "questions": pub, "demo": bool(raw.get("demo"))})


async def quiz_submit(request: Request) -> Response:
    u = user_of(request)
    qz = db.one("SELECT * FROM quizzes WHERE id = ? AND user_id = ?", (int(request.path_params["id"]), u["id"]))
    if not qz:
        raise ApiError("Quiz not found.", 404)
    if qz["submitted_at"]:
        raise ApiError("This quiz was already submitted.", 409)
    b = await body(request, QuizSubmit)
    qs = db.loads(qz["data"], {}).get("questions", [])
    results = []
    for i, q in enumerate(qs):
        a = b.answers[i] if i < len(b.answers) else None
        good = a not in (None, "") and grade(q, a)
        results.append({"correct": good, "answer": _answer_text(q), "why": q.get("why", ""), "given": a})
    n_ok = sum(r["correct"] for r in results)
    score = n_ok / len(qs) if qs else 0
    t = db.now()
    db.run("UPDATE quizzes SET submitted_at = ?, score = ? WHERE id = ?", (t, score, qz["id"]))
    db.run("INSERT INTO evidence(user_id, subject, topic, kind, correct, total, created_at) VALUES (?,?,?,?,?,?,?)", (u["id"], qz["subject"], qz["topic"], "quiz", n_ok, len(qs), t))
    log_activity(u["id"], "quiz", qz["subject"], qz["topic"])
    m = next((x for x in mastery_table(u["id"]) if x["topic"].lower() == qz["topic"].lower()), None)
    return ok({"score": score, "correct": n_ok, "total": len(qs), "results": results, "mastery": m})


# ---------------------------------------------------------------- screen assistant
async def assistant(request: Request) -> Response:
    u = user_of(request)
    b = await body(request, Assist)
    if not b.sample and not b.image:
        raise ApiError("Share a screenshot first (capture or upload).")
    rate_limit(u["id"])
    q = b.question.strip() or "What am I looking at, and what should I do next?"
    if b.sample:
        res = {**mock.SAMPLE_ASSIST, "demo": True}
    else:
        raw_img = _b64(b.image)
        mime = _check_file("screen", b.mime, raw_img)
        if not mime.startswith("image/"):
            raise ApiError("The screen assistant needs an image.")
        try:  # the screenshot is sent to the AI provider and never stored on our server
            res = ai.generate_json(ai.assistant_prompt(q, learner_ctx(u["id"])), [{"name": "screen", "mime": mime, "data": base64.b64encode(raw_img).decode()}], task="assistant", hint=q)
        except ai.AIError as e:
            raise ApiError(str(e), e.status) from None
    targets = []
    for t in (res.get("targets") or [])[:6]:
        try:
            x, y, w, h = (max(0.0, min(1.0, float(v))) for v in t["box"])
            if max(x, y, w, h) > 1.0 or w <= 0 or h <= 0:
                continue
            targets.append({"label": ai._s(t.get("label"), 80), "box": [x, y, min(w, 1 - x), min(h, 1 - y)]})
        except (KeyError, TypeError, ValueError):
            continue
    steps = []
    for s in (res.get("steps") or [])[:8]:
        tg = s.get("target") if isinstance(s, dict) else None
        steps.append({"text": ai._s(s.get("text") if isinstance(s, dict) else s, 300), "target": tg if isinstance(tg, int) and 0 <= tg < len(targets) else None})
    out = {"app": ai._s(res.get("app"), 160), "answer": ai._s(res.get("answer"), 3000), "subject": ai._s(res.get("subject"), 60) or "General", "topic": ai._s(res.get("topic"), 100),
           "targets": targets, "steps": steps, "teach": ai._s(res.get("teach"), 120), "caution": ai._s(res.get("caution"), 300), "demo": bool(res.get("demo"))}
    log_activity(u["id"], "assistant", out["subject"], out["topic"])
    return ok(out)


# ---------------------------------------------------------------- conversations & lessons
async def conversations(request: Request) -> Response:
    u = user_of(request)
    rows = db.q("SELECT c.*, (SELECT COUNT(*) FROM lessons l WHERE l.conv_id = c.id) n FROM conversations c WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100", (u["id"],))
    return ok(rows)


async def conversation(request: Request) -> Response:
    u = user_of(request)
    cid = int(request.path_params["id"])
    c = db.one("SELECT * FROM conversations WHERE id = ? AND user_id = ?", (cid, u["id"]))
    if not c:
        raise ApiError("Conversation not found.", 404)
    if request.method == "DELETE":
        db.run("DELETE FROM messages WHERE conv_id = ?", (cid,))
        db.run("DELETE FROM lessons WHERE conv_id = ? AND saved = 0", (cid,))
        db.run("UPDATE lessons SET conv_id = NULL WHERE conv_id = ?", (cid,))
        db.run("DELETE FROM conversations WHERE id = ?", (cid,))
        return ok()
    msgs = db.q("SELECT role, content, created_at FROM messages WHERE conv_id = ? ORDER BY id", (cid,))
    lessons = {l["id"]: l for l in db.q("SELECT id, data, saved FROM lessons WHERE conv_id = ?", (cid,))}
    turns = []
    for m in msgs:
        if m["role"] == "user":
            turns.append({"role": "user", "text": m["content"]})
        else:
            meta = db.loads(m["content"], {})
            l = lessons.get(meta.get("lesson_id"))
            if l:
                turns.append({"role": "assistant", "lesson_id": l["id"], "saved": bool(l["saved"]), "lesson": public_lesson(db.loads(l["data"], {}))})
    return ok({**c, "turns": turns})


async def lessons(request: Request) -> Response:
    u = user_of(request)
    saved = request.query_params.get("saved") == "1"
    rows = db.q(f"SELECT id, conv_id, title, subject, topic, saved, created_at, demo, data FROM lessons WHERE user_id = ? {'AND saved = 1' if saved else ''} ORDER BY created_at DESC LIMIT 300", (u["id"],))
    for r in rows:
        d = db.loads(r.pop("data"), {})
        r["summary"] = d.get("summary", "")[:280]
        r["kind"] = d.get("kind")
        r["steps"] = len(d.get("steps", []))
    return ok(rows)


async def lesson(request: Request) -> Response:
    u = user_of(request)
    lid = int(request.path_params["id"])
    l = db.one("SELECT * FROM lessons WHERE id = ? AND user_id = ?", (lid, u["id"]))
    if not l:
        raise ApiError("Lesson not found.", 404)
    if request.method == "DELETE":
        db.run("DELETE FROM lessons WHERE id = ?", (lid,))
        return ok()
    if request.method == "PUT":
        b = await body(request, LessonEdit)
        if b.title is not None:
            d = db.loads(l["data"], {})
            d["title"] = b.title
            db.run("UPDATE lessons SET title = ?, data = ? WHERE id = ?", (b.title, db.dumps(d), lid))
        if b.saved is not None:
            db.run("UPDATE lessons SET saved = ? WHERE id = ?", (int(b.saved), lid))
        l = db.one("SELECT * FROM lessons WHERE id = ?", (lid,))
    return ok({"id": l["id"], "conv_id": l["conv_id"], "saved": bool(l["saved"]), "demo": bool(l["demo"]), "lesson": public_lesson(db.loads(l["data"], {}))})


# ---------------------------------------------------------------- documents
def _b64(s: str) -> bytes:
    if "," in s[:100] and s.startswith("data:"):
        s = s.split(",", 1)[1]
    try:
        raw = base64.b64decode(s, validate=True)
    except ValueError:
        raise ApiError("File data is not valid base64.") from None
    if len(raw) > MAX_UPLOAD:
        raise ApiError(f"File is larger than {MAX_UPLOAD // 1048576} MB.", 413)
    return raw


def _check_file(name: str, mime: str, raw: bytes) -> str:
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    mime = (mime or EXT_MIME.get(ext, "")).split(";")[0].strip().lower()
    if mime == "image/jpg":
        mime = "image/jpeg"
    if mime not in ALLOWED_MIME:
        raise ApiError("Unsupported file type. Use PDF, PNG, JPG, WEBP, TXT, MD, CSV or JSON.", 415)
    if mime in MAGIC and not any(raw.startswith(m) for m in MAGIC[mime]):
        raise ApiError("File contents don't match its type.", 415)
    if mime.startswith("text/") or mime == "application/json":
        try:
            raw.decode("utf-8")
        except UnicodeDecodeError:
            raise ApiError("Text files must be UTF-8.", 415) from None
    return mime


async def documents(request: Request) -> Response:
    u = user_of(request)
    if request.method == "POST":
        form = await request.form(max_files=1, max_fields=5)
        f = form.get("file")
        if f is None or not hasattr(f, "read"):
            raise ApiError("No file uploaded.")
        raw = await f.read(MAX_UPLOAD + 1)
        if len(raw) > MAX_UPLOAD:
            raise ApiError(f"File is larger than {MAX_UPLOAD // 1048576} MB.", 413)
        name = Path(f.filename or "file").name[:200]
        mime = _check_file(name, f.content_type or "", raw)
        did = db.run("INSERT INTO documents(user_id, name, mime, size, data, created_at) VALUES (?,?,?,?,?,?)", (u["id"], name, mime, len(raw), raw, db.now()))
        return ok({"id": did, "name": name, "mime": mime, "size": len(raw)})
    return ok(db.q("SELECT id, name, mime, size, created_at FROM documents WHERE user_id = ? ORDER BY created_at DESC", (u["id"],)))


async def document(request: Request) -> Response:
    u = user_of(request)
    did = int(request.path_params["id"])
    d = db.one("SELECT * FROM documents WHERE id = ? AND user_id = ?", (did, u["id"]))
    if not d:
        raise ApiError("Document not found.", 404)
    if request.method == "DELETE":
        db.run("DELETE FROM documents WHERE id = ?", (did,))
        return ok()
    return Response(d["data"], media_type=d["mime"], headers={"Content-Disposition": f'inline; filename="{d["name"]}"', "X-Content-Type-Options": "nosniff"})


# ---------------------------------------------------------------- goals & paths
async def goals(request: Request) -> Response:
    u = user_of(request)
    if request.method == "POST":
        b = await body(request, GoalIn)
        ms = b.milestones
        subject = ""
        if ms is None and b.auto:
            rate_limit(u["id"])
            try:
                raw = ai.generate_json(ai.milestones_prompt(b.title, b.deadline, learner_ctx(u["id"])), task="milestones", hint=b.title)
                ms = [{"title": ai._s(m.get("title"), 160), "topic": ai._s(m.get("topic"), 100), "done": False} for m in (raw.get("milestones") or [])[:8] if isinstance(m, dict) and m.get("title")]
                subject = ai._s(raw.get("subject"), 60)
            except ai.AIError:
                ms = []
        ms = [{"title": ai._s(m.get("title"), 160), "topic": ai._s(m.get("topic"), 100), "done": bool(m.get("done"))} for m in (ms or []) if m.get("title")]
        gid = db.run("INSERT INTO goals(user_id, title, deadline, milestones, created_at) VALUES (?,?,?,?,?)", (u["id"], b.title, b.deadline, db.dumps(ms), db.now()))
        if subject or ms:
            db.run("INSERT INTO paths(user_id, title, subject, topics, created_at) VALUES (?,?,?,?,?)", (u["id"], b.title, subject, db.dumps([{"title": m["title"], "topic": m["topic"], "goal_id": gid} for m in ms]), db.now()))
        return ok({"id": gid})
    rows = db.q("SELECT * FROM goals WHERE user_id = ? ORDER BY CASE WHEN deadline = '' THEN 1 ELSE 0 END, deadline", (u["id"],))
    for r in rows:
        r["milestones"] = db.loads(r["milestones"], [])
    return ok(rows)


async def goal(request: Request) -> Response:
    u = user_of(request)
    gid = int(request.path_params["id"])
    g = db.one("SELECT * FROM goals WHERE id = ? AND user_id = ?", (gid, u["id"]))
    if not g:
        raise ApiError("Goal not found.", 404)
    if request.method == "DELETE":
        db.run("DELETE FROM goals WHERE id = ?", (gid,))
        return ok()
    b = await body(request, GoalIn)
    ms = [{"title": ai._s(m.get("title"), 160), "topic": ai._s(m.get("topic"), 100), "done": bool(m.get("done"))} for m in (b.milestones or []) if m.get("title")]
    db.run("UPDATE goals SET title = ?, deadline = ?, milestones = ? WHERE id = ?", (b.title, b.deadline, db.dumps(ms), gid))
    return ok()


async def paths(request: Request) -> Response:
    u = user_of(request)
    if request.method == "POST":
        b = await body(request, PathIn)
        pid = db.run("INSERT INTO paths(user_id, title, subject, topics, created_at) VALUES (?,?,?,?,?)", (u["id"], b.title, b.subject, db.dumps(b.topics), db.now()))
        return ok({"id": pid})
    rows = db.q("SELECT * FROM paths WHERE user_id = ? ORDER BY created_at DESC", (u["id"],))
    m = {x["topic"].lower(): x for x in mastery_table(u["id"])}
    for r in rows:
        r["topics"] = db.loads(r["topics"], [])
        for t in r["topics"]:
            t["mastery"] = m.get((t.get("topic") or "").lower(), {}).get("status", "not started")
    return ok(rows)


async def path_del(request: Request) -> Response:
    u = user_of(request)
    db.run("DELETE FROM paths WHERE id = ? AND user_id = ?", (int(request.path_params["id"]), u["id"]))
    return ok()


# ---------------------------------------------------------------- progress, events, data control
async def events(request: Request) -> Response:
    u = user_of(request)
    b = await body(request, Event)
    log_activity(u["id"], b.kind, b.subject, b.topic, min(b.seconds, 120))
    return ok()


async def progress_route(request: Request) -> Response:
    return ok(progress(user_of(request)["id"]))


async def recs_route(request: Request) -> Response:
    return ok(recommendations(user_of(request)["id"]))


async def data_route(request: Request) -> Response:
    u = user_of(request)
    uid = u["id"]
    if request.method == "DELETE":
        scope = request.query_params.get("scope", "learning")
        if scope == "demo":
            clear_demo(uid)
        elif scope == "account":
            db.delete_user_data(uid, keep_account=False)
            r = ok()
            r.delete_cookie(COOKIE, path="/")
            return r
        else:
            db.delete_user_data(uid, keep_account=True)
        return ok()
    export = {"exported_at": db.now(), "user": u, "profile": profile(uid)}
    for t in ("conversations", "messages", "lessons", "evidence", "quizzes", "activity", "goals", "paths"):
        rows = db.q(f"SELECT * FROM {t} WHERE user_id = ? ORDER BY id", (uid,))
        for r in rows:
            for k in ("data", "milestones", "topics"):
                if k in r and isinstance(r[k], str):
                    r[k] = db.loads(r[k], r[k])
        export[t] = rows
    export["documents"] = db.q("SELECT id, name, mime, size, created_at FROM documents WHERE user_id = ?", (uid,))
    if request.query_params.get("download"):
        return Response(json.dumps(export, ensure_ascii=False, indent=1), media_type="application/json", headers={"Content-Disposition": 'attachment; filename="my-learning-data.json"'})
    return ok({k: (v if k in ("user", "profile", "exported_at") else len(v)) for k, v in export.items()} | {"evidence_rows": export["evidence"][-50:], "activity_days": db.q("SELECT day, SUM(seconds) s, COUNT(*) n FROM activity WHERE user_id = ? GROUP BY day ORDER BY day DESC LIMIT 30", (uid,))})


async def evidence_del(request: Request) -> Response:
    u = user_of(request)
    db.run("DELETE FROM evidence WHERE id = ? AND user_id = ?", (int(request.path_params["id"]), u["id"]))
    return ok()


async def demo_route(request: Request) -> Response:
    u = user_of(request)
    if request.method == "DELETE":
        clear_demo(u["id"])
        return ok()
    load_demo(u["id"])
    return ok()


async def tts(request: Request) -> Response:
    """Optional neural voice via edge-tts (free, no key). The browser falls back to its built-in speech."""
    user_of(request)
    try:
        import edge_tts
    except ImportError:
        raise ApiError("Neural voice is not installed (pip install edge-tts). Using the browser voice instead.", 501) from None
    b = await request.json()
    text = str(b.get("text", ""))[:600]
    voice = {"en": "en-US-AriaNeural", "en-m": "en-US-GuyNeural", "uz": "uz-UZ-MadinaNeural", "ru": "ru-RU-SvetlanaNeural"}.get(str(b.get("voice", "en")), "en-US-AriaNeural")
    audio = b""
    async for chunk in edge_tts.Communicate(text, voice).stream():
        if chunk["type"] == "audio":
            audio += chunk["data"]
    return Response(audio, media_type="audio/mpeg")


# ---------------------------------------------------------------- demo data (always flagged demo=1)
def clear_demo(uid: int) -> None:
    db.run("DELETE FROM messages WHERE user_id = ? AND conv_id IN (SELECT id FROM conversations WHERE user_id = ? AND demo = 1)", (uid, uid))
    for t in ("conversations", "lessons", "evidence", "quizzes", "activity", "goals", "paths"):
        db.run(f"DELETE FROM {t} WHERE user_id = ? AND demo = 1", (uid,))


def load_demo(uid: int) -> None:
    clear_demo(uid)
    rnd = random.Random(uid)
    t0 = db.now()
    topics = [("Programming", "Recursion", "Explain recursion in Python"), ("Economics", "Supply and demand", "Teach me supply and demand"),
              ("Mathematics", "Quadratic equations", "Solve x^2 - x - 6 = 0"), ("Biology", "Photosynthesis", "How does photosynthesis work?"),
              ("English", "Present Perfect", "When do I use the present perfect?")]
    for i, (subj, topic, q) in enumerate(topics):
        raw = mock.respond("ask", q, [])
        lesson = ai.check_lesson(raw)
        lesson["demo"] = True
        at = t0 - (12 - i * 2) * 86400
        cid = db.run("INSERT INTO conversations(user_id, title, subject, topic, created_at, updated_at, demo) VALUES (?,?,?,?,?,?,1)", (uid, lesson["title"], subj, lesson["topic"], at, at))
        db.run("INSERT INTO messages(conv_id, user_id, role, content, created_at) VALUES (?,?,?,?,?)", (cid, uid, "user", q, at))
        lid = db.run("INSERT INTO lessons(user_id, conv_id, title, subject, topic, data, saved, created_at, demo) VALUES (?,?,?,?,?,?,?,?,1)", (uid, cid, lesson["title"], subj, lesson["topic"], db.dumps(lesson), int(i < 3), at))
        db.run("INSERT INTO messages(conv_id, user_id, role, content, created_at) VALUES (?,?,?,?,?)", (cid, uid, "assistant", db.dumps({"lesson_id": lid, "title": lesson["title"], "summary": lesson["summary"]}), at))
    for d in range(21):
        if rnd.random() < 0.72 or d < 2:
            day = (date.today() - timedelta(days=d)).isoformat()
            subj, topic, _ = topics[rnd.randrange(len(topics))]
            db.run("INSERT INTO activity(user_id, day, subject, topic, kind, seconds, created_at, demo) VALUES (?,?,?,?,?,?,?,1)", (uid, day, subj, topic, "study", rnd.randint(8, 45) * 60, t0 - d * 86400))
    quiz_plan = [("Programming", "Recursion", [(2, 5, 11), (4, 5, 6), (5, 5, 2)]), ("Economics", "Supply and demand", [(1, 4, 9), (2, 4, 5)]),
                 ("Mathematics", "Quadratic equations", [(3, 4, 8), (4, 4, 4)]), ("Biology", "Photosynthesis", [(2, 2, 3)])]
    for subj, topic, runs in quiz_plan:
        for c, n, ago in runs:
            at = t0 - ago * 86400
            db.run("INSERT INTO quizzes(user_id, subject, topic, data, created_at, submitted_at, score, demo) VALUES (?,?,?,?,?,?,?,1)", (uid, subj, topic, db.dumps({"questions": [], "demo": True}), at, at, c / n))
            db.run("INSERT INTO evidence(user_id, subject, topic, kind, correct, total, created_at, demo) VALUES (?,?,?,?,?,?,?,1)", (uid, subj, topic, "quiz", c, n, at))
    deadline = (date.today() + timedelta(days=24)).isoformat()
    ms = [{"title": "Understand recursion and the call stack", "topic": "Recursion", "done": True}, {"title": "Lists, dictionaries and loops", "topic": "Python data structures", "done": False},
          {"title": "Write 5 small programs", "topic": "Python practice", "done": False}, {"title": "Build a mini project", "topic": "Python project", "done": False}]
    db.run("INSERT INTO goals(user_id, title, deadline, milestones, created_at, demo) VALUES (?,?,?,?,?,1)", (uid, "Become confident in Python basics", deadline, db.dumps(ms), t0))
    ms2 = [{"title": "Supply and demand", "topic": "Supply and demand", "done": True}, {"title": "Price elasticity", "topic": "Price elasticity", "done": False}, {"title": "Market structures", "topic": "Market structures", "done": False}]
    db.run("INSERT INTO goals(user_id, title, deadline, milestones, created_at, demo) VALUES (?,?,?,?,?,1)", (uid, "Pass the microeconomics midterm", (date.today() + timedelta(days=9)).isoformat(), db.dumps(ms2), t0))
    db.run("INSERT INTO paths(user_id, title, subject, topics, created_at, demo) VALUES (?,?,?,?,?,1)", (uid, "Become confident in Python basics", "Programming", db.dumps([{"title": m["title"], "topic": m["topic"]} for m in ms]), t0))


# ---------------------------------------------------------------- app
async def index(request: Request) -> Response:
    return FileResponse(WEB / "index.html", headers={"Cache-Control": "no-cache"})


class Guard(BaseHTTPMiddleware):
    """JSON errors, a simple CSRF guard (custom header on writes) and security headers."""

    async def dispatch(self, request: Request, call_next):  # type: ignore[override]
        if request.url.path.startswith("/api/") and request.method in ("POST", "PUT", "DELETE") and request.headers.get("x-companion") != "1":
            return JSONResponse({"error": "Missing request header."}, status_code=403)
        try:
            resp = await call_next(request)
        except ApiError as e:
            resp = JSONResponse({"error": str(e)}, status_code=e.status)
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("Referrer-Policy", "same-origin")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        return resp


def _wrap(fn):
    async def inner(request: Request) -> Response:
        try:
            return await fn(request)
        except ApiError as e:
            return JSONResponse({"error": str(e)}, status_code=e.status)
    return inner


R = lambda path, fn, methods=("GET",): Route(path, _wrap(fn), methods=list(methods))  # noqa: E731

routes = [
    Route("/", index),
    R("/api/status", status),
    R("/api/auth/register", register, ["POST"]), R("/api/auth/login", login, ["POST"]), R("/api/auth/demo", demo_login, ["POST"]),
    R("/api/auth/logout", logout, ["POST"]), R("/api/auth/me", me),
    R("/api/profile", profile_route, ["GET", "PUT"]),
    R("/api/ask", ask, ["POST"]), R("/api/check", check, ["POST"]),
    R("/api/quiz", quiz_new, ["POST"]), R("/api/quiz/{id:int}/submit", quiz_submit, ["POST"]),
    R("/api/assistant", assistant, ["POST"]),
    R("/api/conversations", conversations), R("/api/conversations/{id:int}", conversation, ["GET", "DELETE"]),
    R("/api/lessons", lessons), R("/api/lessons/{id:int}", lesson, ["GET", "PUT", "DELETE"]),
    R("/api/documents", documents, ["GET", "POST"]), R("/api/documents/{id:int}", document, ["GET", "DELETE"]),
    R("/api/goals", goals, ["GET", "POST"]), R("/api/goals/{id:int}", goal, ["PUT", "DELETE"]),
    R("/api/paths", paths, ["GET", "POST"]), R("/api/paths/{id:int}", path_del, ["DELETE"]),
    R("/api/events", events, ["POST"]), R("/api/progress", progress_route), R("/api/recommendations", recs_route),
    R("/api/data", data_route, ["GET", "DELETE"]), R("/api/evidence/{id:int}", evidence_del, ["DELETE"]),
    R("/api/demo", demo_route, ["POST", "DELETE"]), R("/api/tts", tts, ["POST"]),
    Mount("/static", StaticFiles(directory=str(WEB)), name="static"),
]

app = Starlette(routes=routes, middleware=[Middleware(Guard)])
