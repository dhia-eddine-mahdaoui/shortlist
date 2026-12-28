# Shortlist

**Ask Claude to find new jobs. It checks LinkedIn, job boards and company sites, scores each job against your CV, and tells you which to apply to and what to lead with.**

<p align="center"><a href="https://github.com/dhia-eddine-mahdaoui/shortlist/releases/download/v0.2.0/shortlist.mp4"><img src="docs/img/demo.webp" width="800" alt="Claude is asked to find new jobs. It scans LinkedIn, searches other job sites, scores ten jobs against the CV, puts the best matches first, says what to lead with, and names the three to apply to. Then Shortlist plans the follow-up."></a></p>
<p align="center"><sub><b><a href="https://github.com/dhia-eddine-mahdaoui/shortlist/releases/download/v0.2.0/shortlist.mp4">Watch it with sound</a></b> (40 seconds). The person, the companies and the jobs are made up.</sub></p>

Shortlist is a free app for Windows and macOS that keeps your whole job search in one place, whatever site a job comes from. Your AI assistant (Claude Code, Codex, anything that speaks MCP) does the reading and scoring. You decide, and you apply: Shortlist never sends anything for you.

No API keys, no LinkedIn login inside the app, no AI backend. The assistant you already use does the thinking.

**[Download](#install-on-windows)** for Windows · **[Install](#install-on-macos)** on macOS

## What you get

**What to lead with.** Every scored job says why it fits, what to show or mention, and what is missing.

![A job with a match of 91, three points to lead with and one gap](docs/img/match.webp)

**What to do today.** Interviews, follow-ups that are due, jobs closing soon and the best matches you haven't applied to.

![The Today page](docs/img/today.webp)

| Everything you sent | Where answers come from |
| --- | --- |
| ![The Applications page](docs/img/applications.webp) | ![The Insights page](docs/img/insights.webp) |

## Install on macOS

One command in Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/dhia-eddine-mahdaoui/shortlist/main/install.sh | bash
```

It downloads the app (Apple silicon and Intel, macOS 11 or later), puts it in Applications, starts it, connects Claude Code and Codex if they're installed, and opens Chrome and Finder for the last step:

1. In Chrome, open `chrome://extensions` and turn on **Developer mode**.
2. Drag the `chrome-extension` folder from the Finder window onto that page.
3. Stay signed in to LinkedIn.

**Without Terminal:** download `Shortlist-macos.dmg` from the [latest release](https://github.com/dhia-eddine-mahdaoui/shortlist/releases/latest) and drag Shortlist to Applications. The app isn't notarized by Apple, so the first launch is blocked: open **System Settings → Privacy & Security** and click **Open Anyway** (on macOS 14 or earlier, right-click the app → **Open**). Then follow the app's **Settings** page.

**With Homebrew:** `brew install --cask dhia-eddine-mahdaoui/tap/shortlist`, then follow the app's **Settings** page.

**From source:** in a clone of this repository, `bash install.sh --build`. It installs Rust if needed (and Node.js through Homebrew), asks for Apple's command line tools if they're missing, then builds and installs the same way.

Closing the window leaves Shortlist running in the Dock, so your assistant can still reach it. Quit with ⌘Q.

## Install on Windows

Download `Shortlist_x.y.z_x64-setup.exe` from the [latest release](https://github.com/dhia-eddine-mahdaoui/shortlist/releases/latest) and run it (it isn't code-signed yet: on the SmartScreen warning click **More info** → **Run anyway**). Then connect your assistant from the app's **Settings** page.

With [Scoop](https://scoop.sh):

```powershell
scoop bucket add dhia https://github.com/dhia-eddine-mahdaoui/scoop-bucket
scoop install dhia/shortlist
```

Or build from source:

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

This builds the app, installs it for your user, starts it, and registers the MCP server with Claude Code and Codex if they're installed. Then, in Chrome:

1. Open `chrome://extensions`, turn on **Developer mode**.
2. **Load unpacked** → `%APPDATA%\Shortlist\chrome-extension` (the app writes it there on start).
3. Stay signed in to LinkedIn.

The **Settings** page in the app has the same steps, plus buttons that register the MCP server for you.

## Use it

1. **Save jobs.** On any job page, click the Shortlist button in Chrome: it reads the title, company, place, salary, closing date and description, and tells you if you already have that job. You can also add one by hand, import a CSV, scan LinkedIn, or let your assistant add what it finds.
2. **Let your assistant look.** Fill in **Profile** (CVs, notes, what you're looking for), then ask: *“Use Shortlist to find new jobs for me.”* It scans LinkedIn through your Chrome, searches the rest of the web with its own search, saves what it finds and scores it.
3. **Apply.** Click *I applied* in Chrome or in the app. Shortlist notes the date, plans a follow-up, and warns you when you've already applied at that company.
4. **Follow up.** **Today** shows who to write to. *Write* prepares a short message in English or French and opens it in Gmail; you send it.
5. **Learn.** **Insights** shows how many answers you get by country, site and way of applying.

Keyboard: `Ctrl+1`–`6` change page, `/` searches, `↑` `↓` move through jobs.

## Your data

Everything is one file on your computer: `%APPDATA%\Shortlist\data.json` on Windows, `~/Library/Application Support/Shortlist/data.json` on macOS.

- **Copies:** one every hour you use the app, and one before every update, before restoring, and before anything is removed for good. Shortlist keeps recent, daily and monthly ones. **Settings** can restore any of them, and can also copy them to a second folder.
- **Safe saving:** a new file is written and read back before it replaces the old one. If the data can't be read, Shortlist recovers the newest good copy and keeps the damaged file, or stops. It never starts over with an empty list.
- **Trash:** deleted jobs stay there until you empty it.
- **Fields Shortlist doesn't know** are kept as they are.

## How it stays light on tokens

- The assistant reads your documents once and saves a short summary (`save_profile`); later sessions use the summary. The app flags it as stale when documents change.
- `next_jobs` sends a trimmed brief of each job: requirements and responsibilities kept, benefits, company blurb and legal text dropped, capped at ~1,400 characters.
- Tool replies are plain text, not JSON.

## MCP tools

Server: `http://127.0.0.1:12731/mcp` (runs while the app is open; `curl http://127.0.0.1:12731/health`).

| Tool | What it does |
| --- | --- |
| `get_profile` | Summary, preferences, document paths, saved searches, counts |
| `save_profile` | Store the condensed profile and suggested searches |
| `scan` / `scan_status` | Collect jobs: `recommended` (your LinkedIn job preferences) or `search` (keywords, location, remote) |
| `next_jobs` | Unscored jobs, trimmed |
| `save_scores` | Score 0–100, one-line fit, strong points (`build` / `domain` / `experience` / `skill`) with an action each, gaps |
| `add_jobs` | Save jobs from any site; warns about earlier applications at the same company |
| `find_job` | Is this link saved? Did I apply at this company? |
| `list_jobs` / `get_job` | Browse what's saved, by status, score, tag or words |
| `follow_ups` | Who to write to, overdue first, with contacts |
| `update_job` | Status, dates, contact, tags, CV sent, history, notes |

## How the LinkedIn scan works

The app queues a scan; the extension picks it up, opens LinkedIn in a background tab, collects job ids from the list (your recommended jobs, or a search), then reads each job's public page for the full description. About one job per second, at most 100 per scan, and it stops if LinkedIn asks it to slow down. It never clicks Apply, Connect, or anything else. Jobs already saved in full are skipped.

On other sites the extension reads only the page you're on, and only when you open its popup.

Only one copy of the app can use the data: starting Shortlist again brings the open window forward. To run a development copy next to the installed one, give it its own data and port with `SHORTLIST_DATA_DIR` and `SHORTLIST_PORT`.

## Develop

```powershell
npm install
npx tauri dev
```

`npm test` runs the Rust tests. The UI is plain HTML/CSS/JS in `ui/` (no build step); served on its own (`python -m http.server -d ui`) it uses sample data. The Rust side is in `src-tauri/src/`: `server.rs` (MCP + extension bridge), `store.rs` (jobs and saving), `vault.rs` (reading, writing and backing up the file), `digest.rs` (salary parsing, job briefs), `tools.rs` (finding `claude` on macOS).

**Take the pictures again:** `python docs/demo/shots.py` fills the real interface with the invented jobs in `docs/demo/sample.py`. The video was cut with [Eisencut](https://github.com/dhia-eddine-mahdaoui/eisencut); its narrator is a computer voice.

**Release the Windows app:** build it with `npm run desktop`, not `npx tauri build`, which would leave your user name and folder paths inside the app.

**Release the Mac app:** push a `v*` tag. The *macOS* workflow builds `Shortlist-macos.dmg`, installs it on a Mac runner to check it starts, and attaches it to that release. It also runs on pull requests and can be started by hand from the Actions tab.
