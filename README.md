# Bär

*Bär* is German for bear. Bär finds things for you: apps, files, notes and answers. It is a small launcher and AI writing assistant for Windows that you can extend with your own plugins.

It was previously called Quill. On first start, data from `%APPDATA%\Quill` is copied to `%APPDATA%\Baer`. In paths and file names (`Baer.exe`, `Baer.spec`) the name is spelled `Baer`.

**Select text in any app and press `Ctrl+Alt+Space`.** The Writer opens on that text: pick a prompt, review the word-level diff, then click Accept to paste it back. This works exactly as in the first version.

**Press the hotkey with nothing selected** to open the launcher. From there you can search commands, type a calculation, chat with AI, look at your request history, or use any plugin you've added.

## Features

- **Writer** (unchanged from the first version)
  - Prompt presets (press `1`–`9`) or a custom instruction
  - The answer streams in and is shown as a word-level diff. Click a change to reject or restore it
  - "Final text" tab for editing by hand, and Refine for follow-ups
  - Your original clipboard is restored after pasting
- **Calculator**: type into the launcher. Examples:
  - `(1200 - 15%) * 1.19`
  - `20% of 80`
  - `sqrt(2)`
  - `5 km in mi`
  - `72 f in c`
  - `255 in hex`
  - `1 gb in mib`
- **AI Chat**: press `Tab` in the launcher to ask what you typed. Answers use Markdown, and `Ctrl+Enter` pastes the answer into the app you came from.
- **History & usage**: a local log of AI requests (5000 by default). Each entry has the model, tokens in and out, time to first token, total time, and whether you pasted or copied the answer.
  - Logging level is configurable: off, metadata only (the default), or full text.
- **Files & folders**: `/open C:\Us` + `Tab` completes paths like a shell, and Enter opens the file or folder. `Ctrl+K` gives Show in Explorer, Copy path and Pin. Pinned items appear on the launcher home. Typed paths and web addresses are detected automatically.
- **Apps**: type an app's name, or its initials (`vsc` finds Visual Studio Code). Desktop apps, Store apps and Windows Settings pages (Bluetooth, Display, Wi-Fi, …) are included.
- **Notes**: a rich-text editor with headings, lists, checklists, quotes, code, links and images (paste, drop or screenshot). Notes save automatically and can be copied as Markdown.
  - Markdown shortcuts: `# `, `- `, `1. `, `[] `, `> `.
  - `/note buy milk` saves a quick note without leaving the launcher.
  - In the Writer, "Save as note" saves the selected text as a note.
- **Tasks & reminders**: to-do lists. Tasks can have an optional description, a reminder (a Windows notification from the Bär tray icon), a repeat (daily, weekdays, weekly or monthly) and a link to a note.
  - **Typing dates:** you can type in English or German, e.g. `call Dana tomorrow 15:30`, `in 20 min stretch`, `fri 14:00`, `morgen um 9`, `12.12. 10:00`.
  - **From the launcher:** `/todo …` adds a task, `/remind …` adds a reminder, and anything due today appears on the launcher home.
  - **From Notes:** the clock button in Notes adds a reminder linked to the note.
  - **Notifications:** clicking one opens the task with Snooze (10 min / 1 h / tomorrow) and Done.
  - **Missed reminders:** reminders that came due while your PC was off are reported at the next start.
- **Tray icon**: left-click opens Bär. Right-click gives Open, Tasks, Settings and Quit.
- **Screenshot Q&A**: `/shot` lets you snip part of the screen and ask the AI about it. You can also paste, drop or attach an image in AI Chat. If there's an image in the clipboard, the launcher offers to ask about it. This needs a vision model.
- **Ranks what you use**: apps, files, folders, notes and commands you open through Bär rise in search results. Older use fades out over about two weeks, and pinned items rank higher too. Turn it off or reset it in Settings → General.
- **Example plugins** (Settings → Plugins → Install):
  - **API status** checks your endpoints.
  - **Mail check** shows unread mail from classic Outlook desktop (no password needed) or IMAP.
  - **Calendar** shows your classic Outlook calendar:
    - "Next up" on the launcher home, and `/cal` for the week.
    - Join buttons for Teams, Zoom and Meet links.
    - Optional alerts before meetings.
    - It refreshes in the background only while Outlook is running, and never starts Outlook itself.
- **Clipboard history**: everything you copy (text, images, files copied in Explorer) is kept, up to 2000 entries by default, and you can change that.
  - Open it with `Win+Alt+V`, `/clip <search>` or the "Clipboard history" command. `Enter` pastes into the app you came from and `Ctrl+Enter` only copies. You can pin entries, which are always kept and shown first, and filter by kind.
  - It skips copies that password managers mark as private, programs on an ignore list, and Bär's own clipboard use.
  - **Win+V:** Ctrl K → "Take over Win+V" makes Win+V open Bär's clipboard instead of Windows'. It takes effect after Explorer restarts, and you can undo it from the same menu.
- **Experimental: AI memory**: when this is on, AI Chat remembers short, lasting points about you.
  - The AI saves them through a `remember` tool, or you add them yourself with `/remember …`.
  - The AI also sees your last few actions in Bär as one-line summaries, never their content.
  - See and edit everything in "AI memory". It is stored locally in `memory.json`.
- **Experimental: AI tools**: with this turned on in Settings, AI Chat can call tools instead of only replying. For example, "open my downloads folder" or "what's 17% of 2380" opens the folder or calculates the answer. Risky tools, such as starting a program or typing into another app, ask first.
- **Plugins**: every tool is a plugin. You can add your own in JavaScript (UI) and Python (backend) without rebuilding anything. See [docs/PLUGINS.md](docs/PLUGINS.md).
- **Design**: calm and modelled on VS Code (Dark Modern / Light Modern), with a dark, light or system theme and 8 accent colours.
- Works with any OpenAI-compatible API: OpenAI, Anthropic, OpenRouter, Gemini, Groq, Mistral, Ollama, LM Studio, …

## Run

1. Install Python 3.10+ from python.org and tick "Add python.exe to PATH" during setup.
2. Double-click `run.bat`. The first run installs `pywebview`.
3. Open Settings (⚙ or `Ctrl+,`), go to **AI provider**, pick a preset, enter your API key, and click **Test connection**.

Optional:
- `build_exe.bat` builds a standalone `dist\Baer.exe`.
- `add_to_startup.bat` starts Bär automatically when you log in.

## Keys

| Where | Key | Action |
|---|---|---|
| anywhere | `Ctrl+Alt+Space` | open Bär (Writer if text is selected, otherwise the launcher). Press it again to hide |
| launcher | `↑` `↓` `Enter` | choose and run |
| launcher | `Tab` | ask AI (or complete a `/` command or path) |
| launcher | `/` | command mode: `/open <path>`, `/calc`, `/ask`, `/do`, `/write`, `/web`, `/g` (Google with live suggestions), `/pin`, `/settings`, … |
| launcher | `Ctrl+Enter` | secondary action (e.g. show a file in Explorer) |
| launcher | `Ctrl+K` | actions for the selected item (copy, paste, add to favorites, …) |
| anywhere | `Win+Alt+V` | clipboard history (configurable; Esc closes) |
| clipboard | `Enter` / `Ctrl+Enter` / `Ctrl+P` / `Shift+Del` / `Tab` | paste / copy / pin / delete / next filter |
| notes | `Ctrl+N` / `Ctrl+Shift+C` / `Ctrl+F` | new note / copy as Markdown / search notes |
| Writer | `1`–`9` | run that prompt |
| Writer | `Enter` | send the custom instruction |
| Writer | `Ctrl+Enter` | accept and paste |
| chat | `Ctrl+N` / `Ctrl+Enter` | new chat / paste the last answer |
| any | `Ctrl+,` | settings |
| any | `Esc` | back, or hide |

## Where things are stored

Everything is stored in `%APPDATA%\Baer`:
- `config.json`: settings
- `history.jsonl`: the request log
- `memory.json`: AI memory (remembered points and recent actions; actions are only recorded while it is on)
- `plugin-data\clipboard\`: clipboard history (`clipboard.db` + `images\`)
- `plugins\`: your plugins
- `plugin-data\`: their files

On first start, an existing `config.json` next to the app is copied there.

To keep everything next to the exe instead (portable mode), create an empty file called `portable` beside `Baer.exe`.

## Notes

- **Requirements:** Windows 10/11. Bär uses the built-in Edge WebView2, so it doesn't bundle a browser. The only Python dependency is `pywebview`.
- **Resource use:** about the same as Bär 1, since it's one hidden window. Plugin JS loads at start; plugin Python loads only when first used.
- **Hotkey not working:** another app has probably taken it. Choose a different one in Settings.
- **Admin apps:** apps running as administrator won't accept keystrokes from a normal app. Run Bär as admin if you need it to work in those.
