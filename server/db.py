"""Storage: Neon / any PostgreSQL when DATABASE_URL is set (use this on Vercel), Turso when TURSO_* is set, otherwise a local SQLite file. Every table is scoped by user_id; demo rows carry demo=1 so the UI can label them.

The schema is plain SQL so it can move to PostgreSQL later without changing the API layer.
"""

from __future__ import annotations

import base64
import json
import sqlite3
import urllib.error
import urllib.request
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


# ---------------------------------------------------------------- backend 1: Turso (hosted SQLite over HTTPS)
# Used when TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are set, e.g. on Vercel, where local files don't persist.
TURSO_URL = os.environ.get("TURSO_DATABASE_URL", "").strip().replace("libsql://", os.environ.get("TURSO_SCHEME", "https") + "://").rstrip("/")
TURSO_TOKEN = os.environ.get("TURSO_AUTH_TOKEN", "").strip()
PG_URL = (os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL") or "").strip()
BACKEND = "postgres" if PG_URL.startswith(("postgres://", "postgresql://")) else "turso" if TURSO_URL and TURSO_TOKEN else "sqlite"

# ---------------------------------------------------------------- backend 0: PostgreSQL (Neon)
# Same tables as SQLite, Postgres types. INTEGER (not BIGINT) for counters so SUM() comes back as an int, not a Decimal.
SCHEMA_PG = SCHEMA.replace("user_id INTEGER PRIMARY KEY", "user_id BIGINT PRIMARY KEY").replace("  id INTEGER PRIMARY KEY,", "  id BIGSERIAL PRIMARY KEY,") \
    .replace("user_id INTEGER NOT NULL", "user_id BIGINT NOT NULL").replace("conv_id INTEGER", "conv_id BIGINT") \
    .replace(" REAL", " DOUBLE PRECISION").replace("BLOB", "BYTEA")
_NO_ID = {"sessions", "profiles"}
_pg = None


def _pg_conn():
    global _pg
    if _pg is None or _pg.closed:
        import psycopg
        from psycopg.rows import dict_row
        # prepare_threshold=None: works through Neon's connection pooler (PgBouncer)
        _pg = psycopg.connect(PG_URL, autocommit=True, prepare_threshold=None, row_factory=dict_row, connect_timeout=15)
    return _pg


def _pg_sql(sql: str) -> str:
    return sql.replace("%", "%%").replace("?", "%s")


def _pg_exec(sql: str, args: tuple | list = (), fetch: bool = False) -> Any:
    global _pg
    import psycopg
    for attempt in (0, 1):
        try:
            with _lock:
                cur = _pg_conn().execute(_pg_sql(sql), list(args))
                return cur.fetchall() if fetch else None
        except psycopg.OperationalError:  # Neon closes idle connections; reconnect once
            _pg = None
            if attempt:
                raise
    return None



def _arg(v: Any) -> dict[str, Any]:
    if v is None:
        return {"type": "null"}
    if isinstance(v, bool):
        return {"type": "integer", "value": str(int(v))}
    if isinstance(v, int):
        return {"type": "integer", "value": str(v)}
    if isinstance(v, float):
        return {"type": "float", "value": v}
    if isinstance(v, (bytes, bytearray, memoryview)):
        return {"type": "blob", "base64": base64.b64encode(bytes(v)).decode().rstrip("=")}
    return {"type": "text", "value": str(v)}


def _val(c: dict[str, Any]) -> Any:
    t = c.get("type")
    if t == "null":
        return None
    if t == "integer":
        return int(c["value"])
    if t == "float":
        return float(c["value"])
    if t == "blob":
        b64 = c.get("base64", "")
        return base64.b64decode(b64 + "=" * (-len(b64) % 4))
    return c.get("value")


def _turso(stmts: list[tuple[str, Any]]) -> list[dict[str, Any]]:
    reqs = [{"type": "execute", "stmt": {"sql": sql, "args": [_arg(a) for a in args]}} for sql, args in stmts] + [{"type": "close"}]
    req = urllib.request.Request(TURSO_URL + "/v2/pipeline", data=json.dumps({"requests": reqs}).encode(),
                                 headers={"Authorization": "Bearer " + TURSO_TOKEN, "Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Database error ({e.code}): {e.read().decode()[:300]}") from None
    out = []
    for res in data.get("results", [])[:len(stmts)]:
        if res.get("type") != "ok":
            raise RuntimeError("Database error: " + str((res.get("error") or {}).get("message", res))[:300])
        out.append(res["response"]["result"])
    return out


def _rows(result: dict[str, Any]) -> list[dict[str, Any]]:
    cols = [c.get("name") for c in result.get("cols", [])]
    return [{k: _val(v) for k, v in zip(cols, row)} for row in result.get("rows", [])]


# ---------------------------------------------------------------- backend 2: local SQLite file
_con: sqlite3.Connection | None = None


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(exist_ok=True)
    con = sqlite3.connect(DB_PATH, check_same_thread=False)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    return con


if BACKEND == "postgres":
    for _st in SCHEMA_PG.split(";"):
        if _st.strip():
            _pg_exec(_st.strip())
elif BACKEND == "turso":
    _turso([(st.strip(), ()) for st in SCHEMA.split(";") if st.strip()])
else:
    _con = connect()
    _con.executescript(SCHEMA)


def q(sql: str, args: tuple | list = ()) -> list[dict[str, Any]]:
    if BACKEND == "postgres":
        return [{k: (bytes(v) if isinstance(v, memoryview) else v) for k, v in r.items()} for r in _pg_exec(sql, args, fetch=True)]
    if BACKEND == "turso":
        return _rows(_turso([(sql, args)])[0])
    with _lock:
        rows = _con.execute(sql, args).fetchall()
    return [dict(r) for r in rows]


def one(sql: str, args: tuple | list = ()) -> dict[str, Any] | None:
    rows = q(sql, args)
    return rows[0] if rows else None


def run(sql: str, args: tuple | list = ()) -> int:
    if BACKEND == "postgres":
        import re
        m = re.match(r"\s*INSERT\s+INTO\s+(\w+)", sql, re.I)
        if m and m.group(1).lower() not in _NO_ID and "RETURNING" not in sql.upper():
            rows = _pg_exec(sql + " RETURNING id", args, fetch=True)
            return int(rows[0]["id"]) if rows else 0
        _pg_exec(sql, args)
        return 0
    if BACKEND == "turso":
        rid = _turso([(sql, args)])[0].get("last_insert_rowid")
        return int(rid or 0)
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
    stmts: list[tuple[str, Any]] = [("DELETE FROM messages WHERE user_id = ?", (user_id,))]
    for t in USER_TABLES:
        if t in ("messages", "sessions", "profiles") and keep_account:
            continue
        stmts.append((f"DELETE FROM {t} WHERE user_id = ?", (user_id,)))
    if not keep_account:
        stmts.append(("DELETE FROM users WHERE id = ?", (user_id,)))
    if BACKEND == "postgres":
        for sql, args in stmts:
            _pg_exec(sql, args)
        return
    if BACKEND == "turso":
        _turso(stmts)
        return
    with _lock:
        for sql, args in stmts:
            _con.execute(sql, args)
        _con.commit()
