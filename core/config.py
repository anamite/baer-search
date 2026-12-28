"""Paths and settings.

Data lives in %APPDATA%\\Baer (config.json, history.jsonl, usage.json, memory.json, plugins\\, plugin-data\\).
Put an empty file called `portable` next to Baer.exe to keep everything in .\\data instead.
On first start the data of the previous name (%APPDATA%\\Quill) or a config.json next to the app
is copied over, so nothing is lost.
"""
import copy
import json
import os
import shutil
import sys

APP_NAME = "Bär"          # shown to the user (window title, messages)
DIR_NAME = "Baer"         # used for folders and files (ASCII is safer in paths and shortcuts)
FROZEN = getattr(sys, "frozen", False)
BASE_DIR = (os.path.dirname(os.path.abspath(sys.executable)) if FROZEN
            else os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
RES_DIR = getattr(sys, "_MEIPASS", BASE_DIR)

if os.path.exists(os.path.join(BASE_DIR, "portable")) or os.path.exists(os.path.join(BASE_DIR, "portable.txt")):
    DATA_DIR = os.path.join(BASE_DIR, "data")
else:
    DATA_DIR = os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), DIR_NAME)
OLD_DATA_DIR = os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), "Quill")

CONFIG_PATH = os.path.join(DATA_DIR, "config.json")
HISTORY_PATH = os.path.join(DATA_DIR, "history.jsonl")
USAGE_PATH = os.path.join(DATA_DIR, "usage.json")
MEMORY_PATH = os.path.join(DATA_DIR, "memory.json")
USER_PLUGINS_DIR = os.path.join(DATA_DIR, "plugins")
PLUGIN_DATA_DIR = os.path.join(DATA_DIR, "plugin-data")
BUILTIN_PLUGINS_DIR = os.path.join(RES_DIR, "plugins")
UI_DIR = os.path.join(RES_DIR, "ui")
DOCS_DIR = os.path.join(RES_DIR, "docs")
EXAMPLES_DIR = os.path.join(RES_DIR, "examples")
LEGACY_CONFIG = os.path.join(BASE_DIR, "config.json")

DEFAULT_CONFIG = {
    "hotkey": "ctrl+alt+space",
    "theme": "dark",            # dark | light | system
    "accent": "#0078d4",
    "provider": {
        "base_url": "https://api.openai.com/v1",
        "api_key": "",
        "model": "gpt-4o-mini",
        "temperature": 0.3,
        "stream_usage": True,   # ask for token counts; falls back automatically if unsupported
    },
    "history": {
        "level": "metadata",    # off | metadata | full
        "max_entries": 5000,
    },
    "experimental": {
        "tools": False,         # let AI Chat call plugin tools (open files, calculate, ...)
        "memory": False,        # AI Chat remembers short facts + sees your last few actions
    },
    "memory": {
        "actions": 6,           # how many recent actions AI Chat sees (0 = none)
    },
    "favorites": ["writer:open", "chat:new", "calculator:open", "history:open"],
    "plugins": {},              # {"<id>": {"enabled": bool, "settings": {...}}}
    "prompts": [
        {"name": "Fix grammar", "icon": "✓", "prompt": "You are a meticulous proofreader. Fix spelling, grammar and punctuation errors. Change as little as possible; do not rephrase sentences that are already correct."},
        {"name": "Improve", "icon": "✦", "prompt": "Improve clarity and flow of the text while keeping the author's voice and meaning. Fix any errors."},
        {"name": "Professional", "icon": "◆", "prompt": "Rewrite the text in a clear, polite, professional tone suitable for work communication."},
        {"name": "Friendly", "icon": "☺", "prompt": "Rewrite the text in a warm, friendly, casual tone."},
        {"name": "Concise", "icon": "≡", "prompt": "Make the text shorter and more direct without losing important information."},
        {"name": "Format", "icon": "¶", "prompt": "Clean up the formatting: consistent paragraphs, bullet lists where the content is a list, consistent capitalization and punctuation. Do not change wording unless needed."},
        {"name": "Translate EN", "icon": "⇄", "prompt": "Translate the text into natural English."},
    ],
}


def ensure_dirs():
    # one-time move from the old name: copy (not move) so the old app keeps working if it is still around
    if not os.path.exists(DATA_DIR) and os.path.isdir(OLD_DATA_DIR) and os.path.normcase(OLD_DATA_DIR) != os.path.normcase(DATA_DIR):
        try:
            shutil.copytree(OLD_DATA_DIR, DATA_DIR, ignore=shutil.ignore_patterns("__pycache__", "*.tmp"))
        except OSError as e:
            print("Data migration failed:", e)
    for d in (DATA_DIR, USER_PLUGINS_DIR, PLUGIN_DATA_DIR):
        os.makedirs(d, exist_ok=True)
    if not os.path.exists(CONFIG_PATH) and os.path.exists(LEGACY_CONFIG):
        try:
            shutil.copy2(LEGACY_CONFIG, CONFIG_PATH)
        except OSError as e:
            print("Config migration failed:", e)


def _merge(base, user):
    for k, v in user.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            _merge(base[k], v)
        else:
            base[k] = v
    return base


def load_config():
    ensure_dirs()
    cfg = copy.deepcopy(DEFAULT_CONFIG)
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, encoding="utf-8") as f:
                user = json.load(f)
            if isinstance(user, dict):
                _merge(cfg, user)
        except Exception as e:
            print("Config error:", e)
    else:
        save_config(cfg)
    return cfg


def save_config(cfg):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = CONFIG_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2, ensure_ascii=False)
    os.replace(tmp, CONFIG_PATH)
