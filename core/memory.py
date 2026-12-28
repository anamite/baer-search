"""AI memory (experimental): a few short facts the AI keeps about the user, plus the last actions in Bär.

memory.json = {"facts": [{id, text, ts, source: "ai" | "user"}], "actions": [{ts, text}]}
Nothing is recorded and nothing is sent while the feature is off (Settings → AI provider → Experimental).
Only requests that ask for it (payload "memory": true, i.e. AI Chat) get the memory in their system prompt.
"""
import json
import os
import threading
import time
import uuid

MAX_FACTS = 60
MAX_FACT_CHARS = 240
MAX_ACTIONS = 40
MAX_ACTION_CHARS = 140


class Memory:
    def __init__(self, path, enabled):
        self.path = path
        self.enabled = enabled          # callable -> bool
        self._lock = threading.Lock()
        self._d = self._load()

    # -- storage
    def _load(self):
        try:
            with open(self.path, encoding="utf-8") as f:
                d = json.load(f)
            if isinstance(d, dict):
                return {"facts": [x for x in d.get("facts", []) if isinstance(x, dict) and x.get("text")],
                        "actions": [x for x in d.get("actions", []) if isinstance(x, dict) and x.get("text")]}
        except (OSError, ValueError):
            pass
        return {"facts": [], "actions": []}

    def _save(self):
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self._d, f, ensure_ascii=False, indent=1)
        os.replace(tmp, self.path)

    def all(self):
        with self._lock:
            return json.loads(json.dumps(self._d))

    # -- facts
    def add(self, text, source="user"):
        text = " ".join(str(text or "").split())[:MAX_FACT_CHARS]
        if not text:
            raise ValueError("Nothing to remember")
        with self._lock:
            facts = self._d["facts"]
            same = next((f for f in facts if f["text"].lower() == text.lower()), None)
            if same:
                return same
            fact = {"id": uuid.uuid4().hex[:10], "text": text, "ts": time.time(), "source": source}
            facts.append(fact)
            del facts[:-MAX_FACTS]       # oldest go first when full
            self._save()
            return fact

    def update(self, id, text):
        text = " ".join(str(text or "").split())[:MAX_FACT_CHARS]
        with self._lock:
            for f in self._d["facts"]:
                if f["id"] == id:
                    if text:
                        f.update(text=text, ts=time.time())
                    else:
                        self._d["facts"].remove(f)
                    self._save()
                    return True
        return False

    def delete(self, id):
        with self._lock:
            n = len(self._d["facts"])
            self._d["facts"] = [f for f in self._d["facts"] if f["id"] != id]
            if len(self._d["facts"]) != n:
                self._save()
                return True
        return False

    def forget(self, text):
        """AI tool: forget facts that contain `text` (case-insensitive). Returns what was removed."""
        q = str(text or "").strip().lower()
        if not q:
            return []
        with self._lock:
            gone = [f["text"] for f in self._d["facts"] if q in f["text"].lower()]
            if gone:
                self._d["facts"] = [f for f in self._d["facts"] if q not in f["text"].lower()]
                self._save()
        return gone

    # -- actions
    def action(self, text):
        if not self.enabled():
            return
        text = " ".join(str(text or "").split())[:MAX_ACTION_CHARS]
        if not text:
            return
        with self._lock:
            acts = self._d["actions"]
            now = time.time()
            if acts and acts[-1]["text"] == text and now - acts[-1]["ts"] < 120:
                acts[-1]["ts"] = now     # same thing again right away: one line, not five
            else:
                acts.append({"ts": now, "text": text})
                del acts[:-MAX_ACTIONS]
            try:
                self._save()
            except OSError as e:
                print("memory save failed:", e)

    def clear(self, what="all"):
        with self._lock:
            if what in ("all", "facts"):
                self._d["facts"] = []
            if what in ("all", "actions"):
                self._d["actions"] = []
            self._save()

    # -- prompt
    def prompt(self, n_actions=6, with_tools=False):
        with self._lock:
            facts = [f["text"] for f in self._d["facts"]]
            acts = self._d["actions"][-n_actions:] if n_actions > 0 else []
        out = ["\n\n## Memory",
               "You have a small memory about the user from earlier sessions. Use it when it helps; don't recite it unprompted."]
        out.append("Things you remember:")
        out += [f"- {t}" for t in facts] or ["- (nothing yet)"]
        if acts:
            out.append("The user's most recent actions in Bär (oldest first, local time; for context only):")
            out += [f"- {time.strftime('%a %H:%M', time.localtime(a['ts']))} {a['text']}" for a in acts]
        if with_tools:
            out.append("When the user shares a lasting fact or preference worth keeping (name, role, team, preferred language "
                       "or tone, ongoing projects, recurring routines), call `remember` with one short sentence. Save only small, "
                       "durable points; never passwords, secrets or one-off details. If they ask you to forget something, call `forget`. "
                       "Don't announce routine saves.")
        return "\n".join(out)
