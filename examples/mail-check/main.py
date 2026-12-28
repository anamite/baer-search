"""Mail check: unread mails from Outlook desktop (COM via PowerShell, no credentials) or IMAP (stdlib imaplib)."""
import email
import email.header
import email.utils
import imaplib
import json
import re
import subprocess

CREATE_NO_WINDOW = 0x08000000

OUTLOOK_PS = r"""
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
$o = New-Object -ComObject Outlook.Application
$inbox = $o.GetNamespace('MAPI').GetDefaultFolder(6)
$items = $inbox.Items.Restrict('[UnRead] = True')
$items.Sort('[ReceivedTime]', $true)
$out = @(); $i = 0
foreach ($m in $items) {
  if ($i -ge __LIMIT__) { break }; $i++
  $p = ''
  if (__PREVIEW__) { $b = ($m.Body -replace '\s+', ' '); $p = $b.Substring(0, [Math]::Min(200, $b.Length)) }
  $out += [pscustomobject]@{ id = $m.EntryID; subject = $m.Subject; from = $m.SenderName; received = $m.ReceivedTime.ToString('s'); preview = $p }
}
[pscustomobject]@{ total = $items.Count; items = $out } | ConvertTo-Json -Compress -Depth 4
"""


def _ps(script, timeout=60):
    r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
                       capture_output=True, timeout=timeout, creationflags=CREATE_NO_WINDOW)
    if r.returncode != 0:
        err = r.stderr.decode("utf-8", errors="replace").strip().splitlines()
        raise RuntimeError("Outlook: " + (err[0] if err else "PowerShell failed") +
                           " (is classic Outlook installed? New Outlook has no automation; use IMAP instead)")
    return r.stdout.decode("utf-8", errors="replace")


def _decode(v):
    try:
        return str(email.header.make_header(email.header.decode_header(v or "")))
    except Exception:
        return v or ""


def unread(ctx, limit=None):
    s = ctx.settings
    limit = max(1, min(100, int(limit or s.get("limit") or 20)))
    if (s.get("source") or "outlook") == "outlook":
        script = OUTLOOK_PS.replace("__LIMIT__", str(limit)).replace("__PREVIEW__", "$true" if s.get("preview") else "$false")
        data = json.loads(_ps(script) or "{}")
        items = data.get("items") or []
        if isinstance(items, dict):
            items = [items]
        return {"source": "outlook", "total": data.get("total", len(items)), "items": items}

    if not (s.get("imap_server") and s.get("imap_user") and s.get("imap_password")):
        raise RuntimeError("Fill in the IMAP server, user name and password in Settings → Plugins → Mail check")
    with imaplib.IMAP4_SSL(s["imap_server"], int(s.get("imap_port") or 993), timeout=20) as m:
        m.login(s["imap_user"], s["imap_password"])
        m.select(f'"{s.get("imap_folder") or "INBOX"}"', readonly=True)
        _, ids = m.search(None, "UNSEEN")
        ids = ids[0].split()
        items = []
        for mid in reversed(ids[-limit:]):
            _, msg = m.fetch(mid, "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])")
            h = email.message_from_bytes(msg[0][1])
            when = email.utils.parsedate_to_datetime(h.get("Date")) if h.get("Date") else None
            items.append({"id": mid.decode(), "subject": _decode(h.get("Subject")),
                          "from": email.utils.parseaddr(_decode(h.get("From")))[0] or _decode(h.get("From")),
                          "received": when.strftime("%Y-%m-%dT%H:%M:%S") if when else "", "preview": ""})
        return {"source": "imap", "total": len(ids), "items": items}


def open_mail(ctx, id):
    if (ctx.settings.get("source") or "outlook") != "outlook":
        return False
    if not re.fullmatch(r"[0-9A-Fa-f]{16,512}", id or ""):
        raise ValueError("bad mail id")
    _ps(f"$o = New-Object -ComObject Outlook.Application; $o.Session.GetItemFromID('{id}').Display()", timeout=30)
    return True
