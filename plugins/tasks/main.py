"""Tasks backend: lists + items in tasks.json, and a reminder timer.

Item: {id, list, title, notes, done, done_at, remind_at (epoch s | None), repeat ('' | daily | weekdays | weekly | monthly),
       reminded, note_id, created, updated}
The timer thread wakes every 15 s, sends a Windows notification for each due reminder and, for repeating
reminders, moves them to the next occurrence. Reminders that came due while Bär was not running are
reported once at start ("missed")."""
import calendar
import datetime as dt
import json
import os
import threading
import time
import uuid

_lock = threading.RLock()
_stop = threading.Event()
TICK = 15
ALLOWED = {"title", "notes", "done", "remind_at", "repeat", "list", "note_id", "order"}


# ---------------------------------------------------------------- storage
def _path(ctx):
    return os.path.join(ctx.data_dir, "tasks.json")


def _load(ctx):
    try:
        with open(_path(ctx), encoding="utf-8") as f:
            d = json.load(f)
        if isinstance(d, dict):
            d.setdefault("lists", [])
            d.setdefault("items", [])
            if not any(l["id"] == "inbox" for l in d["lists"]):
                d["lists"].insert(0, {"id": "inbox", "name": "Inbox"})
            return d
    except (OSError, ValueError):
        pass
    return {"lists": [{"id": "inbox", "name": "Inbox"}], "items": []}


def _save(ctx, d):
    tmp = _path(ctx) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=1)
    os.replace(tmp, _path(ctx))


def _changed(ctx):
    try:
        ctx.emit("changed")
    except Exception:
        pass


def _find(d, tid):
    it = next((x for x in d["items"] if x["id"] == tid), None)
    if not it:
        raise KeyError("This task no longer exists")
    return it


# ---------------------------------------------------------------- API (called from view.js)
def data(ctx):
    with _lock:
        return _load(ctx)


def add(ctx, title, list="inbox", notes="", remind_at=None, repeat="", note_id=None):
    title = (title or "").strip()
    if not title:
        raise ValueError("A task needs a title")
    with _lock:
        d = _load(ctx)
        if not any(l["id"] == list for l in d["lists"]):
            list = "inbox"
        now = time.time()
        it = {"id": uuid.uuid4().hex[:12], "list": list, "title": title[:500], "notes": notes or "", "done": False, "done_at": None,
              "remind_at": float(remind_at) if remind_at else None, "repeat": repeat or "", "reminded": False,
              "note_id": note_id, "created": now, "updated": now, "order": now}
        d["items"].append(it)
        _save(ctx, d)
    _changed(ctx)
    return it


def update(ctx, id, **fields):
    with _lock:
        d = _load(ctx)
        it = _find(d, id)
        for k, v in fields.items():
            if k not in ALLOWED:
                continue
            if k == "remind_at":
                v = float(v) if v else None
                it["reminded"] = False
            if k == "done":
                it["done_at"] = time.time() if v else None
            it[k] = v
        it["updated"] = time.time()
        _save(ctx, d)
    _changed(ctx)
    return it


def delete(ctx, id):
    with _lock:
        d = _load(ctx)
        d["items"] = [x for x in d["items"] if x["id"] != id]
        _save(ctx, d)
    _changed(ctx)
    return True


def snooze(ctx, id, minutes=None, until=None):
    t = float(until) if until else time.time() + 60 * float(minutes or 10)
    return update(ctx, id, remind_at=t, done=False)


def add_list(ctx, name):
    name = (name or "").strip()[:80] or "New list"
    with _lock:
        d = _load(ctx)
        l = {"id": uuid.uuid4().hex[:8], "name": name}
        d["lists"].append(l)
        _save(ctx, d)
    _changed(ctx)
    return l


def rename_list(ctx, id, name):
    with _lock:
        d = _load(ctx)
        for l in d["lists"]:
            if l["id"] == id:
                l["name"] = (name or "").strip()[:80] or l["name"]
        _save(ctx, d)
    _changed(ctx)
    return True


def delete_list(ctx, id):
    if id == "inbox":
        raise ValueError("The Inbox can't be deleted")
    with _lock:
        d = _load(ctx)
        d["lists"] = [l for l in d["lists"] if l["id"] != id]
        for it in d["items"]:
            if it["list"] == id:
                it["list"] = "inbox"   # keep the tasks, move them to the Inbox
        _save(ctx, d)
    _changed(ctx)
    return True


def clear_done(ctx, list=None):
    with _lock:
        d = _load(ctx)
        d["items"] = [x for x in d["items"] if not (x["done"] and (list is None or x["list"] == list))]
        _save(ctx, d)
    _changed(ctx)
    return True


# ---------------------------------------------------------------- reminders
def next_occurrence(t, repeat, now=None):
    """Next time strictly after `now` for a repeating reminder that was due at `t`."""
    now = now or time.time()
    d = dt.datetime.fromtimestamp(t)
    step = {"daily": dt.timedelta(days=1), "weekly": dt.timedelta(weeks=1)}
    for _ in range(2000):
        if repeat in step:
            d += step[repeat]
        elif repeat == "weekdays":
            d += dt.timedelta(days=1)
            while d.weekday() >= 5:
                d += dt.timedelta(days=1)
        elif repeat == "monthly":
            m = d.month % 12 + 1
            y = d.year + (d.month == 12)
            d = d.replace(year=y, month=m, day=min(d.day, calendar.monthrange(y, m)[1]))
        else:
            return None
        if d.timestamp() > now:
            return d.timestamp()
    return None


def _fmt(t):
    return dt.datetime.fromtimestamp(t).strftime("%a %d.%m. %H:%M")


def check(ctx, startup=False):
    """Send notifications for due reminders. Returns how many fired."""
    now = time.time()
    fired, missed = [], []
    with _lock:
        d = _load(ctx)
        for it in d["items"]:
            ra = it.get("remind_at")
            if not ra or it.get("done") or it.get("reminded") or ra > now:
                continue
            late = now - ra > 5 * 60
            (missed if startup and late else fired).append(dict(it))
            if it.get("repeat"):
                it["remind_at"] = next_occurrence(ra, it["repeat"], now)
                it["reminded"] = False
            else:
                it["reminded"] = True
        if fired or missed:
            _save(ctx, d)
    for it in fired[:5]:
        body = (it.get("notes") or "").strip().splitlines()[0][:160] if it.get("notes") else "Click to open · snooze or mark done in Bär"
        ctx.notify(f"⏰ {it['title']}", body, {"id": it["id"]})
    if len(fired) > 5:
        ctx.notify(f"⏰ {len(fired) - 5} more reminders", "Open Bär → Tasks", {"view": "upcoming"})
    if missed and ctx.settings.get("notify_missed", True):
        if len(missed) == 1:
            ctx.notify(f"Missed reminder: {missed[0]['title']}", f"Was due {_fmt(missed[0]['remind_at'])}", {"id": missed[0]["id"]})
        else:
            ctx.notify(f"{len(missed)} missed reminders", ", ".join(m["title"] for m in missed[:3])[:200], {"view": "upcoming"})
    if fired or missed:
        _changed(ctx)
    return len(fired) + len(missed)


def _loop(ctx):
    time.sleep(3)  # let the window and tray come up first
    first = True
    while not _stop.is_set():
        try:
            check(ctx, startup=first)
        except Exception as e:
            print("tasks timer:", e)
        first = False
        # wake up exactly when the next reminder is due (if sooner than a normal tick)
        with _lock:
            upcoming = [x["remind_at"] for x in _load(ctx)["items"] if x.get("remind_at") and not x.get("done") and not x.get("reminded")]
        wait = TICK
        if upcoming:
            wait = max(0.5, min(TICK, min(upcoming) - time.time() + 0.2))
        _stop.wait(wait)


def setup(ctx):
    _stop.clear()
    threading.Thread(target=_loop, args=(ctx,), daemon=True, name="tasks-reminders").start()


def teardown(ctx):
    _stop.set()
