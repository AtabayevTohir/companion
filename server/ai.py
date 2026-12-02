"""AI layer: provider abstraction (Gemini, Groq, mock), prompts, and checking of model output.

Keys come from the server environment / .env only; they never reach the browser.
"""

from __future__ import annotations

import ast
import json
import math
import os
import re
import time
import urllib.error
import urllib.request
from typing import Any

from . import mock

SYM_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
PLACEHOLDER_RE = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)\}")


class AIError(Exception):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- config
def load_env() -> None:
    env = os.path.join(os.path.dirname(os.path.dirname(__file__)), ".env")
    if not os.path.exists(env):
        return
    for line in open(env, encoding="utf-8"):
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env()


def _keys() -> dict[str, str]:
    k = {"gemini": os.environ.get("GEMINI_API_KEY", "").strip(), "groq": os.environ.get("GROQ_API_KEY", "").strip(), "openai": os.environ.get("OPENAI_API_KEY", "").strip()}
    # a ChatGPT/OpenAI key ("sk-...") pasted into the Gemini slot still works
    if k["gemini"].startswith("sk-") and not k["openai"]:
        k["openai"], k["gemini"] = k["gemini"], ""
    if k["groq"].startswith("sk-") and not k["openai"]:
        k["openai"], k["groq"] = k["groq"], ""
    return k


def config() -> dict[str, Any]:
    provider = os.environ.get("AI_PROVIDER", "").lower().strip()
    k = _keys()
    if provider not in ("gemini", "groq", "openai", "mock") or (provider != "mock" and not k.get(provider)):
        provider = "openai" if k["openai"] else "gemini" if k["gemini"] else "groq" if k["groq"] else "mock"
    return {"provider": provider, "model": os.environ.get("AI_MODEL", "").strip(), "mock": provider == "mock"}


# ---------------------------------------------------------------- safe math (no eval)
_FUNCS = {
    "sqrt": math.sqrt, "abs": abs, "exp": math.exp, "ln": math.log, "log": math.log10, "log10": math.log10, "log2": math.log2,
    "sin": lambda d: math.sin(math.radians(d)), "cos": lambda d: math.cos(math.radians(d)), "tan": lambda d: math.tan(math.radians(d)),
    "asin": lambda x: math.degrees(math.asin(x)), "acos": lambda x: math.degrees(math.acos(x)), "atan": lambda x: math.degrees(math.atan(x)),
    "round": round, "floor": math.floor, "ceil": math.ceil,
}
_CONSTS = {"pi": math.pi, "e_const": math.e}


def normalize_expr(s: str) -> str:
    s = str(s)
    for a, b in (("·", "*"), ("×", "*"), ("∙", "*"), ("÷", "/"), ("−", "-"), ("–", "-"), ("²", "^2"), ("³", "^3"), ("π", "pi")):
        s = s.replace(a, b)
    s = re.sub(r"√\s*\(", "sqrt(", s)
    s = re.sub(r"(\d),(\d)", r"\1.\2", s)
    return s.replace("^", "**")


def safe_eval(expr: str, env: dict[str, float]) -> float:
    src = normalize_expr(expr)
    if len(src) > 300:
        raise ValueError("expression too long")
    tree = ast.parse(src, mode="eval")

    def ev(n: ast.AST) -> float:
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)) and not isinstance(n.value, bool):
            return float(n.value)
        if isinstance(n, ast.BinOp) and isinstance(n.op, (ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow, ast.Mod)):
            a, b = ev(n.left), ev(n.right)
            if isinstance(n.op, ast.Pow) and abs(b) > 100:
                raise ValueError("power too large")
            if isinstance(n.op, ast.Add):
                return a + b
            if isinstance(n.op, ast.Sub):
                return a - b
            if isinstance(n.op, ast.Mult):
                return a * b
            if isinstance(n.op, ast.Div):
                return a / b
            if isinstance(n.op, ast.Mod):
                return a % b
            return a ** b
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, (ast.USub, ast.UAdd)):
            v = ev(n.operand)
            return -v if isinstance(n.op, ast.USub) else v
        if isinstance(n, ast.Name):
            if n.id in env:
                return float(env[n.id])
            if n.id in _CONSTS:
                return _CONSTS[n.id]
            raise ValueError(f"unknown value: {n.id}")
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in _FUNCS and len(n.args) == 1 and not n.keywords:
            return float(_FUNCS[n.func.id](ev(n.args[0])))
        raise ValueError("unsupported expression")

    v = ev(tree)
    if not isinstance(v, (int, float)) or math.isnan(v) or math.isinf(v):
        raise ValueError("result is not a finite number")
    return float(v)


def fmt(v: float) -> str:
    if not isinstance(v, (int, float)) or math.isnan(v) or math.isinf(v):
        return "?"
    a = abs(v)
    if a != 0 and (a >= 1e6 or a < 1e-3):
        m, e = f"{v:.2e}".split("e")
        return f"{m.rstrip('0').rstrip('.')}×10^{int(e)}"
    r = round(v, 1) if a >= 100 else round(v, 2) if a >= 10 else round(v, 3)
    return str(int(r)) if float(r).is_integer() else str(r)


# ---------------------------------------------------------------- output checking
def _s(v: Any, n: int = 4000) -> str:
    return str(v)[:n] if v is not None else ""


def _fill(v: Any, env: dict[str, float]) -> Any:
    if isinstance(v, str):
        return PLACEHOLDER_RE.sub(lambda m: fmt(env[m.group(1)]) if m.group(1) in env else m.group(0), v)
    if isinstance(v, list):
        return [_fill(x, env) for x in v]
    if isinstance(v, dict):
        return {k: _fill(x, env) for k, x in v.items()}
    return v


def _check(c: Any, env: dict[str, float]) -> dict[str, Any] | None:
    if not isinstance(c, dict):
        return None
    t = c.get("type") if c.get("type") in ("choice", "number", "short") else "choice"
    out: dict[str, Any] = {"type": t, "q": _s(c.get("q") or c.get("question"), 400), "hint": _s(c.get("hint"), 400), "why": _s(c.get("why") or c.get("explanation"), 600)}
    if not out["q"]:
        return None
    if t == "choice":
        ch = [_s(x, 200) for x in (c.get("choices") or c.get("options") or [])][:5]
        if len(ch) < 2:
            return None
        try:
            ans = int(c.get("answer", c.get("correct", 0)))
        except (TypeError, ValueError):
            ans = 0
        out.update(choices=ch, answer=max(0, min(len(ch) - 1, ans)))
    elif t == "number":
        ans = c.get("answer")
        if c.get("answer_expr"):
            try:
                ans = safe_eval(c["answer_expr"], env)
            except Exception:
                pass
        try:
            out.update(answer=float(ans), unit=_s(c.get("unit"), 30), tolerance=float(c.get("tolerance") or 0.02))
        except (TypeError, ValueError):
            return None
    else:
        acc = [_s(x, 120) for x in (c.get("accept") or [c.get("answer")]) if x]
        if not acc:
            return None
        out.update(accept=acc)
    return out


VISUAL_TYPES = {"flow", "cycle", "timeline", "mindmap", "table", "bar_chart", "pie", "graph", "number_line", "code", "array", "tree", "stack", "venn",
                "molecule", "triangle", "box", "list", "text", "eq", "emoji", "arrow", "vector", "line", "rect", "circle", "point", "curve", "poly", "polyline",
                "highlight", "mark_wrong", "erase"}
_VALIAS = {"flowchart": "flow", "diagram": "flow", "process": "flow", "mind_map": "mindmap", "concept_map": "mindmap", "bar": "bar_chart", "barchart": "bar_chart",
           "chart": "bar_chart", "pie_chart": "pie", "function": "graph", "plot": "graph", "line_graph": "graph", "numberline": "number_line", "equation": "eq",
           "formula": "eq", "math": "eq", "label": "text", "note": "box", "card": "box", "bullets": "list", "steps": "list", "matrix": "table", "grid": "table",
           "rectangle": "rect", "polygon": "poly", "venn_diagram": "venn", "callstack": "stack", "call_stack": "stack", "hierarchy": "tree", "dot": "point"}


def _norm_visual(v: Any) -> dict[str, Any] | None:
    """Accept common variations from different AI models (\"type\" instead of \"t\", aliases, missing type)."""
    if isinstance(v, str) and v.strip():
        return {"t": "box", "p": [1, 1, 18, 2.4], "s": v.strip()[:200], "c": "y"}
    if not isinstance(v, dict):
        return None
    v = dict(v)
    t = str(v.get("t") or v.get("type") or v.get("kind") or v.get("shape") or "").strip().lower().replace("-", "_").replace(" ", "_")
    t = _VALIAS.get(t, t)
    if t not in VISUAL_TYPES:
        t = ("flow" if v.get("nodes") else "table" if v.get("rows") else "timeline" if v.get("events") else "mindmap" if v.get("branches")
             else "code" if v.get("lines") else "graph" if v.get("curves") or v.get("expr") else "tree" if v.get("root") else "list" if v.get("items") else
             "box" if (v.get("s") or v.get("text")) else "")
    if not t:
        return None
    v["t"] = t
    if "s" not in v and isinstance(v.get("text"), str) and t in ("box", "text", "eq", "emoji"):
        v["s"] = v["text"]
    return v


def _plain(md: str) -> str:
    md = re.sub(r"```.*?```", " ", md or "", flags=re.S)
    return re.sub(r"[*_`#>]", "", md).strip()


def _auto_visual(step: dict[str, Any], i: int, raw_text: str) -> list[dict[str, Any]]:
    """Every teaching step gets something on the board, even if the model forgot to draw."""
    if step["calcs"]:
        return [{"t": "eq", "p": [1, 1.6 + k * 1.4], "s": f"{c['sym']} = {c['expr']} = {{{c['sym']}}}", "c": "y" if k == len(step["calcs"]) - 1 else "w"} for k, c in enumerate(step["calcs"][:6])]
    code = re.search(r"```(\w*)\n?(.*?)```", raw_text or "", re.S)
    if code:
        return [{"t": "code", "x": 1, "y": 1, "w": 13, "lang": code.group(1) or "code", "lines": code.group(2).rstrip().split("\n")[:16]}]
    text = _plain(step["text"] or step["say"])
    sentences = [x.strip() for x in re.split(r"(?<=[.!?])\s+", text) if x.strip()]
    items: list[dict[str, Any]] = [{"t": "erase", "target": "all"}, {"t": "box", "p": [1, 0.8, 18, 2.6], "s": (sentences[0] if sentences else text)[:180], "c": "y"}]
    points = step["notes"] or sentences[1:5]
    if points:
        items.append({"t": "list", "x": 1.5, "y": 4.2, "w": 17, "items": [p[:130] for p in points[:5]]})
    return items


def check_lesson(raw: Any, kind_default: str = "explain") -> dict[str, Any]:
    """Validate model output, recompute every calc with the safe evaluator, and fill {sym} placeholders."""
    if not isinstance(raw, dict):
        raise AIError("The AI answer was not valid JSON. Please try again.")
    env: dict[str, float] = {}
    givens = []
    for g in (raw.get("givens") or [])[:15]:
        if isinstance(g, dict) and SYM_RE.match(str(g.get("sym", ""))):
            try:
                env[g["sym"]] = float(g["value"])
                givens.append({"sym": g["sym"], "value": env[g["sym"]], "unit": _s(g.get("unit"), 30), "name": _s(g.get("name"), 60)})
            except (TypeError, ValueError):
                pass
    log, steps = [], []
    for i, st in enumerate((raw.get("steps") or [])[:12]):
        if not isinstance(st, dict):
            continue
        calcs = []
        for c in (st.get("calcs") or [])[:6]:
            if not isinstance(c, dict) or not SYM_RE.match(str(c.get("sym", ""))) or not c.get("expr"):
                continue
            status, note, val = "ok", "", None
            try:
                val = safe_eval(c["expr"], env)
            except Exception as e:  # noqa: BLE001 - any bad expression is reported, never executed
                status, note = "error", str(e)
            claimed = c.get("value")
            try:
                claimed = float(claimed) if claimed not in (None, "") else None
            except (TypeError, ValueError):
                claimed = None
            if status == "ok" and claimed is not None and abs(claimed - val) > max(abs(val) * 0.02, 1e-9):
                status, note = "fixed", f"AI said {fmt(claimed)}, correct value is {fmt(val)}"
            final = val if val is not None else claimed
            if final is not None:
                env[c["sym"]] = final
            calcs.append({"sym": c["sym"], "expr": _s(c["expr"], 200), "value": final, "unit": _s(c.get("unit"), 30), "status": status, "note": note})
            log.append({"step": i, "sym": c["sym"], "status": status, "note": note})
        vis_raw = st.get("visual") or st.get("visuals") or st.get("draw") or st.get("board") or []
        if isinstance(vis_raw, dict):
            vis_raw = [vis_raw]
        visual = [n for n in (_norm_visual(v) for v in vis_raw[:16]) if n]
        step = {
            "kind": st.get("kind") if st.get("kind") in ("explain", "calc", "check", "mistake", "summary", "example", "code") else "explain",
            "say": _s(st.get("say"), 400), "text": _s(st.get("text") or st.get("say"), 3000),
            "visual": visual, "notes": [_s(n, 160) for n in (st.get("notes") or [])[:5]], "calcs": calcs,
            "check": _check(st.get("check") or st.get("checkpoint"), env),
        }
        if not [v for v in visual if v["t"] not in ("highlight", "mark_wrong", "erase")] and not step["check"]:
            step["visual"] = visual + _auto_visual(step, i, str(st.get("text") or ""))
        steps.append(_fill(step, env))
    kind = raw.get("kind") if raw.get("kind") in ("answer", "explain", "solve", "lesson", "code", "review", "exam") else kind_default
    out = {
        "kind": kind, "title": _s(raw.get("title"), 120) or "Explanation", "subject": _s(raw.get("subject"), 60).strip().title() or "General",
        "topic": _s(raw.get("topic"), 80).strip() or _s(raw.get("title"), 80), "level": raw.get("level") if raw.get("level") in ("beginner", "intermediate", "advanced") else "intermediate",
        "summary": _fill(_s(raw.get("summary"), 4000), env), "givens": givens, "steps": steps,
        "next_topics": [_s(t, 80) for t in (raw.get("next_topics") or [])[:5]], "followups": [_s(t, 120) for t in (raw.get("followups") or [])[:4]],
        "answer": _fill(_s(raw.get("answer"), 400), env), "env": {k: v for k, v in env.items() if math.isfinite(v)}, "verification": {"total": len(log), "fixed": sum(1 for x in log if x["status"] == "fixed"), "errors": sum(1 for x in log if x["status"] == "error"), "log": log},
    }
    marks = []
    for m in (raw.get("marks") or [])[:6]:
        try:
            x, y, w, h = (max(0.0, min(1.0, float(v))) for v in m["box"])
            if w <= 0 or h <= 0:
                continue
            st = int(m.get("step") or 0)
            marks.append({"box": [x, y, min(w, 1 - x), min(h, 1 - y)], "label": _s(m.get("label"), 60), "step": max(0, st),
                          "style": m.get("style") if m.get("style") in ("box", "underline", "circle") else "box"})
        except (KeyError, TypeError, ValueError):
            continue
    out["marks"] = marks
    if not out["steps"] and out["summary"]:  # quick answers still get one picture on the board
        sents = [x.strip() for x in re.split(r"(?<=[.!?])\s+", _plain(out["summary"])) if x.strip()]
        vis = [{"t": "box", "p": [1, 0.8, 18, 2.6], "s": (sents[0] if sents else out["title"])[:180], "c": "y"}]
        if out["next_topics"]:
            vis.append({"t": "mindmap", "x": 10, "y": 7.6, "center": out["topic"] or out["title"], "branches": out["next_topics"][:5]})
        out["steps"] = [{"kind": "explain", "say": (sents[0] if sents else out["title"])[:300], "text": out["summary"], "visual": vis, "notes": [], "calcs": [], "check": None}]
    if not out["summary"] and not out["steps"]:
        raise AIError("The AI returned an empty answer. Please try again.")
    return out


# ---------------------------------------------------------------- prompts
VISUALS = """VISUALS — the whiteboard is a grid x 0..20, y 0..12 (y grows DOWN). Choose the format that fits the subject.
Never use physics diagrams for unrelated topics. Max 12 items per step; give items an "id" if a later step will highlight them.
 flow:        {"t":"flow","nodes":[{"id":"a","text":"Input","x":1,"y":2,"w":3.5,"c":"b"}],"edges":[["a","b","label"]]}   (processes, algorithms, workflows)
 cycle:       {"t":"cycle","x":10,"y":6,"r":4,"items":["Evaporation","Condensation","Precipitation"]}   (repeating processes)
 timeline:    {"t":"timeline","x":1,"y":6,"w":18,"events":[["1939","War starts"],["1945","War ends"]]}   (history, plans)
 mindmap:     {"t":"mindmap","x":10,"y":6,"center":"Economics","branches":["Supply","Demand","Markets"]}
 table:       {"t":"table","x":1,"y":1.5,"w":18,"rows":[["Tense","Form","Example"],["Present Perfect","have + V3","I have eaten"]]}   (first row = header)
 bar_chart:   {"t":"bar_chart","x":2,"y":1.5,"w":12,"h":8,"data":[["2022",40],["2023",55]],"ylabel":"Sales"}
 pie:         {"t":"pie","x":10,"y":6,"r":4,"data":[["Rent",40],["Food",30],["Other",30]]}
 graph:       {"t":"graph","x":2,"y":1,"w":12,"h":9,"curves":[{"expr":"x^2-4","label":"y = x²−4","c":"y"}],"xmin":-4,"xmax":4,"ymin":-5,"ymax":12,"xlabel":"x","ylabel":"y","points":[[2,0,"x = 2"]]}   (functions, supply/demand)
 number_line: {"t":"number_line","x":1,"y":6,"w":18,"min":-5,"max":5,"marks":[[-2,"x₁"],[3,"x₂"]]}
 code:        {"t":"code","x":1,"y":1,"w":11,"lang":"python","lines":["def f(n):","    return n"],"highlight":[2],"notes":[[2,"returns here"]]}
 array:       {"t":"array","x":2,"y":4,"cells":[5,3,8,1],"pointers":[[0,"i"],[3,"j"]],"highlight":[1]}   (algorithms)
 tree:        {"t":"tree","x":1,"y":1,"w":18,"root":{"text":"fact(3)","children":[{"text":"fact(2)","children":[{"text":"fact(1)"}]}]}}   (recursion, hierarchies, classifications)
 stack:       {"t":"stack","x":14,"y":1,"w":5,"frames":["fact(1)","fact(2)","fact(3)"],"label":"Call stack"}   (top frame first)
 venn:        {"t":"venn","x":10,"y":6,"labelA":"Plants","labelB":"Animals","a":"photosynthesis","b":"movement","ab":"cells"}
 molecule:    {"t":"molecule","atoms":[["O",8,5],["H",6.8,6.2],["H",9.2,6.2]],"bonds":[[0,1,1],[0,2,1]]}
 triangle:    {"t":"triangle","pts":[[3,9],[11,9],[3,3]],"labels":["A","B","C"],"sides":["c","a","b"],"right":0}
 box:         {"t":"box","p":[1,1,6,2],"s":"Key idea text","c":"y"}      list: {"t":"list","x":1,"y":1,"w":9,"title":"Steps","items":["first","second"]}
 text:        {"t":"text","p":[1,1],"s":"short text","size":"m"}   eq: {"t":"eq","p":[1,2],"s":"E = m·c²"}   emoji: {"t":"emoji","p":[3,3],"s":"🌱","size":"xl"}
 shapes:      {"t":"arrow","p":[x1,y1,x2,y2],"label":"F"} {"t":"line","p":[x1,y1,x2,y2],"dash":true} {"t":"rect","p":[x,y,w,h],"label":"..."} {"t":"circle","p":[cx,cy,r]} {"t":"curve","pts":[[x,y],...]} {"t":"poly","pts":[[x,y],...],"close":true}
 annotate:    {"t":"highlight","target":"<id>"} {"t":"mark_wrong","target":"<id>","reason":"short"} {"t":"erase","target":"<id>"} {"t":"erase","target":"all"} (clears the board before a new scene)
Colors "c": w white, y yellow, b blue, r red, g green, o orange, p purple. Leave space: items must not overlap."""

SCHEMA = """Return ONLY JSON:
{"kind": "answer"|"explain"|"solve"|"lesson"|"code"|"review"|"exam",
 "title": str, "subject": str (e.g. "Programming", "Economics", "History", "Biology", "Mathematics", "English", "Business"), "topic": str (specific, e.g. "Recursion"),
 "level": "beginner"|"intermediate"|"advanced",
 "summary": str (markdown: the direct answer in 1-4 sentences — always present),
 "givens": [{"sym": "a", "value": 2, "unit": "", "name": "..."}] (only for numeric problems),
 "steps": [{"kind": "explain"|"calc"|"example"|"code"|"check"|"mistake"|"summary",
            "say": str (1-2 short spoken sentences, max 35 words),
            "text": str (markdown shown in the chat; may contain ```code``` blocks),
            "visual": [items], "notes": [short key points],
            "calcs": [{"sym": "x1", "expr": "(-b + sqrt(b^2-4*a*c))/(2*a)", "value": 2, "unit": ""}],
            "check": {"type": "choice", "q": str, "choices": [str, str, str], "answer": index, "hint": str, "why": str}
                   or {"type": "number", "q": str, "answer_expr": str, "unit": str, "hint": str, "why": str}
                   or {"type": "short", "q": str, "accept": [str], "hint": str, "why": str} }],
 "answer": str (final result, for problems), "next_topics": [3 related topics to learn next], "followups": [3 natural follow-up questions]}"""

RULES = """RULES:
- First decide what the user wants: a quick factual answer (kind "answer": summary + at most 1 step with one helpful visual, no check),
  a concept explanation ("explain": 3-6 steps), a problem solved step by step ("solve"), a full topic ("lesson": 5-9 steps),
  code explained or debugged ("code"), uploaded material reviewed ("review"), or exam preparation ("exam"). Do NOT force a lesson when a direct answer is enough.
- For explain/solve/lesson/code/exam: include exactly one "check" step near the middle that tests understanding (predict, reason, apply) — never just repeat text.
  Do not reveal the check's answer in earlier steps.
- Numbers: when computing, put each result in "calcs" with an "expr" using givens and earlier syms only (+ - * / ^ ( ), sqrt sin cos tan (degrees), ln log pi).
  Write computed numbers in say/text as {sym} placeholders, e.g. "So x₁ = {x1}". The app recomputes every expr and corrects wrong values.
- THE WHITEBOARD IS THE MAIN TEACHING TOOL. Every step except the check step MUST have "visual" with 1-5 items drawn from the VISUALS list
  (diagrams, tables, charts, timelines, code, graphs, labelled boxes) — never only text. Use the exact key "t" for the item type.
  Use {"t":"erase","target":"all"} at the start of a step when you begin a new scene so the board stays readable.
- Each step should add one idea and one visual that builds on the previous ones. Keep text concise and concrete, with practical examples.
- Match the learner's level and language. If the user asks to "explain like a beginner", use everyday analogies."""


EXAMPLE = """EXAMPLE of a good answer (format only — adapt the content, subject and visuals to the actual request):
{"kind":"explain","title":"How inflation works","subject":"Economics","topic":"Inflation","level":"beginner",
 "summary":"**Inflation** is a general rise in prices, so the same money buys less over time.",
 "steps":[
  {"kind":"explain","say":"Imagine your money shrinking: last year 10 dollars bought five sandwiches, now only four.","text":"Same money, fewer things.",
   "visual":[{"t":"emoji","p":[2,3],"s":"🥪","size":"xl"},{"t":"table","id":"tbl","x":6,"y":1.5,"w":12,"rows":[["Year","Price","Sandwiches for $10"],["2024","$2.00","5"],["2025","$2.50","4"]]}]},
  {"kind":"explain","say":"Prices rise when demand grows faster than supply, or when costs go up.","text":"Two main causes.",
   "visual":[{"t":"erase","target":"all"},{"t":"flow","nodes":[{"id":"d","text":"More demand","x":1,"y":2,"w":4,"c":"b"},{"id":"c","text":"Higher costs","x":1,"y":7,"w":4,"c":"o"},{"id":"p","text":"Prices rise","x":12,"y":4.5,"w":4,"c":"r"}],"edges":[["d","p","demand-pull"],["c","p","cost-push"]]}]},
  {"kind":"check","say":"Quick check.","text":"**Check.**","check":{"type":"choice","q":"Oil becomes much more expensive. Which type of inflation is this?","choices":["Demand-pull","Cost-push","Deflation"],"answer":1,"hint":"Is it buyers or production costs that changed?","why":"Higher input costs push prices up: cost-push."}},
  {"kind":"summary","say":"Central banks raise interest rates to slow inflation down.","text":"How it is controlled.",
   "visual":[{"t":"erase","target":"all"},{"t":"cycle","x":10,"y":6,"r":3.6,"items":["Prices rise","Bank raises rates","Borrowing falls","Demand cools"]}]}],
 "next_topics":["Interest rates","Deflation","Purchasing power"],"followups":["Why is some inflation good?","What is hyperinflation?","How is inflation measured?"]}"""


def profile_context(ctx: dict[str, Any]) -> str:
    p = ctx.get("profile") or {}
    lines = [f"Learner name: {p.get('name') or 'unknown'}."]
    if p.get("goals"):
        lines.append(f"Learner goals: {p['goals']}.")
    if p.get("interests"):
        lines.append(f"Interests: {p['interests']}.")
    if p.get("level"):
        lines.append(f"Preferred explanation level: {p['level']}.")
    if ctx.get("weak"):
        lines.append("Topics the learner has struggled with (from quiz evidence): " + ", ".join(ctx["weak"]) + ".")
    if ctx.get("recent"):
        lines.append("Recently studied: " + ", ".join(ctx["recent"]) + ".")
    lang = {"uz": "Uzbek (Latin script)", "ru": "Russian"}.get(p.get("language", "en"), "English")
    lines.append(f"Write all learner-facing text in {lang}.")
    return "\n".join(lines)


DESKTOP = """SCREEN SELECTION MODE: the attached image is a region the learner selected on their screen (a question, exercise, code, text, chart, diagram...).
- First read the image carefully and work out the subject and topic yourself. If it is an exercise, solve it step by step; otherwise explain it.
- The whiteboard appears NEXT TO the learner's selection, so do not copy the whole question onto the board; draw the working, diagrams and answer.
- Also return "marks": up to 6 highlights ON the selected image, pointing at the important information, in teaching order:
  "marks": [{"box": [x, y, w, h], "label": "short label", "step": index of the step where it appears, "style": "box"|"underline"|"circle"}]
  box values are FRACTIONS of the image size (0..1, origin top-left). Be precise; only mark things you can actually see.
- The first step should say what the selection is about and highlight the key given information (via marks)."""


def ask_prompt(question: str, ctx: dict[str, Any], history: list[dict[str, str]], action: str | None = None, level: str | None = None, desktop: bool = False) -> str:
    hist = "\n".join(f"{m['role'].upper()}: {m['text'][:600]}" for m in history[-6:])
    act = {
        "simpler": "The learner asked for a SIMPLER explanation of the same thing: use everyday analogies, fewer terms, one idea per step.",
        "advanced": "The learner asked for a MORE ADVANCED explanation of the same thing: go deeper, add precise terms, edge cases and formal detail.",
        "example": "The learner asked for ANOTHER EXAMPLE of the same idea: a new, concrete worked example with a fresh visual.",
        "quiz_feedback": "The learner answered a check wrongly. Re-explain the misunderstood idea in a different way, with a new picture.",
    }.get(action or "", "")
    return f"""You are a Personal AI Learning Companion: a patient, expert teacher for ANY subject (programming, mathematics, sciences, economics, history,
languages, geography, business, technology, professional skills, everyday knowledge). You teach with a whiteboard, voice and short text.
{profile_context(ctx)}
{f"Requested level for this answer: {level}." if level else ""}
{act}
Conversation so far:
{hist or "(new conversation)"}

{SCHEMA}
{RULES}
{VISUALS}
{EXAMPLE}
{DESKTOP if desktop else ""}

LEARNER'S REQUEST:
{question or "(see the attached file)"}"""


def quiz_prompt(subject: str, topic: str, ctx: dict[str, Any], n: int = 5) -> str:
    return f"""Create a short quiz to check real understanding of "{topic}" ({subject}).
{profile_context(ctx)}
Return ONLY JSON: {{"title": str, "subject": str, "topic": str, "questions": [
 {{"type": "choice", "q": str, "choices": [4 strings], "answer": index, "hint": str, "why": str}},
 {{"type": "number", "q": str, "answer": number, "unit": str, "tolerance": 0.02, "hint": str, "why": str}},
 {{"type": "short", "q": str, "accept": [acceptable short answers], "hint": str, "why": str}} ]}}
{n} questions, mostly "choice", mixed difficulty, testing application and reasoning, not memorised wording."""


def assistant_prompt(question: str, ctx: dict[str, Any]) -> str:
    return f"""You are a screen-aware assistant. The learner shared a screenshot of their screen and asks: "{question}".
{profile_context(ctx)}
Understand what app/page is visible (code editor, PDF, spreadsheet, website, settings...). Answer their question and guide them.
You CANNOT click or type for them: give advice and suggested actions only.
Return ONLY JSON: {{"app": str (what you see), "answer": str (markdown, concise), "subject": str, "topic": str (the skill involved, e.g. "Excel AVERAGE function"),
 "targets": [{{"label": str, "box": [x, y, w, h]}}] (UI elements to point at; box as FRACTIONS 0..1 of image width/height; at most 6),
 "steps": [{{"text": str, "target": index or null}}] (ordered guidance; refer to targets by index),
 "teach": str (one topic the learner could study to understand this better), "caution": str (only if an action could lose data or is irreversible, else "")}}"""


def milestones_prompt(goal: str, deadline: str, ctx: dict[str, Any]) -> str:
    return f"""Break this learning goal into 4-7 concrete, ordered milestones a learner can tick off: "{goal}" (deadline: {deadline or "none"}).
{profile_context(ctx)}
Return ONLY JSON: {{"subject": str, "milestones": [{{"title": str, "topic": str}}]}}"""


# ---------------------------------------------------------------- providers
def _post(url: str, body: dict[str, Any], headers: dict[str, str], timeout: int = 90) -> dict[str, Any]:
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json", **headers}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode()).get("error", {}).get("message", "")
        except Exception:  # noqa: BLE001
            msg = ""
        if e.code == 429 and "quota" in msg.lower():
            raise AIError("Your AI account has no credit left (quota exceeded). Add billing to the account, or use a free Gemini key.", 429) from None
        if e.code == 429:
            raise AIError("The AI rate limit was reached. Please wait a minute and try again.", 429) from None
        if e.code in (401, 403):
            raise AIError("The AI key was rejected. Check that the key in .env is correct and active.", 401) from None
        raise AIError(f"AI provider error ({e.code}): {msg[:300]}", 502) from None
    except (urllib.error.URLError, TimeoutError) as e:
        raise AIError(f"Could not reach the AI provider: {e}", 503) from None


def parse_json(text: str) -> Any:
    t = (text or "").strip()
    t = re.sub(r"^```(?:json)?", "", t).rstrip("`").strip()
    a, b = t.find("{"), t.rfind("}")
    if a < 0 or b < a:
        raise AIError("The AI did not return JSON. Please try again.")
    try:
        return json.loads(t[a:b + 1])
    except ValueError:
        raise AIError("The AI returned malformed JSON. Please try again.") from None


_gemini_models: list[str] = []


def _gemini_list(key: str) -> list[str]:
    global _gemini_models
    if _gemini_models:
        return _gemini_models
    try:
        with urllib.request.urlopen(f"https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key={key}", timeout=20) as r:
            models = json.loads(r.read().decode()).get("models", [])
    except Exception as e:  # noqa: BLE001
        raise AIError(f"Gemini key check failed: {e}", 502) from None
    names = [m["name"].split("/")[-1] for m in models if "generateContent" in m.get("supportedGenerationMethods", [])]
    names = [n for n in names if "flash" in n and not re.search(r"image|tts|audio|live|thinking|exp", n)]

    def score(n: str) -> float:
        v = re.search(r"(\d+(?:\.\d+)?)", n)
        return (float(v.group(1)) if v else 0) * 10 - (3 if "lite" in n else 0) - (1 if "preview" in n else 0)

    _gemini_models = sorted(names, key=score, reverse=True)
    if not _gemini_models:
        raise AIError("No free Gemini Flash model is available for this key.")
    return _gemini_models


def generate_json(prompt: str, files: list[dict[str, str]] | None = None, task: str = "ask", hint: str = "") -> Any:
    """files: [{mime, data(base64), name}]. Returns parsed JSON (dict)."""
    cfg = config()
    files = files or []
    texts = [f for f in files if f["mime"].startswith("text/") or f["mime"] in ("application/json",)]
    if texts:
        import base64
        prompt += "\n\nATTACHED TEXT FILES:\n" + "\n\n".join(f"--- {f.get('name','file')} ---\n" + base64.b64decode(f["data"]).decode("utf-8", "replace")[:20000] for f in texts)
    binary = [f for f in files if f not in texts]
    if cfg["provider"] == "mock":
        time.sleep(0.4)
        return mock.respond(task, hint or prompt, binary)
    if cfg["provider"] == "openai":
        content = [{"type": "text", "text": prompt}]
        for f in binary:
            if f["mime"].startswith("image/"):
                content.append({"type": "image_url", "image_url": {"url": f"data:{f['mime']};base64,{f['data']}"}})
            else:
                content.append({"type": "file", "file": {"filename": f.get("name") or "file.pdf", "file_data": f"data:{f['mime']};base64,{f['data']}"}})
        last_err: AIError | None = None
        for model in ([cfg["model"]] if cfg["model"] else ["gpt-4.1-mini", "gpt-4o-mini"]):
            try:
                j = _post("https://api.openai.com/v1/chat/completions", {"model": model, "temperature": 0.4, "response_format": {"type": "json_object"},
                          "messages": [{"role": "system", "content": "You are an expert visual tutor. You always draw on the whiteboard using the visual items described. Reply with one JSON object only."},
                                       {"role": "user", "content": content}]},
                          {"Authorization": "Bearer " + _keys()["openai"]})
                return parse_json(j["choices"][0]["message"]["content"])
            except AIError as e:
                last_err = e
                if "model" not in str(e).lower() and e.status != 404:
                    raise
        raise last_err or AIError("AI request failed")
    if cfg["provider"] == "groq":
        if any(not f["mime"].startswith("image/") for f in binary):
            raise AIError("Groq cannot read PDFs. Use a Gemini key, or paste the text.", 400)
        content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
        content += [{"type": "image_url", "image_url": {"url": f"data:{f['mime']};base64,{f['data']}"}} for f in binary]
        model = cfg["model"] or "meta-llama/llama-4-scout-17b-16e-instruct"
        j = _post("https://api.groq.com/openai/v1/chat/completions", {"model": model, "temperature": 0.3, "response_format": {"type": "json_object"},
                  "messages": [{"role": "user", "content": content}]}, {"Authorization": "Bearer " + _keys()["groq"]})
        return parse_json(j["choices"][0]["message"]["content"])
    key = _keys()["gemini"]
    parts: list[dict[str, Any]] = [{"text": prompt}] + [{"inline_data": {"mime_type": f["mime"], "data": f["data"]}} for f in binary]
    models = [cfg["model"]] if cfg["model"] else _gemini_list(key)[:4]
    last: AIError | None = None
    for m in models:
        try:
            j = _post(f"https://generativelanguage.googleapis.com/v1beta/models/{m}:generateContent?key={key}",
                      {"contents": [{"role": "user", "parts": parts}], "generationConfig": {"temperature": 0.3, "responseMimeType": "application/json"}}, {})
            text = "".join(p.get("text", "") for p in ((j.get("candidates") or [{}])[0].get("content") or {}).get("parts", []))
            return parse_json(text)
        except AIError as e:
            last = e
            if e.status not in (429, 404) and "limit: 0" not in str(e):
                raise
    raise last or AIError("AI request failed")
