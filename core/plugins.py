"""Plugin discovery and the Python side of plugins.

A plugin is a folder with a manifest.json and optionally:
  view.js   - UI (commands, launcher search results, views), loaded into the window
  style.css - styles for the view
  main.py   - backend functions, callable from JS: await plugin.call("fn", {...args})

Built-in plugins ship in <app>/plugins, your own go in %APPDATA%\\Baer\\plugins.
A user plugin with the same folder name replaces the built-in one.
main.py is only imported the first time one of its functions is called, so unused plugins cost nothing.
"""
import importlib.util
import json
import os
import re
import sys
import threading

from .config import PLUGIN_DATA_DIR, USER_PLUGINS_DIR

ID_RE = re.compile(r"[a-z0-9][a-z0-9_-]{0,40}")


def plugin_settings(cfg, pid, manifest):
    """Manifest defaults overlaid with what the user saved in config.json."""
    saved = ((cfg.get("plugins") or {}).get(pid) or {}).get("settings") or {}
    out = {f["key"]: f.get("default") for f in manifest.get("settings", []) if isinstance(f, dict) and "key" in f}
    out.update(saved)
    return out


class PluginContext:
    """Passed as the first argument to every main.py function (and to setup(ctx))."""

    def __init__(self, app, pid, manifest, folder):
        self._app = app
        self.id = pid
        self.manifest = manifest
        self.dir = folder

    @property
    def data_dir(self):
        """A private folder for this plugin's files (created on first use)."""
        d = os.path.join(PLUGIN_DATA_DIR, self.id)
        os.makedirs(d, exist_ok=True)
        return d

    @property
    def settings(self):
        """This plugin's settings: manifest defaults overlaid with what the user saved."""
        return plugin_settings(self._app.cfg, self.id, self.manifest)

    def set_setting(self, key, value):
        """Change one of this plugin's settings and save config.json (re-registers plugin hotkeys if needed)."""
        self._app.set_plugin_setting(self.id, key, value)

    def refresh_hotkeys(self):
        """Register all hotkeys again (e.g. after Explorer restarted and released one)."""
        self._app.restart_hotkey()

    @property
    def history(self):
        return self._app.history

    def ai(self, prompt=None, system=None, messages=None, action=""):
        """Blocking AI call that returns the answer text (logged in History like any request)."""
        msgs = list(messages or [])
        if prompt is not None:
            msgs.append({"role": "user", "content": prompt})
        return self._app.ai_sync({"system": system, "messages": msgs, "chat": True,
                                  "meta": {"plugin": self.id, "action": action or "python"}})

    def emit(self, event, data=None):
        """Send an event to this plugin's JS: plugin.on(event, fn)."""
        self._app.emit(f"plugin:{self.id}:{event}", data)

    def toast(self, message):
        self._app.emit("toast", str(message))

    def notify(self, title, text, data=None):
        """Windows notification (from the Bär tray icon). Clicking it shows Bär and fires
        plugin.on('notification-click', data) in this plugin's JS."""
        return self._app.notify(self.id, title, text, data)

    def paste_to_target(self):
        """Hide Bär, focus the app the user came from and press Ctrl+V there (paste what is on the clipboard now)."""
        self._app.paste_current()

    @property
    def clipboard_quiet(self):
        """True while Bär itself is using the clipboard (grabbing a selection, pasting a Writer result)."""
        return self._app.clipboard_quiet()

    def remember_action(self, text):
        """Add one short line to the AI memory's recent actions (only recorded when memory is on)."""
        self._app.memory.action(text)


class PluginHost:
    def __init__(self, app, dirs):
        self.app = app
        self.dirs = dirs  # [(folder, is_builtin), ...] later entries override earlier ones
        self.plugins = {}
        self._mods = {}
        self._lock = threading.RLock()
        self.discover()

    def discover(self):
        found = {}
        for base, builtin in self.dirs:
            if not os.path.isdir(base):
                continue
            for name in sorted(os.listdir(base)):
                folder = os.path.join(base, name)
                mf = os.path.join(folder, "manifest.json")
                if not os.path.isfile(mf):
                    continue
                try:
                    with open(mf, encoding="utf-8") as f:
                        m = json.load(f)
                    if not isinstance(m, dict):
                        raise ValueError("must be a JSON object")
                except Exception as e:
                    m = {"name": name, "error": f"manifest.json: {e}"}
                if not ID_RE.fullmatch(name):
                    m["error"] = "Folder name must be lowercase letters, digits, - or _"
                m.update(id=name, builtin=builtin)
                found[name] = {"manifest": m, "dir": folder}
        self.plugins = found

    def enabled(self, pid):
        p = self.plugins.get(pid)
        if not p:
            return False
        saved = (self.app.cfg.get("plugins") or {}).get(pid) or {}
        return bool(saved.get("enabled", p["manifest"].get("enabled_by_default", True)))

    def hotkeys(self):
        """[(pid, combo)] for enabled plugins whose manifest names a setting that holds a global hotkey
        ("hotkey_setting": "hotkey"). Pressing it opens the plugin's main view."""
        out = []
        for pid, p in self.plugins.items():
            m = p["manifest"]
            key = m.get("hotkey_setting")
            if key and not m.get("error") and self.enabled(pid):
                combo = str(plugin_settings(self.app.cfg, pid, m).get(key) or "").strip()
                if combo:
                    out.append((pid, combo))
        return out

    def list_for_ui(self):
        out = []
        for pid, p in self.plugins.items():
            m = p["manifest"]
            item = {"id": pid, "manifest": m, "enabled": self.enabled(pid), "js": None, "css": None, "error": m.get("error")}
            if item["enabled"] and not item["error"]:
                for key, field, default in (("js", "entry", "view.js"), ("css", "style", "style.css")):
                    path = os.path.realpath(os.path.join(p["dir"], m.get(field, default)))
                    if path.startswith(os.path.realpath(p["dir"])) and os.path.isfile(path):
                        try:
                            with open(path, encoding="utf-8") as f:
                                item[key] = f.read()
                        except OSError as e:
                            item["error"] = f"{os.path.basename(path)}: {e}"
            out.append(item)
        return out

    def call(self, pid, fn, args):
        if not isinstance(fn, str) or fn.startswith("_") or fn == "setup":
            raise ValueError(f"'{fn}' can't be called")
        mod, ctx = self._module(pid)
        f = getattr(mod, fn, None)
        if not callable(f):
            raise AttributeError(f"{pid}/main.py has no function '{fn}'")
        return f(ctx, **args) if isinstance(args, dict) else f(ctx, args)

    def _module(self, pid):
        with self._lock:
            if pid in self._mods:
                return self._mods[pid]
            p = self.plugins.get(pid)
            if not p:
                raise KeyError(f"Unknown plugin '{pid}'")
            if not self.enabled(pid):
                raise RuntimeError(f"Plugin '{pid}' is disabled")
            path = os.path.join(p["dir"], p["manifest"].get("python", "main.py"))
            if not os.path.isfile(path):
                raise FileNotFoundError(f"Plugin '{pid}' has no {os.path.basename(path)}")
            if p["dir"] not in sys.path:
                sys.path.append(p["dir"])  # lets main.py import helper modules from its own folder
            spec = importlib.util.spec_from_file_location(f"quill_plugin_{pid.replace('-', '_')}", path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            ctx = PluginContext(self.app, pid, p["manifest"], p["dir"])
            if callable(getattr(mod, "setup", None)):
                mod.setup(ctx)
            self._mods[pid] = (mod, ctx)
            return self._mods[pid]

    def autoload(self):
        """Import main.py (and run setup) for enabled plugins whose manifest says "autoload": true,
        e.g. ones with a background timer. Everything else stays lazy."""
        for pid, p in list(self.plugins.items()):
            if p["manifest"].get("autoload") and self.enabled(pid) and not p["manifest"].get("error"):
                try:
                    self._module(pid)
                except Exception as e:
                    print(f"autoload {pid} failed:", e)

    def reload(self):
        with self._lock:
            for mod, ctx in self._mods.values():
                if callable(getattr(mod, "teardown", None)):
                    try:
                        mod.teardown(ctx)
                    except Exception as e:
                        print("teardown failed:", e)
            self._mods.clear()
            self.discover()
        threading.Thread(target=self.autoload, daemon=True).start()

    def create(self, name):
        """Scaffold a new user plugin. Returns its folder."""
        pid = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "my-tool"
        folder = os.path.join(USER_PLUGINS_DIR, pid)
        if os.path.exists(folder):
            raise FileExistsError(f"A plugin called '{pid}' already exists")
        os.makedirs(folder)
        files = {
            "manifest.json": json.dumps({
                "name": name.strip() or "My tool", "description": "Describe what this tool does.",
                "version": "0.1.0", "icon": "plug", "color": "#3fb6a8",
                "settings": [{"key": "greeting", "label": "Greeting", "type": "text", "default": "Hello"}],
            }, indent=2),
            "view.js": TEMPLATE_JS.replace("__ID__", pid),
            "main.py": TEMPLATE_PY,
        }
        for fname, content in files.items():
            with open(os.path.join(folder, fname), "w", encoding="utf-8") as f:
                f.write(content)
        return folder


TEMPLATE_JS = """// Bär plugin. `plugin` (this plugin) and `baer` (the app) are available here.
// Docs: docs/PLUGINS.md (Settings > About > Plugin guide).

plugin.register({
  // Commands appear in the launcher. `view` opens one of the views below.
  commands: [
    { id: 'open', title: 'My tool', subtitle: 'Example plugin: calls Python and shows the answer', view: 'main' },
  ],

  // Optional: results shown while the user types in the launcher.
  search(query) {
    if (!query.startsWith('hello ')) return [];
    const name = query.slice(6);
    return [{ title: `Say hello to ${name}`, run: () => plugin.open('main', { name }) }];
  },

  views: {
    main: {
      title: 'My tool',
      mount(el, params) {
        el.innerHTML = `
          <div class="pad stack">
            <input class="name" placeholder="Your name" value="${baer.esc(params.name || '')}">
            <div class="card out muted">Press Enter to call main.py</div>
          </div>`;
        const input = el.querySelector('.name'), out = el.querySelector('.out');
        const go = async () => {
          try {
            out.textContent = await plugin.call('hello', { name: input.value || 'world' });
          } catch (e) { out.textContent = e.message; }
        };
        input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
        baer.footer([{ label: 'Run', keys: '↵', primary: true, run: go }]);
        input.focus();
      },
    },
  },
});
"""

TEMPLATE_PY = '''"""Backend for this plugin. Every public function gets `ctx` first, then the
arguments passed from JS as keywords. Return anything JSON-serialisable."""


def hello(ctx, name="world"):
    greeting = ctx.settings.get("greeting") or "Hello"
    return f"{greeting}, {name}! (from Python, data folder: {ctx.data_dir})"
'''
