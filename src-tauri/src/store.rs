//! Everything Shortlist keeps: jobs, the profile, saved searches, and the live scan
//! that the Chrome extension is working on. Saved as one JSON file in the user's app data
//! folder (%APPDATA%\Shortlist on Windows, ~/Library/Application Support/Shortlist on macOS).

use crate::{digest, vault};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::VecDeque;
use std::fs::{File, TryLockError};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub const STATUSES: &[&str] = &["new", "saved", "applying", "applied", "interview", "offer", "rejected", "archived"];

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct Strength {
    pub kind: String,
    pub text: String,
    pub action: String,
}

/// One line of a job's history.
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct Event {
    pub at: u64,
    pub kind: String, // status | followup | email | call | interview | note
    pub text: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct Job {
    pub id: String,
    pub url: String,
    pub title: String,
    pub company: String,
    pub company_url: String,
    pub logo: String,
    pub location: String,
    pub workplace: String,
    pub salary: String,
    pub salary_min: Option<f64>,
    pub salary_max: Option<f64>,
    pub currency: String,
    pub posted: String,
    pub applicants: String,
    pub seniority: String,
    pub employment: String,
    pub description: String,
    pub source: String,
    pub found_at: u64,
    pub details: bool,
    // Filled by the AI.
    pub score: Option<u32>,
    pub fit: String,
    pub strengths: Vec<Strength>,
    pub gaps: Vec<String>,
    pub scored_at: u64,
    // Managed by the user.
    pub status: String,
    pub starred: bool,
    pub notes: String,
    pub updated_at: u64,
    // Tracking an application. Dates are "2027-01-07"; an interview can have a time.
    pub applied_at: u64,
    pub follow_up: String,
    pub interview_at: String,
    pub deadline: String,
    pub channel: String, // email | form | linkedin | referral | ""
    pub contact_name: String,
    pub contact_email: String,
    pub contact_link: String,
    pub cv: String,
    pub tags: Vec<String>,
    pub events: Vec<Event>,
    /// Anything this version doesn't know is kept and written back.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct Search {
    pub name: String,
    pub keywords: String,
    pub location: String,
    pub remote: bool,
    pub days: u32,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct Trashed {
    pub at: u64,
    pub job: Job,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Settings {
    pub name: String,
    pub email: String,
    pub follow_days: u32,
    pub theme: String, // "" = like the system | light | dark
    pub backup_dir: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { name: String::new(), email: String::new(), follow_days: 14, theme: String::new(), backup_dir: String::new(), extra: Map::new() }
    }
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct Data {
    pub jobs: Vec<Job>,
    pub summary: String,
    pub summary_at: u64,
    pub preferences: String,
    pub searches: Vec<Search>,
    pub scan_limit: u32,
    pub settings: Settings,
    pub trash: Vec<Trashed>,
    /// The version that last saved this file. A different one makes a backup first.
    pub app_version: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone)]
pub struct Scan {
    pub id: u64,
    pub label: String,
    pub state: String, // queued | running | done | error | cancelled
    pub message: String,
    pub found: u32,
    pub added: u32,
    pub done: u32,
    pub total: u32,
    pub cancel: bool,
    pub last_event: u64,
}

impl Scan {
    pub fn active(&self) -> bool {
        (self.state == "queued" || self.state == "running") && now().saturating_sub(self.last_event) < 180
    }
    pub fn to_json(&self) -> Value {
        json!({ "id": self.id, "label": self.label, "state": self.state, "message": self.message,
                "found": self.found, "added": self.added, "done": self.done, "total": self.total })
    }
}

#[derive(Default)]
pub struct Bridge {
    pub tasks: VecDeque<Value>,
    pub scan: Option<Scan>,
    pub last_seen: u64,
    pub seq: u64,
}

/// What happened to the data file, for the window to show.
#[derive(Default)]
pub struct Disk {
    pub error: String,
    pub warning: String,
    pub notice: String,
    pub saved_at: u64,
    mark: Option<(SystemTime, u64)>,
    /// Jobs on disk, counting the trash. Fewer than this means something is being removed for good.
    held: usize,
}

pub struct Shared {
    pub data: Mutex<Data>,
    pub disk: Mutex<Disk>,
    pub bridge: Mutex<Bridge>,
    pub cv: Condvar,
    pub dir: PathBuf,
    /// None only in tests.
    pub app: Option<AppHandle>,
}

static S: OnceLock<Shared> = OnceLock::new();

/// Takes the data folder for this copy of the app. Two copies would each overwrite the
/// other's changes, so None means another one already has it. The lock lasts as long as the
/// returned file stays open, and the system drops it if the app crashes.
pub fn claim(dir: &Path) -> std::io::Result<Option<File>> {
    std::fs::create_dir_all(dir)?;
    let file = File::options().create(true).truncate(false).write(true).open(dir.join("instance.lock"))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(e)) => Err(e),
    }
}

/// Opens the data. On an error nothing has been changed and the app must not go on.
pub fn init(app: Option<AppHandle>, dir: PathBuf) -> Result<(), String> {
    std::fs::create_dir_all(dir.join("profile")).map_err(|e| format!("{} can't be used: {e}", dir.display()))?;
    let vault::Loaded { mut data, notice } = vault::load(&dir)?;
    let version = env!("CARGO_PKG_VERSION");
    let warning;
    if data.app_version != version && dir.join("data.json").exists() {
        // The one backup that must work: without it a new version doesn't touch the data.
        vault::backup(&dir, "", &format!("before-{version}"))
            .map_err(|e| format!("Shortlist {version} makes a backup before it opens your data, and that failed: {e}. Nothing was changed. Free some disk space and try again."))?;
        warning = String::new();
    } else {
        warning = vault::backup(&dir, &data.settings.backup_dir, "auto").map_or_else(|e| e, |m| m.warning);
    }
    data.app_version = version.to_string();
    if data.scan_limit == 0 {
        data.scan_limit = 30;
    }
    let disk = Disk { notice, warning, mark: vault::mark(&dir), held: data.jobs.len() + data.trash.len(), ..Default::default() };
    let _ = S.set(Shared { data: Mutex::new(data), disk: Mutex::new(disk), bridge: Mutex::new(Bridge::default()), cv: Condvar::new(), dir, app });
    Ok(())
}

/// Picks up changes that another program (a script, a sync tool) made to data.json.
pub fn watch() {
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(3));
        let mut d = data();
        let mut k = disk();
        let mark = vault::mark(&s().dir);
        if mark.is_none() || mark == k.mark || !k.error.is_empty() {
            continue;
        }
        let Ok(bytes) = std::fs::read(s().dir.join("data.json")) else { continue };
        // Still being written, or not ours: leave it alone. Saving keeps a copy of it first.
        let Ok((fresh, _)) = vault::parse(&bytes) else { continue };
        *d = fresh;
        k.held = d.jobs.len() + d.trash.len();
        k.mark = mark;
        drop((d, k));
        notify();
    });
}

pub fn s() -> &'static Shared {
    S.get().expect("store not initialised")
}

pub fn data() -> MutexGuard<'static, Data> {
    s().data.lock().unwrap_or_else(|e| e.into_inner())
}

/// Lock this after `data()`, never before.
pub fn disk() -> MutexGuard<'static, Disk> {
    s().disk.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn bridge() -> MutexGuard<'static, Bridge> {
    s().bridge.lock().unwrap_or_else(|e| e.into_inner())
}

/// Tells the window to refresh.
pub fn notify() {
    if let Some(app) = &s().app {
        let _ = app.emit("changed", ());
    }
}

/// Writes the data file and refreshes the window. The change stays in memory when it can't be
/// written, so the next save tries again; the window shows the error until one works.
pub fn save(d: &Data) -> Result<(), String> {
    let result = store_file(d);
    disk().error = result.as_ref().err().cloned().unwrap_or_default();
    notify();
    result.map_err(|e| format!("Not saved to disk: {e}"))
}

fn store_file(d: &Data) -> Result<(), String> {
    let dir = &s().dir;
    let bytes = serde_json::to_vec(d).map_err(|e| e.to_string())?;
    let mut k = disk();
    let second = &d.settings.backup_dir;
    // Someone else wrote the file since we last did: keep their version.
    if k.mark.is_some() && vault::mark(dir) != k.mark {
        k.warning = vault::backup(dir, second, "before-overwrite")?.warning;
    }
    let held = d.jobs.len() + d.trash.len();
    if held < k.held {
        k.warning = vault::backup(dir, second, "before-removal")?.warning;
    } else {
        match vault::backup(dir, second, "auto") {
            Ok(m) if m.name.is_empty() => {} // not due yet
            Ok(m) => k.warning = m.warning,
            Err(e) => k.warning = e,
        }
    }
    vault::write(dir, &bytes)?;
    k.mark = vault::mark(dir);
    k.held = held;
    k.saved_at = now();
    Ok(())
}

/// Goes back to a backup. The current data is backed up first.
pub fn restore(name: &str) -> Result<usize, String> {
    let b = vault::backups(&s().dir).into_iter().find(|b| b.name == name).ok_or("That backup is no longer there.")?;
    let bytes = std::fs::read(&b.path).map_err(|e| e.to_string())?;
    let (mut fresh, _) = vault::parse(&bytes).map_err(|e| format!("That backup can't be read: {e}"))?;
    let mut d = data();
    vault::backup(&s().dir, &d.settings.backup_dir, "before-restore")?;
    fresh.app_version = env!("CARGO_PKG_VERSION").into();
    // Backups from before these settings existed shouldn't switch them off.
    if fresh.settings.backup_dir.is_empty() {
        fresh.settings = d.settings.clone();
    }
    *d = fresh;
    save(&d)?;
    Ok(d.jobs.len())
}

pub fn docs_dir() -> PathBuf {
    s().dir.join("profile")
}

pub struct Doc {
    pub name: String,
    pub path: PathBuf,
    pub size: u64,
    pub modified: u64,
}

pub fn docs() -> Vec<Doc> {
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(docs_dir()) {
        for e in rd.flatten() {
            let Ok(meta) = e.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            let modified = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
            out.push(Doc { name: e.file_name().to_string_lossy().into_owned(), path: e.path(), size: meta.len(), modified });
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

/// True when the documents changed after the AI last summarised them.
pub fn summary_stale(d: &Data) -> bool {
    let docs = docs();
    if docs.is_empty() {
        return false;
    }
    d.summary.trim().is_empty() || docs.iter().any(|x| x.modified > d.summary_at)
}

pub fn ext_connected() -> bool {
    now().saturating_sub(bridge().last_seen) < 45
}

fn text(v: &Value, k: &str) -> String {
    match v.get(k) {
        Some(Value::String(s)) => s.split_whitespace().collect::<Vec<_>>().join(" "),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

/* ------------------------------------------------------------------ adding and changing jobs */

fn linkedin_id(url: &str) -> Option<String> {
    let l = url.to_ascii_lowercase();
    if !l.contains("linkedin.com/") {
        return None;
    }
    let tail = l.split("currentjobid=").nth(1).or_else(|| l.split("/jobs/view/").nth(1))?;
    let part = tail.split(['?', '&', '/', '#']).next()?;
    let id = part.rsplit('-').next()?;
    (id.len() >= 6 && id.bytes().all(|b| b.is_ascii_digit())).then(|| id.to_string())
}

/// The part of a link that identifies the job, so the same advert isn't saved twice.
pub fn url_key(url: &str) -> String {
    let url = url.trim();
    if let Some(id) = linkedin_id(url) {
        return format!("linkedin:{id}");
    }
    let rest = url.split_once("://").map_or(url, |x| x.1).split('#').next().unwrap_or("");
    let (path, query) = rest.split_once('?').unwrap_or((rest, ""));
    let (host, path) = path.split_once('/').unwrap_or((path, ""));
    let host = host.to_ascii_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host);
    // Only the parameters that name a job; the rest is tracking.
    let ids: Vec<&str> = query.split('&').filter(|q| matches!(q.split('=').next().unwrap_or("").to_ascii_lowercase().as_str(), "jk" | "vjk" | "gh_jid" | "id" | "jobid" | "job_id" | "job" | "offerid" | "reqid")).collect();
    if host.ends_with("indeed.com") {
        if let Some(jk) = ids.iter().find_map(|q| q.strip_prefix("jk=").or_else(|| q.strip_prefix("vjk="))) {
            return format!("indeed:{jk}");
        }
    }
    let mut path = path.trim_matches('/');
    for end in ["/application", "/apply"] {
        path = path.strip_suffix(end).unwrap_or(path);
    }
    let key = format!("{host}/{path}");
    let key = if ids.is_empty() { key } else { format!("{key}?{}", ids.join("&")) };
    key.trim_end_matches('/').to_string()
}

fn plain(s: &str) -> String {
    s.to_lowercase().chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

fn hash(s: &str) -> u64 {
    s.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3))
}

/// Copies what a page says about a job. Empty values never erase anything.
fn fill(j: &mut Job, v: &Value) {
    macro_rules! take {
        ($($field:ident),*) => {$({
            let t = text(v, stringify!($field));
            if !t.is_empty() {
                j.$field = t;
            }
        })*};
    }
    let old_salary = j.salary.clone();
    take!(title, company, company_url, logo, location, workplace, salary, posted, applicants, seniority, employment);
    if let Some(desc) = v.get("description").and_then(|x| x.as_str()) {
        if desc.trim().len() > 40 {
            j.description = desc.trim().to_string();
        }
    }
    if v.get("details").and_then(|x| x.as_bool()) == Some(true) && !j.description.is_empty() {
        j.details = true;
    }
    // "London (Hybrid)" -> location "London", workplace "Hybrid".
    for w in ["On-site", "Remote", "Hybrid"] {
        let tag = format!("({w})");
        if j.location.contains(&tag) {
            j.location = j.location.replace(&tag, "").trim().to_string();
            if j.workplace.is_empty() {
                j.workplace = w.to_string();
            }
        }
    }
    if j.workplace.is_empty() {
        j.workplace = digest::guess_workplace(&j.location, &j.title, &j.description);
    }
    if j.salary.is_empty() {
        if let Some(s) = digest::salary_in_text(&j.description) {
            j.salary = s;
        }
    }
    if j.salary != old_salary {
        set_pay(j);
    }
    j.updated_at = now();
}

fn set_pay(j: &mut Job) {
    match digest::parse_salary(&j.salary) {
        Some((lo, hi, cur)) => {
            j.salary_min = Some(lo);
            j.salary_max = Some(hi);
            j.currency = cur;
        }
        None => {
            j.salary_min = None;
            j.salary_max = None;
        }
    }
}

/// Adds or refreshes jobs sent by the extension. Keeps the user's status, notes and the AI's score.
pub fn merge_jobs(list: &[Value], source: &str) -> (u32, u32) {
    let mut d = data();
    let (mut added, mut updated) = (0, 0);
    for v in list {
        let id = text(v, "id");
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let key = format!("linkedin:{id}");
        let idx = match d.jobs.iter().position(|j| j.id == id).or_else(|| d.jobs.iter().position(|j| url_key(&j.url) == key)) {
            Some(i) => {
                updated += 1;
                i
            }
            None => {
                added += 1;
                d.jobs.push(Job { url: format!("https://www.linkedin.com/jobs/view/{id}/"), id, status: "new".into(), source: source.to_string(), found_at: now(), ..Default::default() });
                d.jobs.len() - 1
            }
        };
        fill(&mut d.jobs[idx], v);
    }
    if added + updated > 0 {
        let _ = save(&d);
    }
    (added, updated)
}

pub struct Added {
    pub id: String,
    pub is_new: bool,
    /// Other jobs at the same company the user already dealt with, or the same title there.
    pub similar: Vec<String>,
}

/// One line about a job the user may be about to apply to twice.
pub fn describe(j: &Job) -> String {
    let when = if j.applied_at > 0 { format!(" on {}", vault::date(j.applied_at)) } else { String::new() };
    format!("[{}] {} — {} ({}{when})", j.id, j.title, j.company, j.status)
}

pub fn similar(d: &Data, id: &str, title: &str, company: &str) -> Vec<String> {
    let (t, c) = (plain(title), plain(company));
    if c.is_empty() {
        return Vec::new();
    }
    let touched = |j: &Job| matches!(j.status.as_str(), "applying" | "applied" | "interview" | "offer" | "rejected");
    d.jobs.iter().filter(|j| j.id != id && plain(&j.company) == c && (touched(j) || plain(&j.title) == t)).map(describe).collect()
}

/// Adds a job from any site, or refreshes it when the same advert is already saved.
/// `v` takes the same fields as `patch`, plus what a page says about the job.
pub fn add_job(d: &mut Data, v: &Value, source: &str) -> Result<Added, String> {
    let url = text(v, "url");
    if !url.is_empty() && !url.starts_with("https://") && !url.starts_with("http://") {
        return Err(format!("Not a web link: {url}"));
    }
    let (title, company) = (text(v, "title"), text(v, "company"));
    let key = if url.is_empty() { String::new() } else { url_key(&url) };
    let found = if key.is_empty() {
        d.jobs.iter().position(|j| j.url.is_empty() && plain(&j.title) == plain(&title) && plain(&j.company) == plain(&company))
    } else {
        d.jobs.iter().position(|j| url_key(&j.url) == key)
    };
    if found.is_none() && title.is_empty() {
        return Err("A job needs a title.".into());
    }
    let idx = match found {
        Some(i) => i,
        None => {
            let base = key.strip_prefix("linkedin:").map_or_else(|| format!("job-{:016x}", hash(&if key.is_empty() { format!("{title}|{company}|{}", now()) } else { key.clone() })), |s| s.to_string());
            let mut id = base.clone();
            let mut n = 2;
            while d.jobs.iter().any(|j| j.id == id) || d.trash.iter().any(|t| t.job.id == id) {
                id = format!("{base}-{n}");
                n += 1;
            }
            d.jobs.push(Job { id, url, status: "new".into(), source: source.to_string(), found_at: now(), ..Default::default() });
            d.jobs.len() - 1
        }
    };
    // Check the user's fields before keeping anything.
    let mut j = d.jobs[idx].clone();
    fill(&mut j, v);
    j.details = j.details || j.description.len() > 200;
    if let Err(e) = patch(&mut j, v) {
        if found.is_none() {
            d.jobs.pop();
        }
        return Err(e);
    }
    let similar = similar(d, &j.id, &j.title, &j.company);
    let id = j.id.clone();
    d.jobs[idx] = j;
    Ok(Added { id, is_new: found.is_none(), similar })
}

pub fn log(j: &mut Job, kind: &str, text: String) {
    j.events.push(Event { at: now(), kind: kind.to_string(), text });
}

/// Changes the fields the user manages. Unknown keys are ignored; bad values change nothing.
pub fn patch(target: &mut Job, p: &Value) -> Result<(), String> {
    let mut j = target.clone();
    let has = |k: &str| p.get(k).and_then(|v| v.as_str()).map(str::trim);
    for (k, time, slot) in [("follow_up", false, &mut j.follow_up), ("deadline", false, &mut j.deadline), ("interview_at", true, &mut j.interview_at)] {
        if let Some(v) = has(k) {
            if !v.is_empty() && !vault::valid_date(v, time) {
                return Err(format!("{k} must look like 2027-01-07{}, not \"{v}\".", if time { " or 2027-01-07T14:30" } else { "" }));
            }
            *slot = v.to_string();
        }
    }
    for (k, slot) in [("channel", &mut j.channel), ("contact_name", &mut j.contact_name), ("contact_email", &mut j.contact_email),
                      ("contact_link", &mut j.contact_link), ("cv", &mut j.cv)] {
        if let Some(v) = has(k) {
            *slot = v.to_string();
        }
    }
    if !j.contact_link.is_empty() && !j.contact_link.starts_with("https://") && !j.contact_link.starts_with("http://") {
        return Err("The contact link must start with https://".into());
    }
    if let Some(n) = p.get("notes").and_then(|v| v.as_str()) {
        // `notes_was` is what the user saw when they started typing. Lines an assistant added
        // since then are kept.
        let was = p.get("notes_was").and_then(|v| v.as_str()).unwrap_or(&j.notes);
        let newer = if j.notes == was || j.notes == n { "" } else { j.notes.strip_prefix(was).unwrap_or(&j.notes) };
        j.notes = if newer.trim().is_empty() { n.to_string() } else { format!("{}\n{}", n.trim_end(), newer.trim_start()) };
    }
    if let Some(n) = has("note").filter(|n| !n.is_empty()) {
        if !j.notes.trim().is_empty() {
            j.notes.push('\n');
        }
        j.notes.push_str(n);
    }
    if let Some(b) = p.get("starred").and_then(|v| v.as_bool()) {
        j.starred = b;
    }
    if let Some(list) = p.get("tags").and_then(|v| v.as_array()) {
        j.tags.clear();
        for t in list.iter().filter_map(|t| t.as_str()).map(|t| t.trim().trim_start_matches('#').trim()) {
            if !t.is_empty() && !j.tags.iter().any(|x| x.eq_ignore_ascii_case(t)) {
                j.tags.push(t.to_string());
            }
        }
    }
    if let Some(v) = p.get("applied_at") {
        j.applied_at = match v {
            Value::Number(n) => n.as_u64().ok_or("applied_at must be a date")?,
            Value::String(s) if s.is_empty() => 0,
            Value::String(s) if vault::valid_date(s, false) => day_start(s),
            _ => return Err("applied_at must look like 2027-01-07.".into()),
        };
    }
    if let Some(st) = has("status") {
        if !STATUSES.contains(&st) {
            return Err(format!("Unknown status \"{st}\". Use one of: {}.", STATUSES.join(", ")));
        }
        if j.status != st {
            if st == "applied" && j.applied_at == 0 {
                j.applied_at = now();
            }
            log(&mut j, "status", st.to_string());
            j.status = st.to_string();
        }
    }
    if let Some(e) = p.get("event") {
        let (kind, t) = (text(e, "kind"), e.get("text").and_then(|v| v.as_str()).unwrap_or("").trim().to_string());
        if !["followup", "email", "call", "interview", "note"].contains(&kind.as_str()) {
            return Err(format!("Unknown event \"{kind}\"."));
        }
        log(&mut j, &kind, t);
    }
    if let Some(at) = p.get("remove_event").and_then(|v| v.as_u64()) {
        if let Some(i) = j.events.iter().position(|e| e.at == at && e.kind != "status") {
            j.events.remove(i);
        }
    }
    if p.get("clearScore").and_then(|v| v.as_bool()) == Some(true) {
        j.score = None;
        j.fit.clear();
        j.strengths.clear();
        j.gaps.clear();
    }
    j.updated_at = now();
    *target = j;
    Ok(())
}

/// Corrects what a page said. Unlike `fill`, this can clear a field.
pub fn edit(j: &mut Job, p: &Value) -> Result<(), String> {
    let get = |k: &str| p.get(k).and_then(|v| v.as_str()).map(|s| s.trim().to_string());
    if get("title").is_some_and(|t| t.is_empty()) {
        return Err("A job needs a title.".into());
    }
    if get("url").is_some_and(|u| !u.is_empty() && !u.starts_with("https://") && !u.starts_with("http://")) {
        return Err("The link must start with https://".into());
    }
    for (k, slot) in [("title", &mut j.title), ("company", &mut j.company), ("url", &mut j.url), ("location", &mut j.location),
                      ("workplace", &mut j.workplace), ("employment", &mut j.employment), ("description", &mut j.description)] {
        if let Some(v) = get(k) {
            *slot = v;
        }
    }
    if let Some(v) = get("salary").filter(|v| *v != j.salary) {
        j.salary = v;
        set_pay(j);
    }
    j.details = j.details || j.description.len() > 200;
    j.updated_at = now();
    Ok(())
}

/// Midday UTC of a "2027-01-07" date, which is the same day in almost every time zone.
pub fn day_start(s: &str) -> u64 {
    let n: Vec<i64> = s.split('-').filter_map(|x| x.parse().ok()).collect();
    let (mut y, m, d) = (n[0], n[1], n[2]);
    if m <= 2 {
        y -= 1;
    }
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    (days.max(0) as u64) * 86400 + 43200
}

/* ------------------------------------------------------------------ scans */

pub fn start_scan(params: &Value) -> Result<Value, String> {
    let mode = if params.get("mode").and_then(|v| v.as_str()) == Some("search") { "search" } else { "recommended" };
    let keywords = text(params, "keywords");
    let location = text(params, "location");
    if mode == "search" && keywords.is_empty() {
        return Err("A search needs keywords.".into());
    }
    let (limit, skip) = {
        let d = data();
        let limit = params.get("limit").and_then(|v| v.as_u64()).map(|v| v as u32).unwrap_or(d.scan_limit).clamp(1, 100);
        // Jobs we already have in full are not fetched again.
        let skip: Vec<String> = d.jobs.iter().filter(|j| j.details).map(|j| j.id.clone()).collect();
        (limit, skip)
    };
    let remote = params.get("remote").and_then(|v| v.as_bool()).unwrap_or(false);
    let days = params.get("days").and_then(|v| v.as_u64()).unwrap_or(0).min(60);
    let label = if mode == "search" {
        let mut l = format!("Search: {keywords}");
        if !location.is_empty() {
            l += &format!(" in {location}");
        }
        if remote {
            l += " (remote)";
        }
        l
    } else {
        "LinkedIn preferences".to_string()
    };

    let mut b = bridge();
    if let Some(sc) = &b.scan {
        if sc.active() {
            return Err(format!("A scan is already running ({}).", sc.label));
        }
    }
    b.seq += 1;
    let id = b.seq;
    b.tasks.retain(|t| t["kind"] != "scan");
    b.tasks.push_back(json!({
        "kind": "scan", "id": id, "label": label,
        "params": { "mode": mode, "keywords": keywords, "location": location, "remote": remote, "days": days, "limit": limit },
        "skip": skip,
    }));
    let scan = Scan { id, label, state: "queued".into(), message: "Waiting for Chrome".into(), found: 0, added: 0, done: 0, total: limit, cancel: false, last_event: now() };
    let out = scan.to_json();
    b.scan = Some(scan);
    drop(b);
    s().cv.notify_all();
    notify();
    Ok(out)
}

pub fn cancel_scan() {
    let mut b = bridge();
    b.tasks.retain(|t| t["kind"] != "scan");
    if let Some(sc) = b.scan.as_mut() {
        if sc.state == "queued" || sc.state == "running" {
            sc.cancel = true;
            sc.state = "cancelled".into();
            sc.message = "Cancelled".into();
        }
    }
    drop(b);
    s().cv.notify_all();
    notify();
}

pub fn scan_json() -> Value {
    bridge().scan.as_ref().map(|s| s.to_json()).unwrap_or(Value::Null)
}

/// Waits until the current scan ends or `secs` pass. Returns right away when Chrome isn't connected.
pub fn wait_scan(secs: u64) -> Option<Scan> {
    let start = Instant::now();
    let deadline = start + Duration::from_secs(secs);
    let mut b = bridge();
    loop {
        let sc = b.scan.clone()?;
        if !sc.active() {
            return Some(sc);
        }
        let connected = now().saturating_sub(b.last_seen) < 45;
        // Give a just-woken extension a few seconds to pick the task up.
        if sc.state == "queued" && !connected && start.elapsed() > Duration::from_secs(4) {
            return Some(sc);
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Some(sc);
        }
        b = s().cv.wait_timeout(b, left.min(Duration::from_secs(5))).unwrap_or_else(|e| e.into_inner()).0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_one_copy_gets_the_data_folder() {
        let dir = std::env::temp_dir().join(format!("shortlist-claim-{}", std::process::id()));
        let first = claim(&dir).unwrap();
        assert!(first.is_some());
        assert!(claim(&dir).unwrap().is_none());
        drop(first);
        assert!(claim(&dir).unwrap().is_some());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_same_advert_has_one_key() {
        let same = [
            ("https://www.linkedin.com/jobs/view/4371312300/", "https://uk.linkedin.com/jobs/view/product-engineer-at-granola-4371312300?trk=x"),
            ("https://www.linkedin.com/jobs/search/?currentJobId=4371312300&start=25", "http://linkedin.com/jobs/view/4371312300"),
            ("https://jobs.ashbyhq.com/joko/2f12/application?utm_source=x", "https://jobs.ashbyhq.com/joko/2f12"),
            ("https://uk.indeed.com/viewjob?jk=fbc76&from=serp", "https://www.indeed.com/viewjob?jk=fbc76"),
        ];
        for (a, b) in same {
            assert_eq!(url_key(a), url_key(b));
        }
        assert_ne!(url_key("https://stripe.com/jobs/search?gh_jid=1"), url_key("https://stripe.com/jobs/search?gh_jid=2"));
        assert_ne!(url_key("https://jobs.lever.co/a/1"), url_key("https://jobs.lever.co/a/2"));
    }

    #[test]
    fn adding_twice_updates_and_keeps_what_the_user_wrote() {
        let mut d = Data::default();
        let a = add_job(&mut d, &json!({ "url": "https://jobs.lever.co/acme/1", "title": "Developer", "company": "Acme", "status": "applied", "notes": "Sent CV", "follow_up": "2027-01-07", "salary": "£50,000" }), "me").unwrap();
        assert!(a.is_new && d.jobs[0].applied_at > 0 && d.jobs[0].salary_max == Some(50000.0));
        let b = add_job(&mut d, &json!({ "url": "https://jobs.lever.co/acme/1/apply?x=1", "title": "Senior Developer", "company": "Acme", "notes": null }), "chrome").unwrap();
        assert!(!b.is_new && b.id == a.id && d.jobs.len() == 1);
        let j = &d.jobs[0];
        assert_eq!((j.title.as_str(), j.status.as_str(), j.notes.as_str(), j.follow_up.as_str(), j.source.as_str()), ("Senior Developer", "applied", "Sent CV", "2027-01-07", "me"));
        let c = add_job(&mut d, &json!({ "url": "https://acme.com/2", "title": "Tester", "company": "ACME" }), "me").unwrap();
        assert_eq!(c.similar.len(), 1, "warns about the earlier application");
        assert!(add_job(&mut d, &json!({ "url": "https://acme.com/3", "title": "X", "follow_up": "soon" }), "me").is_err());
        assert!(add_job(&mut d, &json!({ "url": "javascript:alert(1)", "title": "X" }), "me").is_err());
        assert_eq!(d.jobs.len(), 2);
    }

    #[test]
    fn a_bad_patch_changes_nothing() {
        let mut j = Job { status: "new".into(), ..Default::default() };
        assert!(patch(&mut j, &json!({ "starred": true, "status": "done" })).is_err());
        assert!(!j.starred && j.events.is_empty());
        patch(&mut j, &json!({ "status": "applied", "tags": ["#France", "france", " "], "event": { "kind": "call", "text": "Spoke to HR" } })).unwrap();
        assert_eq!((j.tags.len(), j.events.len()), (1, 2));
        // An assistant adds a line while the user is typing: both stay.
        patch(&mut j, &json!({ "notes": "Hello" })).unwrap();
        patch(&mut j, &json!({ "note": "From the assistant" })).unwrap();
        patch(&mut j, &json!({ "notes": "Hello there", "notes_was": "Hello" })).unwrap();
        assert_eq!(j.notes, "Hello there\nFrom the assistant");
        let seen = j.notes.clone();
        patch(&mut j, &json!({ "notes": "", "notes_was": seen })).unwrap();
        assert_eq!(j.notes, "");
        patch(&mut j, &json!({ "applied_at": "2026-12-24" })).unwrap();
        assert_eq!(vault::date(j.applied_at), "2026-12-24");
    }

    /// The whole life of a data file, with the real load, save, delete and restore.
    #[test]
    fn data_survives_saving_removal_and_restore() {
        let dir = std::env::temp_dir().join(format!("shortlist-store-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let first = br#"{"jobs":[{"id":"1","title":"A","notes":"keep me","future":[1,2]},{"id":"2","title":"B"}],"searches":[{"keywords":"php","x":1}],"scan_limit":30}"#;
        std::fs::write(dir.join("data.json"), first).unwrap();
        init(None, dir.clone()).unwrap();
        let special = vault::backups(&dir).into_iter().find(|b| b.reason.starts_with("before-")).unwrap();
        assert_eq!(std::fs::read(&special.path).unwrap(), first, "an exact copy is made before the upgrade");
        assert_eq!(std::fs::read(dir.join("data.json")).unwrap(), first, "opening alone changes nothing");

        let mut d = data();
        let gone = d.jobs.remove(1);
        d.trash.push(Trashed { at: now(), job: gone });
        save(&d).unwrap();
        drop(d);
        let v: Value = serde_json::from_slice(&std::fs::read(dir.join("data.json")).unwrap()).unwrap();
        assert_eq!(v["jobs"][0]["future"], json!([1, 2]));
        assert_eq!(v["searches"][0]["x"], 1);
        assert_eq!(v["trash"][0]["job"]["title"], "B");
        let mut d = data();
        d.trash.clear();
        // A second folder that can't be used is a warning, never a reason not to save.
        std::fs::write(dir.join("not-a-folder"), "x").unwrap();
        d.settings.backup_dir = dir.join("not-a-folder").display().to_string();
        save(&d).unwrap();
        assert!(disk().warning.contains("second folder"));
        d.settings.backup_dir.clear();
        save(&d).unwrap();
        drop(d);
        assert!(vault::backups(&dir).iter().any(|b| b.reason == "before-removal"));

        // Another program changes the file: its version is kept before we write ours.
        std::fs::write(dir.join("data.json"), br#"{"jobs":[{"id":"1"},{"id":"2"},{"id":"3"}]}"#).unwrap();
        save(&data()).unwrap();
        assert!(vault::backups(&dir).iter().any(|b| b.reason == "before-overwrite" && std::fs::read_to_string(&b.path).unwrap().contains("\"3\"")));

        assert_eq!(restore(&special.name).unwrap(), 2);
        assert_eq!(data().jobs[0].notes, "keep me");
        assert!(vault::backups(&dir).iter().any(|b| b.reason == "before-restore"));
        let _ = std::fs::remove_dir_all(dir);
    }
}
