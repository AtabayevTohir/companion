"""SQLite storage. Every table is scoped by user_id; demo rows carry demo=1 so the UI can label them.

The schema is plain SQL so it can move to PostgreSQL later without changing the API layer.
"""

from __future__ import annotations

import json
import sqlite3
import threading
import time
import os
from pathlib import Path
from typing import Any

# Vercel and similar hosts only allow writing to /tmp (and it is wiped when the server sleeps).
DB_PATH = Path(os.environ.get("COMPANION_DB") or ("/tmp/companion.db" if os.environ.get("VERCEL") else Path(__file__).with_name("data") / "companion.db"))
_lock = threading.Lock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, pw_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires REAL NOT NULL);
CREATE TABLE IF NOT EXISTS profiles (user_id INTEGER PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT, subject TEXT, topic TEXT,
  created_at REAL NOT NULL, updated_at REAL NOT NULL, demo INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, conv_id INTEGER NOT NULL, user_id INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS lessons (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, conv_id INTEGER, title TEXT, subject TEXT, topic TEXT,
  data TEXT NOT NULL, saved INTEGER DEFAULT 0, created_at REAL NOT NULL, demo INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS evidence (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, subject TEXT, topic TEXT, kind TEXT, correct INTEGER, total INTEGER,
  created_at REAL NOT NULL, demo INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS quizzes (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, subject TEXT, topic TEXT, data TEXT NOT NULL,
  created_at REAL NOT NULL, submitted_at REAL, score REAL, demo INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, day TEXT NOT NULL, subject TEXT, topic TEXT, kind TEXT, seconds INTEGER,
  created_at REAL NOT NULL, demo INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT NOT NULL, deadline TEXT, milestones TEXT NOT NULL,
  created_at REAL NOT NULL, demo INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS paths (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT NOT NULL, subject TEXT, topics TEXT NOT NULL,
  created_at REAL NOT NULL, demo INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  data BLOB NOT NULL, created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_ev_user ON evidence(user_id, topic);
CREATE INDEX IF NOT EXISTS ix_act_user ON activity(user_id, day);
CREATE INDEX IF NOT EXISTS ix_msg_conv ON messages(conv_id);
"""

USER_TABLES = ["profiles", "conversations", "messages", "lessons", "evidence", "quizzes", "activity", "goals", "paths", "documents", "sessions"]


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(exist_ok=True)
    con = sqlite3.connect(DB_PATH, check_same_thread=False)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    return con


_con = connect()
_con.executescript(SCHEMA)


def q(sql: str, args: tuple | list = ()) -> list[dict[str, Any]]:
    with _lock:
        rows = _con.execute(sql, args).fetchall()
    return [dict(r) for r in rows]


def one(sql: str, args: tuple | list = ()) -> dict[str, Any] | None:
    rows = q(sql, args)
    return rows[0] if rows else None


def run(sql: str, args: tuple | list = ()) -> int:
    with _lock:
        cur = _con.execute(sql, args)
        _con.commit()
        return int(cur.lastrowid or 0)


def now() -> float:
    return time.time()


def today() -> str:
    return time.strftime("%Y-%m-%d", time.localtime())


def dumps(v: Any) -> str:
    return json.dumps(v, ensure_ascii=False)


def loads(s: str | None, default: Any = None) -> Any:
    if not s:
        return default
    try:
        return json.loads(s)
    except ValueError:
        return default


def delete_user_data(user_id: int, keep_account: bool = True) -> None:
    with _lock:
        _con.execute("DELETE FROM messages WHERE user_id = ?", (user_id,))
        for t in USER_TABLES:
            if t in ("messages", "sessions") and keep_account:
                continue
            if t == "profiles" and keep_account:
                continue
            _con.execute(f"DELETE FROM {t} WHERE user_id = ?", (user_id,))
        if not keep_account:
            _con.execute("DELETE FROM users WHERE id = ?", (user_id,))
        _con.commit()
