"""Request log: one JSON object per line in history.jsonl, capped at the newest N requests.

Lines are either {"type": "req", ...} (one per AI request) or
{"type": "outcome", "ref": <req id>, "outcome": "accepted" | "copied"} written later.
Level "metadata" stores everything except the input/output text; "full" stores both; "off" stores nothing.
"""
import json
import os
import threading
import time


class HistoryLog:
    def __init__(self, path, get_settings):
        self.path = path
        self._get = get_settings
        self._lock = threading.Lock()
        self._count = None

    def _settings(self):
        s = self._get() or {}
        level = s.get("level", "metadata")
        try:
            mx = int(s.get("max_entries") or 5000)
        except (TypeError, ValueError):
            mx = 5000
        return level, max(100, mx)

    # ---------------------------------------------------------------- write
    def add(self, entry):
        level, mx = self._settings()
        if level == "off":
            return
        e = {"type": "req", **entry}
        if level != "full":
            e.pop("input", None)
            e.pop("output", None)
        self._append(e, mx, counts=True)

    def outcome(self, ref, outcome):
        level, mx = self._settings()
        if level == "off" or not ref:
            return
        self._append({"type": "outcome", "ref": ref, "outcome": outcome,
                      "ts": time.strftime("%Y-%m-%dT%H:%M:%S")}, mx, counts=False)

    def _append(self, obj, mx, counts):
        line = json.dumps(obj, ensure_ascii=False)
        with self._lock:
            if self._count is None:
                self._count = sum(1 for o in self._objects() if o.get("type") == "req")
            with open(self.path, "a", encoding="utf-8") as f:
                f.write(line + "\n")
            if counts:
                self._count += 1
                if self._count > mx + max(50, mx // 10):  # trim in batches, not on every write
                    self._trim(mx)

    def _trim(self, mx):
        lines = self._lines()
        req_idx = [i for i, l in enumerate(lines) if _type(l) == "req"]
        if len(req_idx) > mx:
            keep = lines[req_idx[-mx]:]
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                f.write("\n".join(keep) + "\n")
            os.replace(tmp, self.path)
        self._count = min(len(req_idx), mx)

    def clear(self):
        with self._lock:
            try:
                os.remove(self.path)
            except FileNotFoundError:
                pass
            self._count = 0

    # ---------------------------------------------------------------- read
    def _lines(self):
        try:
            with open(self.path, encoding="utf-8") as f:
                return [l for l in f.read().splitlines() if l.strip()]
        except FileNotFoundError:
            return []

    def _objects(self):
        for l in self._lines():
            try:
                yield json.loads(l)
            except json.JSONDecodeError:
                continue

    def entries(self):
        """All requests, newest first, each with its outcome merged in."""
        with self._lock:
            objs = list(self._objects())
        outcomes = {o.get("ref"): o.get("outcome") for o in objs if o.get("type") == "outcome"}
        reqs = [o for o in objs if o.get("type") == "req"]
        for r in reqs:
            r["outcome"] = outcomes.get(r.get("id"))
        reqs.reverse()
        return reqs

    def read(self, limit=200, offset=0, query=""):
        items = self.entries()
        if query:
            q = query.lower()
            items = [e for e in items if q in json.dumps(e, ensure_ascii=False).lower()]
        return {"total": len(items), "items": items[offset:offset + limit]}

    def stats(self):
        items = self.entries()
        today = time.strftime("%Y-%m-%d")
        t = [e for e in items if str(e.get("ts", "")).startswith(today)]

        def tok(es, k):
            return sum(int(e.get(k) or 0) for e in es)

        timed = [e["total_ms"] for e in items[:200] if e.get("status") == "ok" and e.get("total_ms")]
        return {
            "total": len(items), "today": len(t),
            "today_in": tok(t, "tokens_in"), "today_out": tok(t, "tokens_out"),
            "total_in": tok(items, "tokens_in"), "total_out": tok(items, "tokens_out"),
            "avg_ms": round(sum(timed) / len(timed)) if timed else None,
            "estimated": any(e.get("tokens_estimated") for e in t),
            "level": self._settings()[0], "max": self._settings()[1], "path": self.path,
        }


def _type(line):
    try:
        return json.loads(line).get("type")
    except (json.JSONDecodeError, AttributeError):
        return None
