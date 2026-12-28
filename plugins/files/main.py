"""Files & folders backend: path completion, known folders and pins (stored in pins.json)."""
import json
import os
import stat
import threading
import urllib.parse
import urllib.request

_lock = threading.Lock()


def google_suggest(ctx, q):
    """Google's autocomplete for /g: a list of up to 8 suggestions, or [] on any problem (offline, proxy, change)."""
    q = (q or "").strip()[:200]
    if not q:
        return []
    url = "https://suggestqueries.google.com/complete/search?" + urllib.parse.urlencode(
        {"client": "firefox", "ie": "utf-8", "oe": "utf-8", "q": q})
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=2.5) as r:
            data = json.loads(r.read().decode("utf-8", errors="replace"))
        return [s for s in data[1] if isinstance(s, str)][:8]
    except Exception:
        return []


def expand(path):
    p = (path or "").strip().strip('"').strip()
    p = os.path.expandvars(os.path.expanduser(p))
    if len(p) == 2 and p[1] == ":":
        p += "\\"
    return p.replace("/", "\\")


def _hidden(entry):
    try:
        return bool(entry.stat(follow_symlinks=False).st_file_attributes & stat.FILE_ATTRIBUTE_HIDDEN) or entry.name.startswith(".")
    except (OSError, AttributeError):
        return False


def info(ctx, path):
    p = expand(path)
    return {"path": p, "exists": os.path.exists(p), "is_dir": os.path.isdir(p)}


def complete(ctx, path, limit=40):
    """Everything in the folder of `path` whose name starts with the last path segment."""
    p = expand(path)
    out = {"path": p, "exists": bool(p) and os.path.exists(p), "is_dir": bool(p) and os.path.isdir(p), "items": [], "more": 0}
    if not p:
        return out
    if p.endswith("\\"):
        base, prefix = p, ""
    else:
        base, prefix = os.path.split(p)
    if not base or not os.path.isdir(base):
        return out
    show_hidden = bool(ctx.settings.get("show_hidden"))
    items = []
    try:
        with os.scandir(base) as it:
            for e in it:
                if prefix and not e.name.lower().startswith(prefix.lower()):
                    continue
                if not show_hidden and _hidden(e):
                    continue
                try:
                    is_dir = e.is_dir()
                except OSError:
                    is_dir = False
                items.append({"name": e.name, "path": os.path.join(base, e.name), "dir": is_dir})
    except OSError as ex:
        out["error"] = f"{type(ex).__name__}: {ex.strerror or ex}"
        return out
    # exact name first, then folders, then files, alphabetically
    items.sort(key=lambda x: (x["name"].lower() != prefix.lower(), not x["dir"], x["name"].lower()))
    out["items"], out["more"] = items[:int(limit)], max(0, len(items) - int(limit))
    return out


def places(ctx):
    """The user's known folders (respects OneDrive / redirected folders)."""
    names = [("Desktop", "Desktop"), ("Downloads", "{374DE290-123F-4565-9164-39C4925E467B}"), ("Documents", "Personal"),
             ("Pictures", "My Pictures"), ("Music", "My Music"), ("Videos", "My Video")]
    found = {}
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders") as k:
            for label, value in names:
                try:
                    found[label] = os.path.expandvars(winreg.QueryValueEx(k, value)[0])
                except OSError:
                    pass
    except (ImportError, OSError):
        pass
    home = os.path.expanduser("~")
    out = [{"name": "Home", "path": home}]
    for label, _ in names:
        out.append({"name": label, "path": found.get(label) or os.path.join(home, label)})
    out += [{"name": "AppData", "path": os.environ.get("APPDATA", "")},
            {"name": "Temp", "path": os.environ.get("TEMP", "")}]
    return [dict(p, dir=True) for p in out if p["path"] and os.path.isdir(p["path"])]


# ---------------------------------------------------------------- pins
def _pins_file(ctx):
    return os.path.join(ctx.data_dir, "pins.json")


def _load(ctx):
    try:
        with open(_pins_file(ctx), encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def _save(ctx, pins):
    tmp = _pins_file(ctx) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(pins, f, indent=2, ensure_ascii=False)
    os.replace(tmp, _pins_file(ctx))


def pins(ctx):
    return [dict(p, exists=os.path.exists(p["path"]), dir=os.path.isdir(p["path"])) for p in _load(ctx)]


def pin(ctx, path, name=None):
    p = expand(path).rstrip("\\") or expand(path)
    if len(p) == 2 and p[1] == ":":
        p += "\\"
    if not os.path.exists(p):
        raise FileNotFoundError(f"Not found: {p}")
    with _lock:
        data = [x for x in _load(ctx) if os.path.normcase(x["path"]) != os.path.normcase(p)]
        data.append({"path": p, "name": name or os.path.basename(p.rstrip("\\")) or p})
        _save(ctx, data)
    return pins(ctx)


def unpin(ctx, path):
    with _lock:
        _save(ctx, [x for x in _load(ctx) if os.path.normcase(x["path"]) != os.path.normcase(expand(path))])
    return pins(ctx)
