"""Notes backend. Each note is notes/<id>.html; images live in notes/images/ and are referenced as
src="quill-img:<file>" on disk, swapped for data: URLs while a note is open in the editor.
index.json keeps title, dates and the plain text (for search). Deleted notes go to notes/trash/."""
import base64
import hashlib
import json
import os
import re
import shutil
import threading
import time
import uuid

_lock = threading.Lock()
DATA_URL = re.compile(r'src="data:image/(png|jpeg|jpg|gif|webp|bmp);base64,([A-Za-z0-9+/=]+)"')
REF = re.compile(r'src="quill-img:([A-Za-z0-9._-]+)"')
MIME = {"png": "png", "jpeg": "jpeg", "jpg": "jpeg", "gif": "gif", "webp": "webp", "bmp": "bmp"}


def _dirs(ctx):
    root = os.path.join(ctx.data_dir, "notes")
    img = os.path.join(root, "images")
    os.makedirs(img, exist_ok=True)
    return root, img


def _index_path(ctx):
    return os.path.join(_dirs(ctx)[0], "index.json")


def _load_index(ctx):
    try:
        with open(_index_path(ctx), encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def _save_index(ctx, idx):
    tmp = _index_path(ctx) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(idx, f, ensure_ascii=False)
    os.replace(tmp, _index_path(ctx))


def _safe_id(nid):
    if not re.fullmatch(r"[a-f0-9]{8,32}", nid or ""):
        raise ValueError("bad note id")
    return nid


def _meta(n, full=False):
    m = {k: n.get(k) for k in ("id", "title", "created", "updated", "pinned")}
    text = n.get("text", "")
    m["snippet"] = text[:160]
    if full:
        m["text"] = text
    return m


# ---------------------------------------------------------------- public
def list_notes(ctx, with_text=False):
    idx = sorted(_load_index(ctx), key=lambda n: (not n.get("pinned"), -n.get("updated", 0)))
    return [_meta(n, with_text) for n in idx]


def load(ctx, id):
    root, img = _dirs(ctx)
    path = os.path.join(root, _safe_id(id) + ".html")
    try:
        with open(path, encoding="utf-8") as f:
            html = f.read()
    except FileNotFoundError:
        raise FileNotFoundError("This note no longer exists")

    def inline(m):
        fp = os.path.join(img, m.group(1))
        ext = m.group(1).rsplit(".", 1)[-1].lower()
        try:
            with open(fp, "rb") as f:
                return f'src="data:image/{MIME.get(ext, "png")};base64,{base64.b64encode(f.read()).decode()}"'
        except OSError:
            return 'src="" alt="missing image"'
    meta = next((n for n in _load_index(ctx) if n["id"] == id), {"id": id, "title": ""})
    return {**_meta(meta), "html": REF.sub(inline, html)}


def save(ctx, id=None, title="", html="", text=""):
    """Create (id=None) or update a note. Returns its metadata."""
    root, img = _dirs(ctx)

    def extract(m):
        ext, raw = m.group(1), base64.b64decode(m.group(2))
        name = hashlib.sha1(raw).hexdigest()[:16] + "." + ("jpg" if ext in ("jpeg", "jpg") else ext)
        fp = os.path.join(img, name)
        if not os.path.exists(fp):
            with open(fp, "wb") as f:
                f.write(raw)
        return f'src="quill-img:{name}"'
    stored = DATA_URL.sub(extract, html or "")
    with _lock:
        idx = _load_index(ctx)
        now = time.time()
        if id:
            _safe_id(id)
            n = next((x for x in idx if x["id"] == id), None)
            if n is None:
                n = {"id": id, "created": now}
                idx.append(n)
        else:
            n = {"id": uuid.uuid4().hex[:16], "created": now}
            idx.append(n)
        n.update(title=(title or "").strip()[:200] or "Untitled", updated=now, text=(text or "")[:50000])
        tmp = os.path.join(root, n["id"] + ".html.tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(stored)
        os.replace(tmp, os.path.join(root, n["id"] + ".html"))
        _save_index(ctx, idx)
    return _meta(n)


def set_pinned(ctx, id, pinned=True):
    with _lock:
        idx = _load_index(ctx)
        for n in idx:
            if n["id"] == id:
                n["pinned"] = bool(pinned)
        _save_index(ctx, idx)
    return True


def delete(ctx, id):
    root, _ = _dirs(ctx)
    _safe_id(id)
    trash = os.path.join(root, "trash")
    os.makedirs(trash, exist_ok=True)
    with _lock:
        src = os.path.join(root, id + ".html")
        if os.path.exists(src):
            shutil.move(src, os.path.join(trash, f"{id}-{int(time.time())}.html"))
        _save_index(ctx, [n for n in _load_index(ctx) if n["id"] != id])
    return True


def search(ctx, query, limit=20):
    q = (query or "").lower().strip()
    out = []
    for n in _load_index(ctx):
        t, body = n.get("title", "").lower(), n.get("text", "").lower()
        if q in t or q in body:
            i = body.find(q)
            snip = n.get("text", "")[max(0, i - 60): i + 120] if i >= 0 else n.get("text", "")[:160]
            out.append({**_meta(n), "snippet": snip, "in_title": q in t})
    out.sort(key=lambda x: (not x["in_title"], -x.get("updated", 0)))
    return out[:int(limit)]


def folder(ctx):
    return _dirs(ctx)[0]
