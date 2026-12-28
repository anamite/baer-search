"""Clipboard history backend.

A watcher thread checks the clipboard sequence number a few times a second (one cheap syscall) and, when it
changed, stores the new content in clipboard.db (SQLite, stdlib):
  text  - CF_UNICODETEXT
  files - CF_HDROP (files copied in Explorer), stored as one path per line
  image - stored as images/<hash>.png. Bitmaps (CF_DIB) are encoded to PNG here (pure Python + zlib) with no row
          filters, so they can be turned back into a bitmap for pasting without decoding a general PNG.
Copying something that is already in the history moves it to the top instead of adding a duplicate.
Skipped: content marked private (password managers), programs on the ignore list, and Bär's own short-lived
clipboard use (grabbing a selection for the Writer, pasting a result back).
"""
import base64
import contextlib
import hashlib
import os
import sqlite3
import struct
import subprocess
import threading
import time
import winreg
import zlib

from core import winapi as w

POLL = 0.4
DEFAULT_HOTKEY = "win+alt+v"
_lock = threading.RLock()
_stop = threading.Event()   # replaced on every setup(), so a reload never leaves the old watcher running
_fmts = {}

SCHEMA = """
CREATE TABLE IF NOT EXISTS clips(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts REAL NOT NULL,
  kind TEXT NOT NULL,              -- text | image | files
  text TEXT NOT NULL DEFAULT '',   -- the text, the file list, or 'Image 1920×1080'
  hash TEXT NOT NULL UNIQUE,
  img TEXT,                        -- image file name in images/
  fmt TEXT,                        -- image: 'dib' (made here, can paste as bitmap) | 'png' (from the source app)
  w INTEGER, h INTEGER,
  size INTEGER NOT NULL DEFAULT 0,
  app TEXT NOT NULL DEFAULT '',
  pinned INTEGER NOT NULL DEFAULT 0,
  uses INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS clips_ts ON clips(ts);
"""


# ---------------------------------------------------------------- storage
def _root(ctx):
    d = os.path.join(ctx.data_dir, "clipboard")
    os.makedirs(os.path.join(d, "images"), exist_ok=True)
    return d


@contextlib.contextmanager
def _db(ctx):
    con = sqlite3.connect(os.path.join(_root(ctx), "clipboard.db"), timeout=5)
    con.row_factory = sqlite3.Row
    try:
        with con:
            yield con
    finally:
        con.close()


def _init(ctx):
    with _lock, _db(ctx) as db:
        db.executescript(SCHEMA)


def _img_path(ctx, name):
    return os.path.join(_root(ctx), "images", os.path.basename(name))


def _remove_images(ctx, db, names):
    for name in {n for n in names if n}:
        if not db.execute("SELECT 1 FROM clips WHERE img=? LIMIT 1", (name,)).fetchone():
            try:
                os.remove(_img_path(ctx, name))
            except OSError:
                pass


def _prune(ctx, db):
    try:
        keep = max(10, int(ctx.settings.get("max_entries") or 2000))
    except (TypeError, ValueError):
        keep = 2000
    old = db.execute("SELECT id, img FROM clips WHERE pinned=0 ORDER BY ts DESC LIMIT -1 OFFSET ?", (keep,)).fetchall()
    if old:
        db.executemany("DELETE FROM clips WHERE id=?", [(r["id"],) for r in old])
        _remove_images(ctx, db, [r["img"] for r in old])


def _store(ctx, kind, text, app, digest=None, img=None, fmt=None, wh=(None, None), size=None):
    digest = digest or hashlib.sha1(f"{kind}\0{text}".encode("utf-8")).hexdigest()
    now = time.time()
    with _lock, _db(ctx) as db:
        row = db.execute("SELECT id FROM clips WHERE hash=?", (digest,)).fetchone()
        if row:   # copied again: move it to the top
            db.execute("UPDATE clips SET ts=?, app=CASE WHEN ?<>'' THEN ? ELSE app END WHERE id=?", (now, app, app, row["id"]))
        else:
            db.execute("INSERT INTO clips(ts, kind, text, hash, img, fmt, w, h, size, app) VALUES(?,?,?,?,?,?,?,?,?,?)",
                       (now, kind, text, digest, img, fmt, wh[0], wh[1], size if size is not None else len(text), app))
            _prune(ctx, db)
    ctx.emit("changed")


# ---------------------------------------------------------------- images: bitmap <-> PNG (no dependencies)
def _chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def dib_to_png(dib):
    """CF_DIB (24/32-bit) -> (png bytes, w, h), or None for formats we don't handle. Alpha is dropped: most apps
    leave it at 0 in clipboard bitmaps, which would make the image look empty."""
    if len(dib) < 40:
        return None
    bi_size, width, height, _planes, bpp, comp = struct.unpack_from("<IiiHHI", dib, 0)
    if bpp not in (24, 32) or comp not in (0, 3) or width <= 0 or height == 0:
        return None
    clr_used = struct.unpack_from("<I", dib, 32)[0] if bi_size >= 36 else 0
    masks = 12 if comp == 3 and bi_size == 40 else 0
    off = bi_size + masks + clr_used * 4
    top_down, height = height < 0, abs(height)
    bpb = bpp // 8
    stride = ((width * bpp + 31) // 32) * 4
    if len(dib) < off + stride * height:
        return None
    raw = bytearray()
    rgb = bytearray(width * 3)
    for y in range(height):
        start = off + (y if top_down else height - 1 - y) * stride
        row = dib[start:start + width * bpb]
        rgb[0::3], rgb[1::3], rgb[2::3] = row[2::bpb], row[1::bpb], row[0::bpb]
        raw += b"\0"
        raw += rgb
    png = (b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
           + _chunk(b"IDAT", zlib.compress(bytes(raw), 6)) + _chunk(b"IEND", b""))
    return png, width, height


def png_size(png):
    if png[:8] == b"\x89PNG\r\n\x1a\n" and png[12:16] == b"IHDR":
        return struct.unpack(">II", png[16:24])
    return None, None


def png_to_dib(png):
    """Only for PNGs made by dib_to_png (8-bit RGB, no filters): back to a bottom-up 24-bit CF_DIB."""
    pos, width, height, idat = 8, None, None, []
    while pos + 8 <= len(png):
        ln = struct.unpack_from(">I", png, pos)[0]
        tag, data = png[pos + 4:pos + 8], png[pos + 8:pos + 8 + ln]
        pos += 12 + ln
        if tag == b"IHDR":
            width, height, depth, ctype, _c, _f, interlace = struct.unpack(">IIBBBBB", data)
            if depth != 8 or ctype != 2 or interlace:
                return None
        elif tag == b"IDAT":
            idat.append(data)
        elif tag == b"IEND":
            break
    if not width:
        return None
    raw = zlib.decompress(b"".join(idat))
    rs = width * 3 + 1
    if len(raw) < rs * height:
        return None
    stride = ((width * 24 + 31) // 32) * 4
    pad = b"\0" * (stride - width * 3)
    out = bytearray(struct.pack("<IiiHHIIiiII", 40, width, height, 1, 24, 0, stride * height, 2835, 2835, 0, 0))
    bgr = bytearray(width * 3)
    for y in range(height - 1, -1, -1):
        r = raw[y * rs:(y + 1) * rs]
        if r[0] != 0:
            return None
        bgr[0::3], bgr[1::3], bgr[2::3] = r[3::3], r[2::3], r[1::3]
        out += bgr
        out += pad
    return bytes(out)


# ---------------------------------------------------------------- watcher
def _formats():
    if not _fmts:
        _fmts.update(png=w.clipboard_format("PNG"),
                     exclude=w.clipboard_format("ExcludeClipboardContentFromMonitorProcessing"),
                     viewer_ignore=w.clipboard_format("Clipboard Viewer Ignore"),
                     can_include=w.clipboard_format("CanIncludeInClipboardHistory"),
                     drop_effect=w.clipboard_format("Preferred DropEffect"))
    return _fmts


def _ignored_apps(ctx):
    out = set()
    for part in str(ctx.settings.get("ignore_apps") or "").replace(";", ",").split(","):
        p = part.strip().lower()
        if p:
            out.add(p if p.endswith(".exe") else p + ".exe")
    return out


def _num(v, default):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def capture(ctx):
    """Store what is on the clipboard now (if it should be). Returns the kind stored, or None."""
    s = ctx.settings
    if not s.get("record", True) or ctx.clipboard_quiet:
        return None
    f = _formats()
    if w.has_format(f["exclude"]) or w.has_format(f["viewer_ignore"]):
        return None   # the app asked clipboard managers to stay away (password managers do)
    if w.has_format(f["can_include"]):
        v = (w.read_clipboard([f["can_include"]]) or {}).get(f["can_include"])
        if v and int.from_bytes(v[:4], "little") == 0:
            return None
    app = w.clipboard_owner_exe()
    if app.lower() in _ignored_apps(ctx):
        return None

    files = w.clipboard_files()
    if files:
        _store(ctx, "files", "\n".join(files), app)
        return "files"

    text = w.get_clipboard()
    if text:
        text = text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")   # lone surrogates can't go into SQLite
    if text and text.strip():
        if len(text) > _num(s.get("max_text_kb"), 1024) * 1024:
            return None
        _store(ctx, "text", text, app)
        return "text"

    if not s.get("keep_images", True) or not (w.has_format(w.CF_DIB) or w.has_format(f["png"])):
        return None
    data = w.read_clipboard([w.CF_DIB, f["png"]]) or {}
    made = dib_to_png(data[w.CF_DIB]) if data.get(w.CF_DIB) else None
    if made:
        png, iw, ih = made
        fmt = "dib"
    elif data.get(f["png"]):
        png, fmt = data[f["png"]], "png"
        iw, ih = png_size(png)
    else:
        return None
    if len(png) > _num(s.get("max_image_mb"), 20) * 1024 * 1024:
        return None
    digest = hashlib.sha1(png).hexdigest()
    name = digest[:20] + ".png"
    path = _img_path(ctx, name)
    if not os.path.exists(path):
        with open(path + ".tmp", "wb") as fh:
            fh.write(png)
        os.replace(path + ".tmp", path)
    _store(ctx, "image", f"Image {iw}×{ih}" if iw else "Image", app, digest=digest, img=name, fmt=fmt,
           wh=(iw, ih), size=len(png))
    return "image"


def _loop(ctx, stop):
    if stop.wait(1.5):   # let the window and tray come up first
        return   # let the window and tray come up first
    try:
        capture(ctx)  # what is on the clipboard right now
    except Exception as e:
        print("clipboard:", e)
    last = w.user32.GetClipboardSequenceNumber()
    while not stop.wait(POLL):
        seq = w.user32.GetClipboardSequenceNumber()
        if seq == last:
            continue
        time.sleep(0.12)   # let the copying app finish putting all its formats on the clipboard
        last = w.user32.GetClipboardSequenceNumber()
        try:
            capture(ctx)
        except Exception as e:
            print("clipboard:", e)


def setup(ctx):
    global _stop
    _init(ctx)
    _stop.set()                 # stop a watcher from before a reload, if any
    _stop = threading.Event()
    threading.Thread(target=_loop, args=(ctx, _stop), daemon=True, name="clipboard-watch").start()


def teardown(ctx):
    _stop.set()


# ---------------------------------------------------------------- API (view.js)
def _row(r):
    text = r["text"]
    first = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
    return {"id": r["id"], "ts": r["ts"], "kind": r["kind"], "title": first[:300], "preview": text[:600],
            "chars": len(text), "lines": text.count("\n") + 1, "app": r["app"], "pinned": bool(r["pinned"]),
            "w": r["w"], "h": r["h"], "size": r["size"], "uses": r["uses"]}


def entries(ctx, query="", kind="all", offset=0, limit=100):
    where, args = [], []
    for tok in str(query or "").split()[:8]:
        like = "%" + tok.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        where.append("(text LIKE ? ESCAPE '\\' OR app LIKE ? ESCAPE '\\')")
        args += [like, like]
    if kind in ("text", "image", "files"):
        where.append("kind=?")
        args.append(kind)
    elif kind == "pinned":
        where.append("pinned=1")
    pinned_first = 1 if (kind == "all" and not query) else 0
    sql = (f"SELECT * FROM clips {'WHERE ' + ' AND '.join(where) if where else ''} "
           f"ORDER BY (CASE WHEN ? THEN pinned ELSE 0 END) DESC, ts DESC LIMIT ? OFFSET ?")
    with _db(ctx) as db:
        rows = db.execute(sql, (*args, pinned_first, int(limit), int(offset))).fetchall()
        total = db.execute("SELECT COUNT(*) FROM clips").fetchone()[0]
    return {"items": [_row(r) for r in rows], "total": total, "recording": bool(ctx.settings.get("record", True))}


def _get(ctx, id):
    with _db(ctx) as db:
        r = db.execute("SELECT * FROM clips WHERE id=?", (int(id),)).fetchone()
    if not r:
        raise KeyError("This entry is no longer in the history")
    return r


def get(ctx, id):
    r = _get(ctx, id)
    out = _row(r)
    out["text"] = r["text"]
    if r["kind"] == "image":
        try:
            with open(_img_path(ctx, r["img"]), "rb") as fh:
                out["image"] = "data:image/png;base64," + base64.b64encode(fh.read()).decode()
        except OSError:
            out["image"] = None
    elif r["kind"] == "files":
        out["files"] = [{"path": p, "exists": os.path.exists(p)} for p in r["text"].splitlines()]
    return out


def _put(ctx, r):
    """Put an entry on the clipboard. The watcher then sees it and moves it to the top."""
    if r["kind"] == "text":
        ok = w.write_clipboard({w.CF_UNICODETEXT: r["text"]})
    elif r["kind"] == "files":
        paths = [p for p in r["text"].splitlines() if p]
        f = _formats()
        ok = w.write_clipboard({w.CF_HDROP: w.files_to_hdrop(paths), f["drop_effect"]: (1).to_bytes(4, "little"),
                                w.CF_UNICODETEXT: "\r\n".join(paths)})
    else:
        with open(_img_path(ctx, r["img"]), "rb") as fh:
            png = fh.read()
        items = {_formats()["png"]: png}
        dib = png_to_dib(png) if r["fmt"] == "dib" else None
        if dib:
            items[w.CF_DIB] = dib
        ok = w.write_clipboard(items)
    if not ok:
        raise RuntimeError("The clipboard is busy (another app has it open). Try again.")
    with _lock, _db(ctx) as db:
        db.execute("UPDATE clips SET uses=uses+1, ts=? WHERE id=?", (time.time(), r["id"]))


def copy(ctx, id):
    _put(ctx, _get(ctx, id))
    return True


def paste(ctx, id):
    r = _get(ctx, id)
    _put(ctx, r)
    ctx.remember_action(f"Pasted {'an image' if r['kind'] == 'image' else 'files' if r['kind'] == 'files' else 'text'} "
                        f"from clipboard history{' (copied in ' + r['app'] + ')' if r['app'] else ''}")
    ctx.paste_to_target()
    return True


def pin(ctx, id, pinned=True):
    with _lock, _db(ctx) as db:
        db.execute("UPDATE clips SET pinned=? WHERE id=?", (1 if pinned else 0, int(id)))
    ctx.emit("changed")
    return True


def delete(ctx, id):
    with _lock, _db(ctx) as db:
        r = db.execute("SELECT img FROM clips WHERE id=?", (int(id),)).fetchone()
        db.execute("DELETE FROM clips WHERE id=?", (int(id),))
        if r:
            _remove_images(ctx, db, [r["img"]])
    ctx.emit("changed")
    return True


def clear(ctx, keep_pinned=True):
    with _lock, _db(ctx) as db:
        cond = "WHERE pinned=0" if keep_pinned else ""
        imgs = [r["img"] for r in db.execute(f"SELECT img FROM clips {cond}").fetchall()]
        db.execute(f"DELETE FROM clips {cond}")
        _remove_images(ctx, db, imgs)
    ctx.emit("changed")
    return True


def set_recording(ctx, on=True):
    ctx.set_setting("record", bool(on))
    return bool(on)


def stats(ctx):
    with _db(ctx) as db:
        r = db.execute("SELECT COUNT(*) n, SUM(kind='image') imgs, SUM(pinned) pins, SUM(size) bytes FROM clips").fetchone()
    return {"count": r["n"] or 0, "images": r["imgs"] or 0, "pinned": r["pins"] or 0, "bytes": r["bytes"] or 0,
            "folder": _root(ctx)}


# ---------------------------------------------------------------- Win+V
# Explorer owns Win+V. Adding "V" to HKCU\...\Explorer\Advanced\DisabledHotkeys makes Explorer leave it alone
# (after Explorer restarts or you sign in again), and Bär can register it. Undo removes the "V" again.
ADV = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced"


def _disabled_hotkeys():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, ADV) as k:
            return str(winreg.QueryValueEx(k, "DisabledHotkeys")[0] or "")
    except OSError:
        return ""


def winv_status(ctx):
    hk = str(ctx.settings.get("hotkey") or "").replace(" ", "").lower()
    return {"freed": "V" in _disabled_hotkeys().upper(), "using": hk in ("win+v", "super+v"), "hotkey": ctx.settings.get("hotkey")}


def winv_take(ctx, on=True):
    cur = _disabled_hotkeys()
    new = (cur if "V" in cur.upper() else cur + "V") if on else "".join(c for c in cur if c.upper() != "V")
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, ADV) as k:
        if new:
            winreg.SetValueEx(k, "DisabledHotkeys", 0, winreg.REG_SZ, new)
        else:
            try:
                winreg.DeleteValue(k, "DisabledHotkeys")
            except OSError:
                pass
    ctx.set_setting("hotkey", "win+v" if on else DEFAULT_HOTKEY)
    return winv_status(ctx)


def restart_explorer(ctx):
    """Restart Explorer so it re-reads DisabledHotkeys, then register Bär's hotkeys again."""
    flags = 0x08000000  # CREATE_NO_WINDOW
    subprocess.run(["taskkill", "/f", "/im", "explorer.exe"], creationflags=flags, capture_output=True)
    time.sleep(1.0)
    subprocess.Popen(["explorer.exe"], creationflags=flags)
    threading.Timer(4.0, ctx.refresh_hotkeys).start()
    return True
