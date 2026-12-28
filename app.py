"""
Bär ("bear") - a small, extensible launcher and LLM writing assistant for Windows. Bär finds things for you.

Select text anywhere -> press the hotkey -> the Writer opens on that text (prompts, word diff, accept & paste).
Press the hotkey with nothing selected -> the launcher: commands, calculator, AI chat, history, your own plugins.

Only dependency: pywebview (uses the Edge WebView2 that ships with Windows 10/11).
Everything else is ctypes + the standard library.
"""
import base64
import ctypes
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import traceback
import urllib.parse
import uuid

import webview

from core import winapi as w
from core.config import (APP_NAME, DIR_NAME, BUILTIN_PLUGINS_DIR, CONFIG_PATH, DATA_DIR, DOCS_DIR, EXAMPLES_DIR, HISTORY_PATH,
                         MEMORY_PATH, UI_DIR, USAGE_PATH, USER_PLUGINS_DIR, load_config, save_config)
from core.history import HistoryLog
from core.llm import OUTPUT_RULE, clean_output, estimate_tokens, is_local, message_text, stream_chat
from core.memory import Memory
from core.plugins import PluginHost
from core.usage import Usage
from core.tray import Tray

VERSION = "2.0.0"


# ----------------------------------------------------------------------------- API exposed to JS
class Api:
    def __init__(self, app):
        self._app = app

    # state & plugins
    def get_state(self):
        return {"config": self._app.cfg, "version": VERSION, "paths": {
            "config": CONFIG_PATH, "data": DATA_DIR, "plugins": USER_PLUGINS_DIR,
            "history": HISTORY_PATH, "docs": os.path.join(DOCS_DIR, "PLUGINS.md")}}

    def get_plugins(self):
        return self._app.plugins.list_for_ui()

    def reload_plugins(self):
        self._app.plugins.reload()
        self._app.ensure_hotkeys()
        return self._app.plugins.list_for_ui()

    def plugin_call(self, pid, fn, args=None):
        try:
            return {"ok": True, "result": self._app.plugins.call(pid, fn, args if args is not None else {})}
        except Exception as e:
            traceback.print_exc()
            return {"ok": False, "error": f"{type(e).__name__}: {e}"}

    def create_plugin(self, name):
        try:
            folder = self._app.plugins.create(name or "My tool")
            self._app.plugins.reload()
            os.startfile(folder)
            return {"ok": True, "path": folder}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    # AI
    def ai_start(self, rid, payload):
        self._app.start_ai(rid, payload or {})

    def ai_cancel(self, rid=None):
        self._app.cancel_ai(rid)

    # clipboard / target window
    def paste(self, text, ref=None):
        self._app.history.outcome(ref, "accepted")
        threading.Thread(target=self._app.paste_back, args=(text,), daemon=True).start()

    def copy(self, text, ref=None, hide=True):
        self._app.history.outcome(ref, "copied")
        if hide:
            self._app.hide()
        w.set_clipboard(text)

    def get_clipboard_text(self):
        return w.get_clipboard() or ""

    def get_clipboard_image(self):
        img = w.get_clipboard_image()
        if not img:
            return {"ok": False, "error": "There is no image in the clipboard"}
        mime, data = img
        return {"ok": True, "mime": mime, "data": base64.b64encode(data).decode()}

    def screenshot(self, timeout=60):
        """Hide the window, open the Windows snipping overlay, wait for the new clipboard image, show the window again."""
        app = self._app
        app.shot_cancel.clear()
        app.hide()
        time.sleep(0.15)
        seq = w.user32.GetClipboardSequenceNumber()
        os.startfile("ms-screenclip:")
        end = time.time() + timeout
        while time.time() < end and not app.shot_cancel.is_set():
            time.sleep(0.2)
            if w.user32.GetClipboardSequenceNumber() != seq and w.clipboard_has_image():
                time.sleep(0.15)
                res = self.get_clipboard_image()
                app.show_popup()
                return res
        if not app.shot_cancel.is_set():
            app.show_popup()
        return {"ok": False, "error": "No screenshot was taken"}

    def show(self):
        self._app.show_popup()

    def notify(self, pid, title, text, data=None):
        """Windows notification from a JS plugin; clicking it fires plugin.on('notification-click', data)."""
        return self._app.notify(pid, title, text, data)

    # AI memory (experimental)
    def memory_get(self):
        return self._app.memory.all()

    def memory_add(self, text, source="user"):
        try:
            return {"ok": True, "fact": self._app.memory.add(text, "ai" if source == "ai" else "user")}
        except ValueError as e:
            return {"ok": False, "error": str(e)}

    def memory_update(self, id, text):
        return self._app.memory.update(id, text)

    def memory_delete(self, id):
        return self._app.memory.delete(id)

    def memory_forget(self, text):
        return self._app.memory.forget(text)

    def memory_clear(self, what="all"):
        self._app.memory.clear(what)
        return True

    def memory_action(self, text):
        self._app.memory.action(text)

    def usage_get(self):
        return self._app.usage.all()

    def usage_hit(self, key):
        return self._app.usage.hit(key)

    def usage_reset(self):
        self._app.usage.reset()
        return True

    def list_examples(self):
        out = []
        if os.path.isdir(EXAMPLES_DIR):
            for name in sorted(os.listdir(EXAMPLES_DIR)):
                mf = os.path.join(EXAMPLES_DIR, name, "manifest.json")
                if os.path.isfile(mf):
                    with open(mf, encoding="utf-8") as f:
                        m = json.load(f)
                    out.append({"id": name, "name": m.get("name", name), "description": m.get("description", ""),
                                "installed": os.path.isdir(os.path.join(USER_PLUGINS_DIR, name))})
        return out

    def install_example(self, name):
        src = os.path.join(EXAMPLES_DIR, os.path.basename(name or ""))
        dst = os.path.join(USER_PLUGINS_DIR, os.path.basename(name or ""))
        if not os.path.isfile(os.path.join(src, "manifest.json")):
            return {"ok": False, "error": f"No example called '{name}'"}
        if os.path.exists(dst):
            return {"ok": False, "error": f"'{name}' is already installed (in {dst})"}
        shutil.copytree(src, dst, ignore=shutil.ignore_patterns("__pycache__"))
        self._app.plugins.reload()
        return {"ok": True, "path": dst}

    # window & system
    def hide(self):
        self._app.hide()

    def open_path(self, path, reveal=False):
        path = os.path.expandvars(os.path.expanduser(path or ""))
        if not os.path.exists(path):
            return {"ok": False, "error": f"Not found: {path}"}
        if reveal:
            subprocess.Popen(["explorer", "/select,", os.path.normpath(path)])
        else:
            os.startfile(path)
        self._app.hide()
        return {"ok": True}

    def open_url(self, url):
        if urllib.parse.urlparse(url or "").scheme in ("http", "https", "mailto"):
            os.startfile(url)
            return {"ok": True}
        return {"ok": False, "error": "Only http(s) and mailto links can be opened"}

    def save_config(self, cfg):
        try:
            w.parse_hotkey(cfg.get("hotkey", ""))
        except ValueError as e:
            return {"ok": False, "error": str(e)}
        self._app.cfg = cfg
        save_config(cfg)
        self._app.ensure_hotkeys()   # main hotkey or a plugin hotkey (e.g. clipboard) may have changed
        return {"ok": True}

    def quit(self):
        self._app.quit()


# ----------------------------------------------------------------------------- App
class App:
    W, H = 680, 540

    def __init__(self):
        self.cfg = load_config()
        self.history = HistoryLog(HISTORY_PATH, lambda: self.cfg.get("history"))
        self.usage = Usage(USAGE_PATH)
        self.memory = Memory(MEMORY_PATH, self.memory_on)
        self.plugins = PluginHost(self, [(BUILTIN_PLUGINS_DIR, True), (USER_PLUGINS_DIR, False)])
        self.window = None
        self.target_hwnd = None
        self.saved_clip = None
        self.requests = {}  # request id -> cancel Event
        self.shot_cancel = threading.Event()
        self.tray = None
        self.hotkey_thread_id = None
        self.hotkey_thread = None
        self._hk_sig = None        # the hotkeys the running loop registered
        self._hk_lock = threading.Lock()
        self.clip_quiet_until = 0  # Bär is using the clipboard itself until then: clipboard history ignores it
        self.busy = threading.Lock()
        self._hwnd = None

    def memory_on(self):
        return bool((self.cfg.get("experimental") or {}).get("memory"))

    def clipboard_quiet(self):
        return time.time() < self.clip_quiet_until

    def quiet_clipboard(self, seconds):
        self.clip_quiet_until = max(self.clip_quiet_until, time.time() + seconds)

    # -- window helpers
    def js(self, code):
        try:
            self.window.evaluate_js(code)
        except Exception as e:
            print("JS error:", e)

    def emit(self, event, data=None):
        self.js(f"window.baer && baer.on({json.dumps(event)}, {json.dumps(data)})")

    def hide(self):
        self.window.hide()

    def hwnd(self):
        if not (self._hwnd and w.user32.IsWindow(self._hwnd)):
            self._hwnd = w.find_own_window(APP_NAME)
        return self._hwnd

    def show_popup(self, near_mouse=False):
        # NOTE: never touch window.on_top / window.move from this worker thread. pywebview
        # sets the WinForms TopMost property cross-thread while holding the GIL, which
        # deadlocks against the UI thread ("... reagiert nicht"). Plain ctypes calls
        # release the GIL, so do positioning/z-order ourselves.
        hwnd = self.hwnd()
        if hwnd:
            pos = (self.cfg.get("launcher") or {}).get("position", "center")
            x, y = w.popup_position(hwnd, center=not near_mouse and pos != "mouse")
            w.user32.SetWindowPos(hwnd, w.HWND_TOPMOST, x, y, 0, 0, w.SWP_NOSIZE | w.SWP_NOACTIVATE)
        self.js("window.baer && baer.introPrep()")  # hide the parts that animate in, before the window appears
        self.window.show()
        w.force_foreground(hwnd)
        self.js("window.baer && baer.focus()")

    # -- hotkeys: the main one (id 1) plus plugin hotkeys ("hotkey_setting" in a manifest, e.g. Clipboard)
    def hotkey_specs(self):
        specs = [(1, self.cfg.get("hotkey", ""), None)]
        for i, (pid, combo) in enumerate(self.plugins.hotkeys(), start=2):
            if combo.replace(" ", "").lower() != specs[0][1].replace(" ", "").lower():
                specs.append((i, combo, pid))
        return specs

    def _later_toast(self, text):
        threading.Timer(2.5, self.emit, ("toast", text)).start()   # after the welcome toast

    def hotkey_loop(self, specs):
        self.hotkey_thread_id = w.kernel32.GetCurrentThreadId()
        active = {}
        for hid, combo, pid in specs:
            name = self.plugins.plugins.get(pid, {}).get("manifest", {}).get("name", pid) if pid else None
            try:
                mods, vk = w.parse_hotkey(combo)
            except ValueError as e:
                print("Bad hotkey:", combo, e)
                if pid:
                    self._later_toast(f"{name} hotkey “{combo}”: {e}")
                continue
            if w.user32.RegisterHotKey(None, hid, mods, vk):
                active[hid] = pid
            elif pid:
                hint = (" Windows keeps Win+V for its own clipboard: use “Take over Win+V” in the Clipboard view (Ctrl K)."
                        if combo.replace(" ", "").lower() in ("win+v", "super+v") else " Change it in Settings → Plugins.")
                self._later_toast(f"{name} hotkey {combo} is taken by another app.{hint}")
            else:
                self.emit("toast", f"Hotkey {combo} is taken by another app (is the old Quill still running?). Change it in settings.")
        msg = w.wt.MSG()
        while w.user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            if msg.message == w.WM_HOTKEY and msg.wParam in active:
                pid = active[msg.wParam]
                target = self.on_hotkey if pid is None else (lambda p=pid: self.on_plugin_hotkey(p))
                threading.Thread(target=target, daemon=True).start()
        for hid in active:
            w.user32.UnregisterHotKey(None, hid)

    def ensure_hotkeys(self, force=False):
        """(Re)start the hotkey thread if the set of hotkeys changed. The old thread is stopped and joined first,
        so it has released its hotkeys before the new one registers them."""
        with self._hk_lock:
            specs = self.hotkey_specs()
            sig = json.dumps(specs)
            if sig == self._hk_sig and not force:
                return
            old = self.hotkey_thread
            if old and old.is_alive() and self.hotkey_thread_id:
                w.user32.PostThreadMessageW(self.hotkey_thread_id, 0x0012, 0, 0)  # WM_QUIT
                old.join(1.5)
            self._hk_sig = sig
            self.hotkey_thread = threading.Thread(target=self.hotkey_loop, args=(specs,), daemon=True, name="hotkeys")
            self.hotkey_thread.start()

    def restart_hotkey(self):
        self.ensure_hotkeys(force=True)

    def on_plugin_hotkey(self, pid):
        if not self.busy.acquire(blocking=False):
            return
        try:
            fg = w.user32.GetForegroundWindow()
            if fg == self.hwnd():          # pressed again while Bär is in front -> close
                self.hide()
                return
            self.target_hwnd = fg
            self.shot_cancel.set()
            self.emit("navigate", {"plugin": pid, "params": {"hotkey": True}})
            self.show_popup()
        finally:
            self.busy.release()

    def set_plugin_setting(self, pid, key, value):
        cfg = self.cfg
        pc = cfg.setdefault("plugins", {}).setdefault(pid, {})
        pc.setdefault("settings", {})[key] = value
        save_config(cfg)
        self.emit("config", cfg)          # keep the UI's copy in step, so its next save doesn't undo this
        self.ensure_hotkeys()

    def on_hotkey(self):
        if not self.busy.acquire(blocking=False):
            return
        try:
            self.target_hwnd = w.user32.GetForegroundWindow()
            self.shot_cancel.set()  # pressing the hotkey ends a pending "screenshot and ask"
            if self.target_hwnd == self.hwnd():  # hotkey pressed while popup is focused -> toggle
                self.hide()
                return
            has_image = w.clipboard_has_image()
            self.saved_clip = w.get_clipboard()
            self.quiet_clipboard(1.5)   # the Ctrl+C below only grabs the selection: not a "copy" for clipboard history
            seq = w.user32.GetClipboardSequenceNumber()
            w.wait_modifiers_released()
            w.send_combo(ord("C"))
            text = ""
            for _ in range(25):  # up to ~500 ms for the app to fill the clipboard
                time.sleep(0.02)
                if w.user32.GetClipboardSequenceNumber() != seq:
                    time.sleep(0.03)
                    text = w.get_clipboard() or ""
                    break
            self.emit("open", {"text": text, "image": has_image and not text})
            self.show_popup(near_mouse=bool(text))  # rewriting: next to the selection; searching: centred
        finally:
            self.busy.release()

    # -- AI requests
    def start_ai(self, rid, payload):
        cancel = threading.Event()
        self.requests[rid] = cancel
        threading.Thread(target=self._ai_thread, args=(rid, payload, cancel), daemon=True).start()

    def cancel_ai(self, rid=None):
        for k, ev in list(self.requests.items()):
            if rid is None or k == rid:
                ev.set()

    def _ai_thread(self, rid, payload, cancel):
        res = self.run_ai(payload, cancel, lambda d: self.emit("ai", {"id": rid, "type": "delta", "d": d}))
        self.requests.pop(rid, None)
        if res["status"] == "ok":
            self.emit("ai", {"id": rid, "type": "done", "text": res["text"], "ref": res["ref"],
                             "usage": res["usage"], "ms": res["ms"], "tool_calls": res["tool_calls"]})
        elif res["status"] == "error":
            self.emit("ai", {"id": rid, "type": "error", "error": res["error"]})

    def ai_sync(self, payload):
        res = self.run_ai(payload, threading.Event(), lambda d: None)
        if res["status"] == "error":
            raise RuntimeError(res["error"])
        return res["text"]

    def run_ai(self, payload, cancel, on_delta):
        """Runs one request, logs it to history, and returns a result dict."""
        provider = dict(self.cfg["provider"])
        if isinstance(payload.get("provider"), dict):  # settings "test connection" sends unsaved values
            provider.update(payload["provider"])
        meta = payload.get("meta") or {}
        if not provider.get("api_key") and not is_local(provider.get("base_url", "")):
            return {"status": "error", "error": "No API key set. Open Settings → AI provider and add one.", "tool_calls": []}
        system = payload.get("system") or "You are a helpful writing assistant."
        if not payload.get("chat"):
            system += OUTPUT_RULE
        tools = payload.get("tools") if isinstance(payload.get("tools"), list) else None
        use_memory = payload.get("memory") and self.memory_on() and not meta.get("nolog")
        if use_memory:
            n = (self.cfg.get("memory") or {}).get("actions", 6)
            has_tool = any((t.get("function") or {}).get("name") == "remember" for t in tools or [])
            system += self.memory.prompt(int(n) if isinstance(n, (int, float)) else 6, with_tools=has_tool)
        messages = [{"role": "system", "content": system}] + list(payload.get("messages") or [])

        buf, t0, first = [], time.perf_counter(), [None]

        def delta(d):
            if first[0] is None:
                first[0] = time.perf_counter()
            buf.append(d)
            on_delta(d)

        status, error, usage, calls = "ok", None, None, []
        try:
            out = stream_chat(provider, messages, delta, cancel, tools=tools)
            usage, calls = out["usage"], out["tool_calls"]
            if cancel.is_set():
                status = "cancelled"
        except Exception as e:
            status, error = "error", str(e)
        raw = "".join(buf)
        text = clean_output(raw) if payload.get("clean") else raw

        prompt_text = "\n".join(message_text(m.get("content")) for m in messages)
        last_user = next((message_text(m.get("content")) for m in reversed(messages) if m.get("role") == "user"), "")
        u = usage or {}
        tin, tout = u.get("prompt_tokens"), u.get("completion_tokens")
        estimated = tin is None or tout is None
        if tin is None:
            tin = estimate_tokens(prompt_text)
        if tout is None:
            tout = estimate_tokens(raw)
        total_ms = round((time.perf_counter() - t0) * 1000)
        entry = {
            "id": uuid.uuid4().hex[:12], "ts": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "plugin": meta.get("plugin", ""), "action": str(meta.get("action", ""))[:80],
            "model": provider.get("model", ""), "provider": urllib.parse.urlparse(provider.get("base_url", "")).netloc,
            "status": status, "error": error,
            "tokens_in": tin, "tokens_out": tout, "tokens_estimated": estimated,
            "ttft_ms": round((first[0] - t0) * 1000) if first[0] else None, "total_ms": total_ms,
            "in_chars": len(last_user), "out_chars": len(text),
            "input": last_user, "output": text,
        }
        if tools:
            entry["tools_offered"] = len(tools)
            entry["tool_calls"] = [c["function"]["name"] for c in calls]
        if not meta.get("nolog"):
            try:
                self.history.add(entry)
            except Exception as e:
                print("History write failed:", e)
            if status == "ok" and meta.get("plugin") != "chat":   # chat logs its own, nicer line
                plug = self.plugins.plugins.get(meta.get("plugin"), {}).get("manifest", {}).get("name") or meta.get("plugin") or "AI"
                self.memory.action(f"{plug}: {entry['action'] or 'AI request'} ({len(last_user)} chars)")
        return {"status": status, "error": error, "text": text, "ref": entry["id"], "ms": total_ms, "tool_calls": calls,
                "usage": {"in": tin, "out": tout, "estimated": estimated}}

    # -- paste back
    def paste_back(self, text):
        self.quiet_clipboard(3)   # temporary clipboard use: keep it out of clipboard history
        self.hide()
        w.set_clipboard(text)
        time.sleep(0.05)
        w.force_foreground(self.target_hwnd)
        time.sleep(0.12)
        w.wait_modifiers_released()
        w.send_combo(ord("V"))
        time.sleep(0.4)  # give the target app time to read the clipboard
        w.set_clipboard(self.saved_clip)
        self.quiet_clipboard(1)

    def paste_current(self):
        """Paste whatever is on the clipboard now into the app the user came from (clipboard history)."""
        self.hide()
        time.sleep(0.05)
        w.force_foreground(self.target_hwnd)
        time.sleep(0.12)
        w.wait_modifiers_released()
        w.send_combo(ord("V"))

    # -- tray & notifications
    def start_tray(self):
        def open_launcher():
            self.emit("open", {"text": ""})
            self.show_popup()

        def open_plugin(pid):
            def go():
                self.emit("navigate", {"plugin": pid})
                self.show_popup()
            return go
        try:
            self.tray = Tray(f"{APP_NAME} · {self.cfg.get('hotkey', '')}", os.path.join(UI_DIR, "baer.ico"),
                             [("Open Bär", open_launcher), ("Tasks && reminders", open_plugin("tasks")),
                              ("Settings", open_plugin("settings")), None, ("Quit Bär", self.quit)],
                             on_click=open_launcher, on_notification=self.on_notification_click)
            if not self.tray.start():
                self.tray = None
        except Exception as e:
            print("Tray failed:", e)
            self.tray = None

    def notify(self, pid, title, text, data=None):
        if self.tray and self.tray.notify(title, text, (pid, data)):
            return True
        self.emit("toast", f"{title}: {text}")  # no tray: at least show it inside Bär
        return False

    def on_notification_click(self, tag):
        if not tag:
            return
        pid, data = tag
        self.emit(f"plugin:{pid}:notification-click", data)
        self.show_popup()

    def quit(self):
        if self.tray:
            self.tray.stop()
        self.cancel_ai()
        if self.hotkey_thread_id:
            w.user32.PostThreadMessageW(self.hotkey_thread_id, 0x0012, 0, 0)
        self.window.destroy()

    # -- start
    def on_started(self):
        self.ensure_hotkeys()
        self.start_tray()
        threading.Thread(target=self.plugins.autoload, daemon=True).start()
        time.sleep(0.3)
        self.emit("welcome", self.cfg["hotkey"])
        self.show_popup()

    def theme(self):
        t = self.cfg.get("theme", "dark")
        return t if t in ("dark", "light") else "dark"

    def build_html(self):
        def read(name):
            with open(os.path.join(UI_DIR, name), encoding="utf-8") as f:
                return f.read()
        accent = str(self.cfg.get("accent") or "#0078d4")
        if not (accent.startswith("#") and len(accent) in (4, 7) and all(c in "0123456789abcdefABCDEF" for c in accent[1:])):
            accent = "#0078d4"
        return (read("index.html")
                .replace("__THEME__", self.theme()).replace("__ACCENT__", accent)
                .replace("/*__CSS__*/", read("theme.css"))
                .replace("//__JS__", read("core.js")))

    def run(self):
        self.window = webview.create_window(
            APP_NAME, html=self.build_html(), js_api=Api(self), width=self.W, height=self.H,
            frameless=True, easy_drag=False, on_top=True, hidden=True,
            background_color="#1f1f1f" if self.theme() == "dark" else "#ffffff", min_size=(520, 400),
        )
        webview.start(self.on_started, gui="edgechromium", private_mode=True)


if __name__ == "__main__":
    if sys.platform != "win32":
        sys.exit("Bär runs on Windows only.")
    # Single instance
    _mutex = w.kernel32.CreateMutexW(None, False, f"{DIR_NAME}_single_instance_mutex")
    if ctypes.get_last_error() == 183:  # ERROR_ALREADY_EXISTS
        w.user32.MessageBoxW(None, f"{APP_NAME} is already running.", APP_NAME, 0x40)
        sys.exit(0)
    App().run()
