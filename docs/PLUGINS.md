# Writing Bär plugins

Every tool in Bär is a plugin, including the Writer, Calculator, AI Chat and History. Your own plugins use the same API.

## Quick start

1. Open **Settings → Plugins**, type a name, and click **Create**.
   This creates `%APPDATA%\Baer\plugins\<name>\` with a working example and opens the folder.
2. Edit `view.js` and/or `main.py`.
3. Click **Reload plugins**, or type "reload" in the launcher. You don't need to restart Bär.

## Folder layout

```
%APPDATA%\Baer\plugins\mail-check\
  manifest.json   required: name, icon, settings
  view.js         optional: commands, launcher results, views (runs in the window)
  style.css       optional: styles for your view
  main.py         optional: Python functions that view.js can call
```

- The folder name is the plugin id. It may only contain lowercase letters, digits, `-` and `_`.
- A user plugin with the same id as a built-in plugin replaces the built-in one.
- If a plugin is broken, only that plugin fails. Its error is shown in Settings → Plugins, and every other plugin keeps working.

## manifest.json

```json
{
  "name": "Mail check",
  "description": "Shows unread mails",
  "version": "0.1.0",
  "icon": "note",
  "color": "#3fb6a8",
  "enabled_by_default": true,
  "settings": [
    {"key": "server",   "label": "IMAP server", "type": "text", "default": "imap.example.com"},
    {"key": "password", "label": "Password",    "type": "password"},
    {"key": "limit",    "label": "Max mails",   "type": "number", "default": 20},
    {"key": "unread",   "label": "Only unread", "type": "toggle", "default": true},
    {"key": "folder",   "label": "Folder",      "type": "select", "options": [["INBOX", "Inbox"], ["Sent", "Sent"]], "default": "INBOX"}
  ]
}
```

- **`icon`**: one of the built-in icon names, a single character or emoji, or an `<svg>` string.
  - Built-in names: `pen calc chat clock star power refresh folder copy check plug plus trash send stop info palette enter image note file external bolt search gear sparkle`.
- **`hotkey_setting`** (optional): the `key` of one of your settings that holds a global hotkey, e.g. `"hotkey_setting": "hotkey"` with a setting `{"key": "hotkey", "type": "text", "default": "win+alt+v"}`. Pressing it from anywhere opens your `main` view with `params.hotkey = true` (Esc should then close Bär). The Clipboard plugin works this way.
- **`settings`**: Bär builds the settings form for you. The values are in `plugin.settings` (JS) and `ctx.settings` (Python).
  - Field types: `text`, `password`, `number`, `toggle`, `checkbox`, `select`, `textarea`.
  - Values are stored in `config.json` in plain text. Keep that in mind for passwords.

## view.js

The file runs inside a function that receives `plugin` (your plugin) and can use the global `baer` (the app). The old name `quill` still works as an alias.

```js
plugin.register({
  // 1. Commands appear in the launcher (searchable by title + keywords).
  commands: [
    { id: 'open', title: 'Mail check', subtitle: 'Unread mails', keywords: ['email', 'inbox'], view: 'main' },
    { id: 'refresh', title: 'Refresh mail', hidden: true, run: () => plugin.call('refresh') },
  ],

  // 2. Optional live results while typing in the launcher (sync or async).
  async search(query) {
    if (!query.startsWith('mail ')) return [];
    const hits = await plugin.call('search', { q: query.slice(5) });
    return hits.map(m => ({
      title: m.subject, subtitle: m.from, icon: 'note',
      run: () => plugin.open('main', { id: m.id }),
      actions: [{ title: 'Copy subject', icon: 'copy', run: () => baer.copy(m.subject) }],  // shown with Ctrl K
    }));
  },

  // 3. Views fill the window.
  views: {
    main: {
      title: 'Mail',
      mount(el, params) { /* build your UI inside el */ },
      unmount() {},              // optional: cleanup
      focus() {},                // optional: called when the window is shown again
      onKey(e) { return false }, // optional: return true if you handled the key
      onHide() {},               // optional: called when the window hides
    },
  },
});
```

**Slow searches:** `search()` can take its time. Bär draws whatever the plugins returned within about 150 ms, then adds slower results as they arrive, so a slow provider never holds back apps and files. If a search runs longer than about 300 ms, the bear in the search bar looks around until it finishes. Still, keep it quick: cache what you can, and return `[]` early for queries that aren't yours.

**Ranking:** give each result a stable `key`, such as `mail:<id>`. Bär records every result that's opened, and results with a `key` that are used often and recently get up to +45 on their score. Commands get their key automatically.

A search result can have these fields:

- **Required:** `title`, and either `run()` or `view` (with optional `params`).
- **Optional:** `subtitle`, `icon`, `badge`, `score` (higher means nearer the top; commands score about 20–100), `actionLabel` (the text on the Enter button), `actions` (for Ctrl K), and `big: true` (a highlighted card, as the calculator uses).

### `/` commands

Typing `/` in the launcher switches to command mode. A plugin can add its own commands:

```js
plugin.register({
  slash: [{
    name: 'mail', aliases: ['m'], args: '<search>', description: 'Search my mail', icon: 'note',
    // optional: live results while typing after "/mail ". Items may set `complete` (what Tab inserts).
    async suggest(arg) { return (await plugin.call('search', {q: arg})).map(m => ({title: m.subject, run: () => plugin.open('main', {id: m.id})})); },
    // used when suggest is missing or returns nothing: Enter runs it with the typed text
    run(arg) { plugin.open('main', {q: arg}); },
    label: arg => `Search mail for “${arg}”`,
  }],
  // or simply give a command a slash name:
  commands: [{ id: 'open', title: 'Mail', view: 'main', slash: 'inbox', slashAliases: ['in'] }],
});
```

Built in:

| Command | Does |
|---|---|
| `/open <path>` (or `/o`, `/f`, `/file`, `/folder`, `/cd`) | opens a file or folder. Tab completes the path |
| `/pin <path>` | pins a file or folder to the launcher home |
| `/web <query or address>` | searches the web or opens a web address |
| `/calc <expression>` | calculates |
| `/ask <question>` | asks AI |
| `/do <task>` | lets the AI do it with tools |
| `/write <instruction>` | runs your instruction on the clipboard text |
| `/history` | opens History |
| `/settings` | opens Settings |
| `/theme`, `/reload`, `/data`, `/quit` | app commands |

Paths (`C:\…`, `%APPDATA%`, `~\`, `\\server`) and web addresses typed without `/` are recognised too.

### Tools the AI can call (experimental)

When **Settings → AI provider → Experimental → Let AI Chat use tools** is on, every tool from every enabled plugin is offered to the model with OpenAI-style function calling:

1. The model replies with a tool call.
2. Bär runs the tool and shows a card in the chat.
3. Bär sends the result back to the model.
4. Steps 1–3 repeat, up to 6 model calls per message, until the model replies with text.

To give the AI a new ability, add a tool:

```js
plugin.register({
  tools: [{
    name: 'unread_mail',                       // unique across all plugins
    description: 'Count and list unread mails in the inbox.',   // the model reads this; be specific
    parameters: {type: 'object', properties: {limit: {type: 'number'}}},   // JSON Schema (or a function returning one)
    confirm: false,                            // true, or (args) => bool: ask the user before running
    async run({limit = 10}) { return await plugin.call('unread', {limit}); },  // return JSON-serialisable data
  }],
});
```

Notes:

- Return `{error: '...'}` to tell the model that something failed.
- Mark anything with side effects that the user would want to approve as `confirm`. Built-in examples: starting programs and typing into other apps.
- Built-in tools:
  - Files: `open_path`, `show_in_explorer`, `list_folder`, `known_folders`, `pin_path`
  - Calculator: `calculate`
  - Core: `get_current_datetime`, `run_launcher_command`, `open_url`, `copy_to_clipboard`, `paste_into_app`
  - Memory (only while AI memory is on, and then also offered when general tools are off): `remember`, `forget`
- Small local models are often unreliable at tool calling. If the provider rejects `tools`, Chat shows the error.

### `plugin` (your plugin)

| | |
|---|---|
| `plugin.id`, `plugin.manifest` | id and manifest |
| `plugin.settings` | current settings: defaults plus what the user saved |
| `await plugin.call(fn, args)` | calls `fn(ctx, **args)` in your `main.py` and returns its result. If it raises, the promise rejects |
| `plugin.on(event, fn)` | receives `ctx.emit(event, data)` from Python |
| `plugin.open(view, params)` | opens one of your views |

### `baer` (the app)

| | |
|---|---|
| `baer.footer([{label, keys, primary, disabled, icon, run}], leftHtml)` | sets the bottom action bar. Every action also appears under Ctrl K |
| `baer.status(text)` | small status pill in the title bar |
| `baer.busy(promise)` | shows the small bear in the title bar until `promise` settles, and returns it: `const r = await baer.busy(plugin.call('fetch'))` |
| `baer.ui.loading(text)` | a standard loading block (the bear looking around plus your text). Put it where your content will appear: `box.replaceChildren(baer.ui.loading('Checking mail…'))` |
| `baer.toast(text)` | short notification |
| `baer.open(pluginId, view, params)` / `baer.home()` / `baer.escape()` / `baer.hide()` | navigation |
| `baer.ai.stream({system, messages, chat: true, meta: {plugin, action}, onDelta, tools})` (for images, `content` can be `[{type:'text',…},{type:'image_url',image_url:{url}}]`) | returns `{promise, cancel}`. The promise resolves to `{text, ref, usage, ms}`. Every request is logged in History |
| `await baer.ai.complete({...})` | the same, but returns only the text |
| `baer.paste(text, ref)` | hides Bär and pastes into the app the user came from |
| `baer.copy(text, ref, {hide: false})` | copies to the clipboard (and hides Bär unless `hide: false`) |
| `await baer.clipboard.read()` | the clipboard's text |
| `await baer.clipboard.image()` | the clipboard image as a downscaled PNG/JPEG data URL, or `null` |
| `await baer.screenshot()` | hides Bär, opens the Windows snipping overlay, shows Bär again, and returns a data URL (or `null`) |
| `await baer.image.normalize(fileOrDataUrl, maxSide)` | resizes an image to send to a model (longest side 1600 px by default) |
| `baer.frecency(key)` / `baer.recordUse(key)` | reads or records usage for ranking |
| `baer.has(pluginId)` | whether a plugin is enabled |
| `plugin.notify(title, text, data)` | the same Windows notification, from JS |
| `baer.time.parse(text)` / `baer.time.label(date)` | understands natural-language dates in English and German: `"call Dana tomorrow 15:30"` → `{date, text: "call Dana", label: "Tomorrow 15:30"}` |
| `baer.menu([{title, icon, run}], title)` | shows a small action menu |
| `baer.openPath(path, reveal)` / `baer.openUrl(url)` | opens a file or folder (`reveal` selects it in Explorer), or opens a link in the browser |
| `baer.config()` | full app config (read-only) |
| `baer.memory.enabled()` / `baer.memory.action(text)` | AI memory (experimental). `action` adds one short line to the "recent actions" AI Chat sees; it is ignored while memory is off. Pass `memory: true` to `baer.ai.stream` to include the memory in a request's system prompt |
| `baer.md(text)` | safe Markdown to HTML (`class="md"` for styling) |
| `baer.h(tag, attrs, ...children)`, `baer.esc`, `baer.icon(name)`, `baer.tile(icon, color)`, `baer.kbd('Ctrl K')` | DOM helpers |
| `baer.ui.form(schema, obj)`, `baer.ui.toggle/input/select/seg/check/field(...)` | the same styled controls as Settings |

Pass `ref` (from an AI result) to `paste` or `copy` when you have it. History then records whether the answer was pasted or copied.

### Styling

Use the design tokens so your plugin matches both themes and the user's accent colour:

- **Colours:** `--bg --s1 --s2 --s3 --line --line2 --text --muted --faint --acc --acc-soft --acc-line --ok --bad --warn`
- **Radii:** `--r-sm --r --r-lg`
- **Fonts:** `--font --mono`

Ready-made classes:

- **Layout:** `pad`, `stack`, `row-flex`, `grow`, `card`, `group`, `label`, `hint`, `empty`
- **Buttons:** `btn` (with `primary`, `ok`, `danger`, `ghost` or `sm`)
- **Badges:** `badge` (with `ok`, `bad` or `acc`)
- **Other:** `err`, `muted`, `seg`, `switch` (on a checkbox), `md`

## main.py

```python
"""Every public function receives ctx first, then the JS args as keyword arguments."""
import imaplib


def setup(ctx):            # optional: runs once, the first time the plugin is called
    pass


def unread(ctx, limit=20):
    s = ctx.settings                   # manifest defaults + saved values
    with imaplib.IMAP4_SSL(s["server"]) as m:
        ...
    return [{"subject": "...", "from": "..."}]   # anything JSON-serialisable


def summarize(ctx, text):
    return ctx.ai(prompt=text, system="Summarize in 3 bullets.", action="summarize")
```

`ctx` provides:

| | |
|---|---|
| `ctx.settings` | settings dict |
| `ctx.data_dir` | a private folder for your files: `%APPDATA%\Baer\plugin-data\<id>` |
| `ctx.dir` | your plugin's folder (you can also `import` helper modules that sit next to `main.py`) |
| `ctx.ai(prompt=..., system=..., messages=..., action=...)` | blocking AI call that returns the text. It is logged in History |
| `ctx.emit(event, data)` | sends an event to your JS (`plugin.on(event, fn)`) |
| `ctx.notify(title, text, data)` | shows a Windows notification from the Bär tray icon. Clicking it shows Bär and fires `plugin.on('notification-click', data)` |
| `ctx.toast(msg)` | shows a toast |
| `ctx.set_setting(key, value)` | changes one of your settings and saves `config.json` |
| `ctx.paste_to_target()` | hides Bär and presses Ctrl+V in the app the user came from (pastes what is on the clipboard now) |
| `ctx.clipboard_quiet` | `True` while Bär itself is using the clipboard (grabbing a selection for the Writer, pasting a result back) |
| `ctx.remember_action(text)` | one short line for the AI memory's recent actions (ignored while memory is off) |

Notes:

- **Threads:** each call runs in its own thread, so slow network calls don't freeze the UI. Use a lock if your functions share state.
- **Load cost:** `main.py` is imported only when it's first called, so installed plugins cost nothing until you use them.
- **Background work:** for timers or polling, set `"autoload": true` in the manifest. `main.py` then loads at start and `setup(ctx)` runs, so you can start a daemon thread there. Stop it in `teardown(ctx)`, which runs when plugins reload. The Tasks and Calendar plugins work this way.
- **Third-party packages:** when you run from source (`run.bat`), you can `pip install` and import them.
  - `Baer.exe` bundles only the standard library, including `imaplib`, `smtplib`, `email`, `sqlite3`, `csv`, `ssl` and `urllib`.
  - If you need extra packages in the exe, add them to `hiddenimports` in `Baer.spec` and rebuild.

## Security

Plugins run with your user rights, the same as any script you run. Only install plugins you wrote yourself or have read.
