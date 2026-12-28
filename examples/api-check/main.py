"""API status: GET each configured endpoint in parallel and report status, latency and an optional JSON field."""
import json
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor


def _endpoints(ctx):
    out = []
    for line in (ctx.settings.get("endpoints") or "").splitlines():
        parts = [p.strip() for p in line.split("|")]
        if len(parts) >= 2 and parts[1].startswith(("http://", "https://")):
            out.append({"name": parts[0] or parts[1], "url": parts[1], "field": parts[2] if len(parts) > 2 else ""})
    return out


def _pick(data, path):
    for key in path.split("."):
        if isinstance(data, list) and key.isdigit():
            data = data[int(key)]
        elif isinstance(data, dict):
            data = data.get(key)
        else:
            return None
    return data


def _check(ep, timeout, header):
    headers = {"User-Agent": "Baer-API-status/1.0", "Accept": "application/json, */*"}
    if header and ":" in header:
        k, v = header.split(":", 1)
        headers[k.strip()] = v.strip()
    t0 = time.perf_counter()
    res = {**ep, "ok": False, "status": None, "ms": None, "value": None, "error": None}
    try:
        with urllib.request.urlopen(urllib.request.Request(ep["url"], headers=headers), timeout=timeout) as r:
            body = r.read(200_000)
            res["status"], res["ok"] = r.status, 200 <= r.status < 400
    except urllib.error.HTTPError as e:
        res["status"], body = e.code, b""
        res["error"] = f"HTTP {e.code} {e.reason}"
    except Exception as e:
        res["error"], body = str(getattr(e, "reason", e)), b""
    res["ms"] = round((time.perf_counter() - t0) * 1000)
    if ep["field"] and body:
        try:
            v = _pick(json.loads(body), ep["field"])
            res["value"] = v if isinstance(v, (str, int, float, bool)) or v is None else json.dumps(v)[:200]
        except (ValueError, IndexError):
            res["value"] = "(not JSON)"
    return res


def check(ctx, name=None):
    """Check all endpoints, or only those whose name contains `name`."""
    eps = _endpoints(ctx)
    if name:
        eps = [e for e in eps if name.lower() in e["name"].lower()] or eps
    timeout = float(ctx.settings.get("timeout") or 8)
    with ThreadPoolExecutor(max_workers=8) as pool:
        return list(pool.map(lambda e: _check(e, timeout, ctx.settings.get("header") or ""), eps))
