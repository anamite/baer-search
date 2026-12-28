"""Usage ranking ("frecency"): every item opened through Bär gets a score that grows with each use
and halves every HALF_LIFE days, so things you use often *and* recently rank higher in search."""
import json
import os
import threading
import time

HALF_LIFE = 14 * 86400
MAX_KEYS = 3000


class Usage:
    def __init__(self, path):
        self.path = path
        self._lock = threading.Lock()
        self._data = None

    def _load(self):
        if self._data is None:
            try:
                with open(self.path, encoding="utf-8") as f:
                    d = json.load(f)
                self._data = d if isinstance(d, dict) else {}
            except (OSError, ValueError):
                self._data = {}
        return self._data

    def all(self):
        with self._lock:
            return dict(self._load())

    def hit(self, key):
        if not isinstance(key, str) or not key or len(key) > 600:
            return None
        now = time.time()
        with self._lock:
            d = self._load()
            u = d.get(key) or {"score": 0.0, "n": 0, "last": now}
            u = {"score": u["score"] * 0.5 ** ((now - u["last"]) / HALF_LIFE) + 1.0, "n": u["n"] + 1, "last": now}
            d[key] = u
            if len(d) > MAX_KEYS:  # forget the least relevant entries
                ranked = sorted(d.items(), key=lambda kv: kv[1]["score"] * 0.5 ** ((now - kv[1]["last"]) / HALF_LIFE))
                for k, _ in ranked[:len(d) - MAX_KEYS]:
                    del d[k]
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(d, f)
            os.replace(tmp, self.path)
            return u

    def reset(self):
        with self._lock:
            self._data = {}
            try:
                os.remove(self.path)
            except FileNotFoundError:
                pass
