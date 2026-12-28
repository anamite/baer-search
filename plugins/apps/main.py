"""Apps backend. The app list comes from PowerShell's Get-StartApps (desktop + Store apps, exactly
what the Start menu shows). It takes ~1-2 s, so it is cached in apps.json and refreshed in the background."""
import json
import os
import subprocess
import threading
import time

CREATE_NO_WINDOW = 0x08000000
MAX_AGE = 6 * 3600
_lock = threading.Lock()
_refreshing = threading.Event()

SETTINGS_PAGES = [
    ("Bluetooth & devices", "ms-settings:bluetooth"), ("Display", "ms-settings:display"), ("Night light", "ms-settings:nightlight"),
    ("Sound", "ms-settings:sound"), ("Wi-Fi", "ms-settings:network-wifi"), ("Network & internet", "ms-settings:network"),
    ("VPN", "ms-settings:network-vpn"), ("Notifications", "ms-settings:notifications"), ("Focus", "ms-settings:focus"),
    ("Power & battery", "ms-settings:powersleep"), ("Storage", "ms-settings:storagesense"), ("Windows Update", "ms-settings:windowsupdate"),
    ("Installed apps", "ms-settings:appsfeatures"), ("Default apps", "ms-settings:defaultapps"), ("Startup apps", "ms-settings:startupapps"),
    ("Background", "ms-settings:personalization-background"), ("Colors / dark mode", "ms-settings:colors"), ("Taskbar", "ms-settings:taskbar"),
    ("Mouse", "ms-settings:mousetouchpad"), ("Keyboard", "ms-settings:keyboard"), ("Printers & scanners", "ms-settings:printers"),
    ("Date & time", "ms-settings:dateandtime"), ("Language & region", "ms-settings:regionlanguage"), ("Privacy & security", "ms-settings:privacy"),
    ("Microphone privacy", "ms-settings:privacy-microphone"), ("Camera privacy", "ms-settings:privacy-webcam"), ("About this PC", "ms-settings:about"),
    ("Multiple displays / projection", "ms-settings:display-advanced"), ("Clipboard", "ms-settings:clipboard"), ("Accounts", "ms-settings:yourinfo"),
]


def _cache(ctx):
    return os.path.join(ctx.data_dir, "apps.json")


def _counts_file(ctx):
    return os.path.join(ctx.data_dir, "launches.json")


def _read(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def _write(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(tmp, path)


def _scan():
    ps = ("[Console]::OutputEncoding=[Text.Encoding]::UTF8; "
          "Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress")
    out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", ps],
                         capture_output=True, timeout=30, creationflags=CREATE_NO_WINDOW)
    data = json.loads(out.stdout.decode("utf-8", errors="replace") or "[]")
    if isinstance(data, dict):
        data = [data]
    seen, apps = set(), []
    for a in data:
        name, aid = (a.get("Name") or "").strip(), (a.get("AppID") or "").strip()
        low = name.lower()
        if not name or not aid or low in seen:
            continue
        if any(w in low for w in ("uninstall", "deinstall", "readme", "release notes", "help and support")):
            continue  # Start-menu clutter
        seen.add(low)
        apps.append({"name": name, "id": aid})
    apps.sort(key=lambda x: x["name"].lower())
    return apps


def refresh(ctx):
    """Re-scan now (blocking). Returns the new list."""
    with _lock:
        apps = _scan()
        _write(_cache(ctx), {"ts": time.time(), "apps": apps})
    return apps


def _refresh_bg(ctx):
    if _refreshing.is_set():
        return
    _refreshing.set()

    def run():
        try:
            refresh(ctx)
            ctx.emit("updated")
        except Exception as e:
            print("apps refresh failed:", e)
        finally:
            _refreshing.clear()
    threading.Thread(target=run, daemon=True).start()


def apps(ctx):
    """Cached apps (+ launch counts). Starts a background refresh when the cache is old or missing."""
    c = _read(_cache(ctx), None)
    if not c or time.time() - c.get("ts", 0) > MAX_AGE:
        if c is None:
            try:
                c = {"apps": refresh(ctx)}
            except Exception as e:
                return {"apps": [], "counts": {}, "error": str(e)}
        else:
            _refresh_bg(ctx)
    pages = [{"name": n, "id": u, "settings": True} for n, u in SETTINGS_PAGES] if ctx.settings.get("settings_pages", True) else []
    return {"apps": c.get("apps", []), "pages": pages, "counts": _read(_counts_file(ctx), {})}


def launch(ctx, id):
    if id.startswith("ms-settings:"):
        os.startfile(id)
    else:
        subprocess.Popen(["explorer.exe", f"shell:AppsFolder\\{id}"], creationflags=CREATE_NO_WINDOW)
    with _lock:
        counts = _read(_counts_file(ctx), {})
        counts[id] = counts.get(id, 0) + 1
        _write(_counts_file(ctx), counts)
    return True


def location(ctx, id):
    """Best-effort file path of a desktop app (for 'Show in Explorer'); None for Store apps."""
    p = id
    if p.startswith("{"):  # {KNOWNFOLDERID}\rest -> resolve the two common ones
        guid, _, rest = p.partition("\\")
        base = {"{6D809377-6AF0-444B-8957-A3773F02200E}": os.environ.get("ProgramW6432", r"C:\Program Files"),
                "{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}": os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
                "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}": os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32"),
                "{F38BF404-1D43-42F2-9305-67DE0B28FC23}": os.environ.get("SystemRoot", r"C:\Windows")}.get(guid.upper())
        p = os.path.join(base, rest) if base else None
    return p if p and os.path.exists(p) else None
