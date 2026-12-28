mod digest;
mod server;
mod store;
#[cfg_attr(windows, allow(dead_code))]
mod tools;
mod vault;

use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Command;
use tauri::Manager;

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const NO_WINDOW: u32 = 0x0800_0000;

/// The Chrome extension is written next to the data so its folder never moves between updates.
const EXTENSION: &[(&str, &[u8])] = &[
    ("manifest.json", include_bytes!("../../extension/manifest.json")),
    ("background.js", include_bytes!("../../extension/background.js")),
    ("linkedin.js", include_bytes!("../../extension/linkedin.js")),
    ("page.js", include_bytes!("../../extension/page.js")),
    ("popup.html", include_bytes!("../../extension/popup.html")),
    ("popup.js", include_bytes!("../../extension/popup.js")),
    ("icon48.png", include_bytes!("../../extension/icon48.png")),
    ("icon128.png", include_bytes!("../../extension/icon128.png")),
];

fn ext_dir() -> PathBuf {
    store::s().dir.join("chrome-extension")
}

fn mcp_url() -> String {
    format!("http://127.0.0.1:{}/mcp", server::port())
}

#[tauri::command]
fn get_state() -> Value {
    let d = store::data();
    let k = store::disk();
    let docs: Vec<Value> = store::docs().iter().map(|x| json!({ "name": x.name, "size": x.size, "modified": x.modified })).collect();
    json!({
        "jobs": d.jobs,
        "summary": d.summary,
        "summaryAt": d.summary_at,
        "stale": store::summary_stale(&d),
        "preferences": d.preferences,
        "searches": d.searches,
        "scanLimit": d.scan_limit,
        "settings": d.settings,
        "trash": d.trash,
        "version": env!("CARGO_PKG_VERSION"),
        "disk": { "error": k.error, "warning": k.warning, "notice": k.notice, "savedAt": k.saved_at },
        "lastBackup": vault::backups(&store::s().dir).first().map_or(0, |b| b.at),
        "docs": docs,
        "chrome": store::ext_connected(),
        "scan": store::scan_json(),
        "mcpUrl": mcp_url(),
        "dataDir": store::s().dir.display().to_string(),
        "extDir": ext_dir().display().to_string(),
        "os": std::env::consts::OS,
    })
}

#[tauri::command]
fn get_status() -> Value {
    json!({ "chrome": store::ext_connected(), "scan": store::scan_json() })
}

fn with_job(id: &str, change: impl FnOnce(&mut store::Job) -> Result<(), String>) -> Result<(), String> {
    let mut d = store::data();
    let j = d.jobs.iter_mut().find(|j| j.id == id).ok_or("That job is no longer here.")?;
    change(j)?;
    store::save(&d)
}

#[tauri::command]
fn update_job(id: String, patch: Value) -> Result<(), String> {
    with_job(&id, |j| store::patch(j, &patch))
}

/// The same change to several jobs, saved once. Nothing changes if one of them fails.
#[tauri::command]
fn update_jobs(ids: Vec<String>, patch: Value) -> Result<usize, String> {
    let mut d = store::data();
    let add: Vec<String> = patch.get("add_tags").and_then(|v| v.as_array()).map(|l| l.iter().filter_map(|t| t.as_str()).map(str::to_string).collect()).unwrap_or_default();
    let mut changed = Vec::new();
    for (i, j) in d.jobs.iter().enumerate().filter(|(_, j)| ids.contains(&j.id)) {
        let mut j = j.clone();
        let mut p = patch.clone();
        if !add.is_empty() {
            p["tags"] = json!(j.tags.iter().chain(&add).collect::<Vec<_>>());
        }
        store::patch(&mut j, &p)?;
        changed.push((i, j));
    }
    let n = changed.len();
    for (i, j) in changed {
        d.jobs[i] = j;
    }
    store::save(&d)?;
    Ok(n)
}

#[tauri::command]
fn edit_job(id: String, fields: Value) -> Result<(), String> {
    with_job(&id, |j| {
        let mut copy = j.clone();
        store::edit(&mut copy, &fields)?;
        *j = copy;
        Ok(())
    })
}

#[tauri::command]
fn add_job(job: Value) -> Result<Value, String> {
    let mut d = store::data();
    let a = store::add_job(&mut d, &job, "Added by hand")?;
    store::save(&d)?;
    Ok(json!({ "id": a.id, "isNew": a.is_new, "similar": a.similar }))
}

/// Moves jobs to the trash. They stay there until the user empties it.
#[tauri::command]
fn delete_jobs(ids: Vec<String>) -> Result<(), String> {
    let mut d = store::data();
    let (gone, kept): (Vec<_>, Vec<_>) = std::mem::take(&mut d.jobs).into_iter().partition(|j| ids.contains(&j.id));
    d.jobs = kept;
    let at = store::now();
    d.trash.extend(gone.into_iter().map(|job| store::Trashed { at, job }));
    store::save(&d)
}

#[tauri::command]
fn restore_jobs(ids: Vec<String>) -> Result<(), String> {
    let mut d = store::data();
    let (back, kept): (Vec<_>, Vec<_>) = std::mem::take(&mut d.trash).into_iter().partition(|t| ids.contains(&t.job.id));
    d.trash = kept;
    d.jobs.extend(back.into_iter().map(|t| t.job));
    store::save(&d)
}

#[tauri::command]
fn empty_trash() -> Result<(), String> {
    let mut d = store::data();
    let old = std::mem::take(&mut d.trash);
    // Emptying needs a backup first; without one the jobs go back in the trash.
    if let Err(e) = store::save(&d) {
        d.trash = old;
        return Err(e);
    }
    Ok(())
}

#[tauri::command]
fn set_preferences(text: String) -> Result<(), String> {
    let mut d = store::data();
    d.preferences = text;
    store::save(&d)
}

#[tauri::command]
fn set_searches(list: Vec<store::Search>) -> Result<(), String> {
    let mut d = store::data();
    d.searches = list.into_iter().filter(|s| !s.keywords.trim().is_empty()).collect();
    store::save(&d)
}

#[tauri::command]
fn set_scan_limit(limit: u32) -> Result<(), String> {
    let mut d = store::data();
    d.scan_limit = limit.clamp(1, 100);
    store::save(&d)
}

#[tauri::command]
fn set_settings(settings: store::Settings) -> Result<(), String> {
    let mut d = store::data();
    if d.settings.backup_dir != settings.backup_dir {
        store::disk().warning.clear();
    }
    d.settings = settings;
    d.settings.follow_days = d.settings.follow_days.clamp(1, 90);
    store::save(&d)
}

/* ------------------------------------------------------------------ backups, import, export */

#[tauri::command]
fn list_backups() -> Vec<Value> {
    vault::backups(&store::s().dir).iter().map(|b| json!({ "name": b.name, "at": b.at, "size": b.size, "reason": b.reason })).collect()
}

#[tauri::command]
fn backup_now() -> Result<String, String> {
    let second = store::data().settings.backup_dir.clone();
    let made = vault::backup(&store::s().dir, &second, "manual")?;
    store::disk().warning = made.warning.clone();
    if made.warning.is_empty() { Ok(made.name) } else { Err(made.warning) }
}

#[tauri::command]
fn restore_backup(name: String) -> Result<usize, String> {
    store::restore(&name)
}

#[tauri::command]
fn dismiss_notice() {
    store::disk().notice.clear();
}

#[tauri::command]
async fn pick_backup_dir() -> Result<String, String> {
    let Some(dir) = rfd::FileDialog::new().set_title("Second place for backups").pick_folder() else { return Ok(String::new()) };
    let path = dir.display().to_string();
    if dir.starts_with(&store::s().dir) {
        return Err("Pick a folder outside Shortlist's own data folder.".into());
    }
    // Try it before keeping it.
    let made = vault::backup(&store::s().dir, &path, "manual")?;
    if !made.warning.is_empty() {
        return Err(made.warning);
    }
    let mut d = store::data();
    d.settings.backup_dir = path.clone();
    store::save(&d)?;
    Ok(path)
}

/// Saves text the window made (a CSV or JSON export) where the user chooses.
#[tauri::command]
async fn save_text(name: String, text: String) -> Result<String, String> {
    let ext = if name.ends_with(".csv") { "csv" } else { "json" };
    let Some(path) = rfd::FileDialog::new().set_file_name(&name).add_filter(ext.to_uppercase(), &[ext]).save_file() else { return Ok(String::new()) };
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

#[tauri::command]
async fn pick_import() -> Result<Value, String> {
    let Some(path) = rfd::FileDialog::new().set_title("Import jobs").add_filter("CSV or JSON", &["csv", "json"]).pick_file() else { return Ok(Value::Null) };
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let text = String::from_utf8(bytes).map_err(|_| "Save the file as UTF-8 first.")?;
    Ok(json!({ "name": path.file_name().map(|n| n.to_string_lossy().into_owned()), "text": text.trim_start_matches('\u{feff}') }))
}

/// Adds the jobs that aren't here yet. Jobs already saved are left exactly as they are.
#[tauri::command]
fn import_jobs(list: Vec<Value>) -> Result<Value, String> {
    let mut d = store::data();
    let before = d.jobs.len();
    let mut known: std::collections::HashSet<String> = d.jobs.iter().flat_map(|j| [j.id.clone(), store::url_key(&j.url)]).filter(|k| !k.is_empty()).collect();
    let (mut skipped, mut bad) = (0, Vec::new());
    for (i, v) in list.iter().enumerate() {
        let id = v.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let key = store::url_key(v.get("url").and_then(|x| x.as_str()).unwrap_or(""));
        if (!id.is_empty() && known.contains(&id)) || (!key.is_empty() && known.contains(&key)) {
            skipped += 1;
            continue;
        }
        // A full Shortlist job (from an export or another copy) keeps everything it has.
        let full = (!id.is_empty() && v.get("found_at").is_some()).then(|| serde_json::from_value::<store::Job>(v.clone()).ok()).flatten();
        match full {
            Some(j) if !j.title.trim().is_empty() && store::STATUSES.contains(&j.status.as_str()) => d.jobs.push(j),
            _ => match store::add_job(&mut d, v, "Imported") {
                Ok(a) if !a.is_new => skipped += 1,
                Ok(_) => {}
                Err(e) => {
                    bad.push(format!("Row {}: {e}", i + 1));
                    continue;
                }
            },
        }
        known.extend([id, key].into_iter().filter(|k| !k.is_empty()));
    }
    let added = d.jobs.len() - before;
    if added > 0 {
        store::save(&d)?;
    }
    Ok(json!({ "added": added, "skipped": skipped, "bad": bad }))
}

/// Lets the user pick the CV or letter sent with an application.
#[tauri::command]
async fn pick_cv(id: String) -> Result<(), String> {
    let Some(path) = rfd::FileDialog::new().set_title("CV used for this job").add_filter("Documents", CV_TYPES).pick_file() else { return Ok(()) };
    with_job(&id, |j| store::patch(j, &json!({ "cv": path.display().to_string() })))
}

const CV_TYPES: &[&str] = &["pdf", "docx", "doc", "odt", "md", "txt"];

/// Opens a job's CV. Only documents: a job added by someone else's page must not start a program.
#[tauri::command(async)]
fn open_cv(id: String) -> Result<(), String> {
    let cv = store::data().jobs.iter().find(|j| j.id == id).map(|j| j.cv.clone()).unwrap_or_default();
    let path = PathBuf::from(&cv);
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if !path.is_absolute() || cv.starts_with("\\\\") || !CV_TYPES.contains(&ext.as_str()) {
        return Err("That isn't a document Shortlist can open.".into());
    }
    if !path.is_file() {
        return Err(format!("The file is no longer there: {cv}"));
    }
    shell_open(&cv);
    Ok(())
}

#[tauri::command]
async fn add_docs() -> Result<u32, String> {
    let files = rfd::FileDialog::new()
        .set_title("Add documents about you")
        .add_filter("Documents", &["md", "txt", "pdf", "docx", "json", "html", "rtf"])
        .add_filter("All files", &["*"])
        .pick_files()
        .unwrap_or_default();
    let dir = store::docs_dir();
    let mut n = 0;
    for f in files {
        if let Some(name) = f.file_name() {
            if std::fs::copy(&f, dir.join(name)).is_ok() {
                n += 1;
            }
        }
    }
    store::notify();
    Ok(n)
}

#[tauri::command]
fn remove_doc(name: String) -> Result<(), String> {
    if name.contains(['/', '\\']) || name.contains("..") {
        return Err("bad name".into());
    }
    // Set aside, not deleted: it may be the only copy.
    let aside = store::s().dir.join("removed-documents");
    std::fs::create_dir_all(&aside).map_err(|e| e.to_string())?;
    let mut to = aside.join(&name);
    if to.exists() {
        to = aside.join(format!("{}-{name}", store::now()));
    }
    std::fs::rename(store::docs_dir().join(&name), to).map_err(|e| e.to_string())?;
    store::notify();
    Ok(())
}

fn shell_open(target: &str) {
    #[cfg(windows)]
    {
        let _ = Command::new("rundll32").args(["url.dll,FileProtocolHandler", target]).creation_flags(NO_WINDOW).spawn();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" }).arg(target).spawn();
    }
}

/// Shows the extension folder. On macOS it is selected in Finder, ready to drag into Chrome
/// (it lives in ~/Library, which Chrome's folder picker hides).
fn reveal_extension() {
    let dir = ext_dir().display().to_string();
    if cfg!(target_os = "macos") {
        let _ = Command::new("open").args(["-R", &dir]).spawn();
    } else {
        shell_open(&dir);
    }
}

fn open_chrome_extensions() -> Result<(), String> {
    #[cfg(windows)]
    {
        Command::new("cmd").args(["/C", "start", "", "chrome", "chrome://extensions/"]).creation_flags(NO_WINDOW).spawn().map_err(|e| e.to_string())?;
    }
    // `open` fails when Chrome isn't installed.
    if cfg!(target_os = "macos") {
        let status = Command::new("open").args(["-a", "Google Chrome", "chrome://extensions/"]).status().map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Google Chrome wasn't found".into());
        }
    }
    Ok(())
}

// Off the main thread: macOS "open" can take a long time to return while Chrome starts up.
#[tauri::command(async)]
fn open(target: String) -> Result<(), String> {
    match target.as_str() {
        "docs" => shell_open(&store::docs_dir().display().to_string()),
        "data" => shell_open(&store::s().dir.display().to_string()),
        "extension" => reveal_extension(),
        "chrome-extensions" => open_chrome_extensions()?,
        "backups" => shell_open(&store::s().dir.join("backups").display().to_string()),
        t if t.starts_with("https://") || t.starts_with("http://") => shell_open(t),
        _ => return Err("not allowed".into()),
    }
    Ok(())
}

#[tauri::command]
fn start_scan(params: Value) -> Result<Value, String> {
    store::start_scan(&params)
}

#[tauri::command]
fn cancel_scan() {
    store::cancel_scan();
}

const NO_CLAUDE: &str = "The claude command wasn't found. Install Claude Code or run the command shown below yourself.";

#[cfg(windows)]
fn claude_command() -> Option<Command> {
    let mut cmd = Command::new("cmd");
    cmd.args(["/C", "claude"]).creation_flags(NO_WINDOW);
    Some(cmd)
}

#[cfg(not(windows))]
fn claude_command() -> Option<Command> {
    tools::command("claude")
}

/// Registers the MCP server with Claude Code or Codex for this user.
#[tauri::command]
async fn connect_ai(kind: String) -> Result<String, String> {
    let url = mcp_url();
    match kind.as_str() {
        "claude" => {
            let mut cmd = claude_command().ok_or(NO_CLAUDE)?;
            cmd.args(["mcp", "add", "--transport", "http", "--scope", "user", "shortlist", &url]);
            let out = cmd.output().map_err(|e| e.to_string())?;
            let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
            if out.status.success() {
                Ok("Added to Claude Code. Restart Claude Code sessions to pick it up.".into())
            } else if text.contains("already exists") {
                Ok("Claude Code already has Shortlist.".into())
            } else if text.contains("not recognized") {
                Err(NO_CLAUDE.into())
            } else {
                Err(text.trim().to_string())
            }
        }
        "codex" => {
            let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).map_err(|e| e.to_string())?;
            let dir = PathBuf::from(home).join(".codex");
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let path = dir.join("config.toml");
            let current = std::fs::read_to_string(&path).unwrap_or_default();
            if current.contains("[mcp_servers.shortlist]") {
                return Ok("Codex already has Shortlist.".into());
            }
            let block = format!("{}[mcp_servers.shortlist]\nurl = \"{url}\"\n", if current.is_empty() || current.ends_with("\n\n") { "" } else if current.ends_with('\n') { "\n" } else { "\n\n" });
            std::fs::write(&path, current + &block).map_err(|e| e.to_string())?;
            Ok(format!("Added to {}. Restart Codex to pick it up.", path.display()))
        }
        _ => Err("unknown assistant".into()),
    }
}

fn show_window(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_state, get_status, update_job, update_jobs, edit_job, add_job, delete_jobs, restore_jobs, empty_trash,
            set_preferences, set_searches, set_scan_limit, set_settings, list_backups, backup_now, restore_backup,
            dismiss_notice, pick_backup_dir, save_text, pick_import, import_jobs, pick_cv, open_cv, add_docs, remove_doc, open, start_scan, cancel_scan, connect_ai
        ])
        .setup(|app| {
            let dir = match std::env::var_os("SHORTLIST_DATA_DIR") {
                Some(d) => PathBuf::from(d),
                None => app.path().data_dir().unwrap_or_else(|_| std::env::temp_dir()).join("Shortlist"),
            };
            // One copy per data folder: a second start brings up the first one and quits.
            // If the folder can't be locked at all, start anyway.
            match store::claim(&dir) {
                Ok(Some(lock)) => {
                    app.manage(lock);
                }
                Ok(None) => {
                    server::ask_to_show();
                    std::process::exit(0);
                }
                Err(e) => eprintln!("Shortlist: couldn't lock {}: {e}", dir.display()),
            }
            if let Err(e) = store::init(Some(app.handle().clone()), dir.clone()) {
                // Never go on with an empty list: that would overwrite what is there.
                rfd::MessageDialog::new()
                    .set_level(rfd::MessageLevel::Error)
                    .set_title("Shortlist didn't open your data")
                    .set_description(format!("{e}\n\nYour files are untouched in:\n{}", dir.display()))
                    .show();
                std::process::exit(1);
            }
            store::watch();
            let ext = ext_dir();
            let _ = std::fs::create_dir_all(&ext);
            for (name, bytes) in EXTENSION {
                let _ = std::fs::write(ext.join(name), bytes);
            }
            server::start();
            // Created here, not at launch, so a second copy never shows a window.
            if let Some(window) = app.config().app.windows.first().cloned() {
                tauri::WebviewWindowBuilder::from_config(app, &window)?.build()?;
            }
            Ok(())
        })
        .on_window_event(|_window, _event| {
            // macOS: closing the window keeps Shortlist (and its server) running in the Dock.
            // Quit with ⌘Q.
            #[cfg(target_os = "macos")]
            if let tauri::WindowEvent::CloseRequested { api, .. } = _event {
                api.prevent_close();
                // Hiding a full-screen window leaves a black screen, so leave full screen first.
                if _window.is_fullscreen().unwrap_or(false) {
                    let _ = _window.set_fullscreen(false);
                } else {
                    let _ = _window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while running Shortlist")
        .run(|_app, _event| {
            // Clicking the Dock icon brings the window back.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show_window(_app);
            }
        });
}
