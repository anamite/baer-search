"""Calendar: reads the default Outlook calendar through Outlook's COM automation (via PowerShell),
caches it in calendar.json, refreshes in the background while Outlook runs, and can alert before meetings."""
import json
import os
import re
import subprocess
import threading
import time

CREATE_NO_WINDOW = 0x08000000
_stop = threading.Event()
_lock = threading.Lock()
_alerted = set()
JOIN = re.compile(r"https://(?:teams\.microsoft\.com/l/meetup-join/[^\s\"'<>]+|[\w.-]*zoom\.us/j/[^\s\"'<>]+|meet\.google\.com/[a-z-]+|[\w.-]+\.webex\.com/[^\s\"'<>]+)", re.I)

PS = r"""
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
if (-not (Get-Process OUTLOOK -ErrorAction SilentlyContinue)) { '{"running":false}'; exit }
$o = New-Object -ComObject Outlook.Application
$cal = $o.GetNamespace('MAPI').GetDefaultFolder(9)
$items = $cal.Items
$items.Sort('[Start]')            # order matters: sort first, then expand recurring meetings
$items.IncludeRecurrences = $true
$from = (Get-Date).Date; $to = $from.AddDays(__DAYS__)
$f = "[Start] < '" + $to.ToString('g') + "' AND [End] > '" + $from.ToString('g') + "'"
$out = @()
foreach ($a in $items.Restrict($f)) {
  if ($a.Start -ge $to) { break }
  $body = ''
  if (__BODY__) { try { $b = [string]$a.Body; if ($b.Length -gt 4000) { $b = $b.Substring(0, 4000) }; $body = $b } catch {} }
  $out += [pscustomobject]@{ id = $a.EntryID; subject = $a.Subject; start = $a.Start.ToString('s'); end = $a.End.ToString('s');
    allday = $a.AllDayEvent; location = $a.Location; organizer = $a.Organizer; busy = $a.BusyStatus; body = $body;
    recurring = $a.IsRecurring; online = $(try { $a.IsOnlineMeeting } catch { $false }) }
  if ($out.Count -ge 300) { break }
}
[pscustomobject]@{ running = $true; events = $out } | ConvertTo-Json -Compress -Depth 4
"""


def _ps(script, timeout=60):
    r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
                       capture_output=True, timeout=timeout, creationflags=CREATE_NO_WINDOW)
    if r.returncode != 0:
        err = r.stderr.decode("utf-8", errors="replace").strip().splitlines()
        raise RuntimeError("Outlook: " + (err[0] if err else "PowerShell failed"))
    return r.stdout.decode("utf-8", errors="replace").strip()


def _cache(ctx):
    return os.path.join(ctx.data_dir, "calendar.json")


def _read(ctx):
    try:
        with open(_cache(ctx), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"ts": 0, "events": [], "running": None}


def refresh(ctx):
    """Read the calendar now (blocking, ~1-3 s). Keeps the old cache if Outlook isn't running."""
    s = ctx.settings
    days = max(1, min(31, int(s.get("days") or 7)))
    raw = _ps(PS.replace("__DAYS__", str(days)).replace("__BODY__", "$true" if s.get("scan_body", True) else "$false"))
    data = json.loads(raw or "{}")
    if not data.get("running"):
        old = _read(ctx)
        old["running"] = False
        return old
    evs = data.get("events") or []
    if isinstance(evs, dict):
        evs = [evs]
    out = []
    for e in evs:
        text = " ".join(str(e.get(k) or "") for k in ("location", "body"))
        m = JOIN.search(text)
        if s.get("hide_free") and e.get("busy") == 0:
            continue
        out.append({"id": e.get("id"), "subject": e.get("subject") or "(no title)", "start": e.get("start"), "end": e.get("end"),
                    "allday": bool(e.get("allday")), "location": e.get("location") or "", "organizer": e.get("organizer") or "",
                    "busy": e.get("busy"), "recurring": bool(e.get("recurring")), "join": m.group(0).rstrip(").,;>") if m else None})
    res = {"ts": time.time(), "running": True, "events": out}
    with _lock:
        tmp = _cache(ctx) + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(res, f, ensure_ascii=False)
        os.replace(tmp, _cache(ctx))
    ctx.emit("updated")
    return res


def events(ctx):
    return _read(ctx)


def open_item(ctx, id):
    if not re.fullmatch(r"[0-9A-Fa-f]{16,512}", id or ""):
        raise ValueError("bad item id")
    _ps(f"$o = New-Object -ComObject Outlook.Application; $o.Session.GetItemFromID('{id}').Display()", timeout=30)
    return True


def _alerts(ctx):
    mins = float(ctx.settings.get("alert_min") or 0)
    if mins <= 0:
        return
    now = time.time()
    for e in _read(ctx).get("events", []):
        if e.get("allday"):
            continue
        try:
            start = time.mktime(time.strptime(e["start"], "%Y-%m-%dT%H:%M:%S"))
        except (KeyError, ValueError):
            continue
        key = (e.get("id"), e.get("start"))
        if key not in _alerted and 0 <= start - now <= mins * 60 + 20:
            _alerted.add(key)
            when = time.strftime("%H:%M", time.localtime(start))
            ctx.notify(f"📅 {e['subject']}", f"{when} · in {max(1, round((start - now) / 60))} min" + (f" · {e['location']}" if e.get("location") else ""),
                       {"id": e.get("id"), "join": e.get("join")})


def _loop(ctx):
    time.sleep(8)
    last = 0
    while not _stop.is_set():
        every = max(1.0, float(ctx.settings.get("refresh_min") or 5)) * 60
        if time.time() - last >= every:
            try:
                refresh(ctx)
            except Exception as e:
                print("calendar refresh:", e)
            last = time.time()
        try:
            _alerts(ctx)
        except Exception as e:
            print("calendar alerts:", e)
        _stop.wait(30)


def setup(ctx):
    _stop.clear()
    threading.Thread(target=_loop, args=(ctx,), daemon=True, name="calendar").start()


def teardown(ctx):
    _stop.set()
