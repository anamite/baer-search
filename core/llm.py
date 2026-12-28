"""OpenAI-compatible streaming client (stdlib only) with token-usage capture."""
import json
import urllib.error
import urllib.request

OUTPUT_RULE = (
    "\n\nReturn ONLY the resulting text. No preamble, no explanations, no quotes, "
    "no markdown code fences. Keep the original language, line breaks and formatting "
    "unless the task requires changing them."
)

# base URLs that rejected `stream_options` once; we stop sending it to them for this session
_NO_USAGE = set()


class HTTPStatusError(RuntimeError):
    def __init__(self, code, detail):
        super().__init__(f"HTTP {code}: {detail}")
        self.code = code


def is_local(url):
    return "localhost" in url or "127.0.0.1" in url


def _post(url, body, provider):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST", headers={
        "Content-Type": "application/json",
        "Authorization": f"Bearer {provider.get('api_key', '')}",
        "x-api-key": provider.get("api_key", ""),  # some gateways want this instead
        "HTTP-Referer": "https://github.com/baer-local", "X-Title": "Baer",
    })
    try:
        return urllib.request.urlopen(req, timeout=120)
    except urllib.error.HTTPError as e:
        raise HTTPStatusError(e.code, e.read().decode(errors="replace")[:600])


def stream_chat(provider, messages, on_delta, cancel, tools=None):
    """Streams the answer into on_delta.
    Returns {"usage": dict | None, "tool_calls": [OpenAI tool calls], "finish_reason": str | None}."""
    url = provider["base_url"].rstrip("/") + "/chat/completions"
    body = {"model": provider["model"], "messages": messages, "stream": True}
    if provider.get("temperature") not in (None, ""):
        body["temperature"] = float(provider["temperature"])
    # Optional provider-specific fields merged into the request body,
    # e.g. {"reasoning_effort": "none"} to turn off thinking on Ollama.
    extra = provider.get("extra")
    if isinstance(extra, dict):
        body.update(extra)
    if tools:
        body["tools"] = tools
        body.setdefault("tool_choice", "auto")
    want_usage = provider.get("stream_usage", True) is not False and url not in _NO_USAGE and "stream_options" not in body
    if want_usage:
        body["stream_options"] = {"include_usage": True}
    try:
        resp = _post(url, body, provider)
    except HTTPStatusError as e:
        if not want_usage or e.code not in (400, 422):
            raise
        _NO_USAGE.add(url)  # provider doesn't understand stream_options: retry without it
        body.pop("stream_options", None)
        resp = _post(url, body, provider)

    usage, finish, calls = None, None, {}
    result = lambda: {"usage": usage, "finish_reason": finish,
                      "tool_calls": [_finish_call(calls[k], k) for k in sorted(calls)]}
    with resp:
        for raw in resp:
            if cancel.is_set():
                return result()
            line = raw.decode("utf-8", errors="replace").strip()
            if not line.startswith("data:"):
                continue
            data = line[5:].strip()
            if data == "[DONE]":
                break
            try:
                chunk = json.loads(data)
            except json.JSONDecodeError:
                continue
            if chunk.get("error"):
                raise RuntimeError(str(chunk["error"]))
            if chunk.get("usage"):
                usage = chunk["usage"]
            choices = chunk.get("choices") or []
            if choices:
                ch = choices[0]
                finish = ch.get("finish_reason") or finish
                d = ch.get("delta") or ch.get("message") or {}
                if d.get("content"):
                    on_delta(d["content"])
                for i, tc in enumerate(d.get("tool_calls") or []):
                    idx = tc.get("index", len(calls) if tc.get("id") else max(calls, default=i))
                    c = calls.setdefault(idx, {"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
                    if tc.get("id"):
                        c["id"] = tc["id"]
                    f = tc.get("function") or {}
                    if f.get("name"):
                        c["function"]["name"] += f["name"]
                    args = f.get("arguments")
                    if isinstance(args, (dict, list)):  # some servers (Ollama) send parsed JSON
                        args = json.dumps(args)
                    if args:
                        c["function"]["arguments"] += args
    return result()


def _finish_call(c, idx):
    c = {**c, "function": dict(c["function"])}
    c["id"] = c["id"] or f"call_{idx}"
    c["function"]["arguments"] = c["function"]["arguments"] or "{}"
    return c


def clean_output(text):
    t = text.strip("\n")
    if t.startswith("```"):
        lines = t.split("\n")
        if lines[-1].strip().startswith("```"):
            t = "\n".join(lines[1:-1])
    return t


def message_text(content):
    """Plain text of a message `content` (string, or a list of OpenAI content parts)."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        out = []
        for p in content:
            if isinstance(p, dict):
                out.append(p.get("text") if p.get("type") == "text" else "[image]")
        return "\n".join(x for x in out if x)
    return ""


def estimate_tokens(text):
    return (len(text) + 3) // 4 if text else 0
