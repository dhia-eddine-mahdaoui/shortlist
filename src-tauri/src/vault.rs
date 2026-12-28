//! Reading and writing the data file without ever losing it.
//!
//! Rules: a file that can't be read is never replaced by an empty one; every save is written
//! to a temporary file, flushed to disk and checked before it takes the old one's place; and
//! copies are kept in `backups/` (and, if the user picks one, in a second folder).

use crate::store::{now, Data, Job};
use serde_json::{Map, Value};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const KEEP_RECENT: usize = 10;
const KEEP_DAYS: usize = 14;
const KEEP_MONTHS: usize = 6;
/// Copies made before something risky (upgrade, restore, removal) are kept apart from the hourly ones.
const KEEP_SPECIAL: usize = 10;
const AUTO_EVERY: u64 = 3600;

pub struct Loaded {
    pub data: Data,
    /// Told to the user when something had to be repaired or recovered.
    pub notice: String,
}

/* ------------------------------------------------------------------ dates */

/// (year, month, day) of a Unix time, in UTC.
pub fn civil(secs: u64) -> (i64, u32, u32) {
    let z = (secs / 86400) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

pub fn date(secs: u64) -> String {
    let (y, m, d) = civil(secs);
    format!("{y:04}-{m:02}-{d:02}")
}

pub fn stamp(secs: u64) -> String {
    let (y, m, d) = civil(secs);
    let t = secs % 86400;
    format!("{y:04}{m:02}{d:02}-{:02}{:02}{:02}", t / 3600, t / 60 % 60, t % 60)
}

/// "2027-01-07" (or "2027-01-07T14:30" when `time` is allowed).
pub fn valid_date(s: &str, time: bool) -> bool {
    let (day, clock) = match s.split_once('T') {
        Some((d, t)) => (d, Some(t)),
        None => (s, None),
    };
    let num = |p: &str, len: usize| if p.len() == len && p.bytes().all(|b| b.is_ascii_digit()) { p.parse::<u32>().ok() } else { None };
    let p: Vec<&str> = day.split('-').collect();
    if p.len() != 3 {
        return false;
    }
    let (Some(y), Some(m), Some(d)) = (num(p[0], 4), num(p[1], 2), num(p[2], 2)) else { return false };
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let last = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => 28 + u32::from(leap),
        _ => return false,
    };
    if d == 0 || d > last {
        return false;
    }
    match clock {
        None => true,
        Some(t) => time && t.split_once(':').is_some_and(|(h, mi)| num(h, 2).is_some_and(|h| h < 24) && num(mi, 2).is_some_and(|m| m < 60)),
    }
}

/* ------------------------------------------------------------------ reading */

/// Reads a data file. Values with an unexpected type are set aside under `unread_<name>`
/// instead of making the whole file unreadable. Returns how many were set aside.
pub fn parse(bytes: &[u8]) -> Result<(Data, usize), String> {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    if let Ok(d) = serde_json::from_slice::<Data>(bytes) {
        return Ok((d, 0));
    }
    let v: Value = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    let Value::Object(mut top) = v else { return Err("the file doesn't hold Shortlist data".into()) };
    let mut odd = 0;
    let mut jobs = Vec::new();
    let mut strays = Vec::new();
    match top.remove("jobs") {
        Some(Value::Array(list)) => {
            for j in list {
                match j {
                    Value::Object(m) => {
                        let (m, n) = sift::<Job>(m);
                        odd += n;
                        jobs.push(serde_json::from_value::<Job>(Value::Object(m)).map_err(|e| e.to_string())?);
                    }
                    other => strays.push(other),
                }
            }
        }
        Some(other) => strays.push(other),
        None => {}
    }
    let (mut top, n) = sift::<Data>(top);
    odd += n + strays.len();
    if !strays.is_empty() {
        top.insert("unread_jobs".into(), Value::Array(strays));
    }
    let mut d: Data = serde_json::from_value(Value::Object(top)).map_err(|e| e.to_string())?;
    d.jobs = jobs;
    Ok((d, odd))
}

fn sift<T: serde::de::DeserializeOwned>(m: Map<String, Value>) -> (Map<String, Value>, usize) {
    let mut out = Map::new();
    let mut odd = 0;
    for (k, v) in m {
        let one = Value::Object(Map::from_iter([(k.clone(), v.clone())]));
        if serde_json::from_value::<T>(one).is_ok() {
            out.insert(k, v);
        } else {
            odd += 1;
            out.insert(format!("unread_{k}"), v);
        }
    }
    (out, odd)
}

/// Opens the data folder. An error means the data is there but can't be read: the caller must
/// stop rather than carry on with an empty list.
pub fn load(dir: &Path) -> Result<Loaded, String> {
    let path = dir.join("data.json");
    let bytes = match fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return match recover(dir) {
                Some((data, from)) => Ok(Loaded { data, notice: format!("data.json was missing, so Shortlist opened your backup {from}.") }),
                None if backups(dir).is_empty() => Ok(Loaded { data: Data::default(), notice: String::new() }),
                None => Err(format!("data.json is missing and none of the backups in {} can be read.", dir.display())),
            };
        }
        Err(e) => return Err(format!("{} can't be read: {e}", path.display())),
    };
    match parse(&bytes) {
        Ok((data, 0)) => Ok(Loaded { data, notice: String::new() }),
        Ok((data, n)) => {
            let copy = keep_original(dir, &bytes)?;
            Ok(Loaded { data, notice: format!("{n} value{} in your data had an unexpected format and {} set aside. The original file is kept as {copy}.", if n == 1 { "" } else { "s" }, if n == 1 { "was" } else { "were" }) })
        }
        Err(why) => {
            let copy = keep_original(dir, &bytes)?;
            match recover(dir) {
                Some((data, from)) => Ok(Loaded { data, notice: format!("data.json was damaged ({why}), so Shortlist opened your backup {from}. The damaged file is kept as {copy}.") }),
                None => Err(format!("data.json is damaged ({why}) and no backup can be read. Nothing was changed.")),
            }
        }
    }
}

fn keep_original(dir: &Path, bytes: &[u8]) -> Result<String, String> {
    let name = format!("data.unreadable-{}.json", stamp(now()));
    write_file(&dir.join(&name), bytes).map_err(|e| format!("Your data needs repair, but a copy of it couldn't be saved first ({e}). Free some disk space and start Shortlist again."))?;
    Ok(name)
}

fn recover(dir: &Path) -> Option<(Data, String)> {
    backups(dir).into_iter().find_map(|b| {
        let (d, _) = parse(&fs::read(&b.path).ok()?).ok()?;
        (!d.jobs.is_empty()).then_some((d, b.name))
    })
}

/* ------------------------------------------------------------------ writing */

fn write_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut f = File::create(path)?;
    f.write_all(bytes)?;
    f.sync_all()
}

/// Replaces the data file. If anything goes wrong the old file stays as it was.
pub fn write(dir: &Path, bytes: &[u8]) -> Result<(), String> {
    let path = dir.join("data.json");
    let tmp = dir.join("data.json.tmp");
    write_file(&tmp, bytes).map_err(|e| format!("couldn't write to {}: {e}", dir.display()))?;
    match fs::read(&tmp) {
        Ok(back) if back == bytes => {}
        _ => return Err("the saved file didn't read back correctly".into()),
    }
    // Antivirus and sync tools can hold the file for a moment.
    let mut last = String::new();
    for wait in [0, 50, 150, 400, 900] {
        std::thread::sleep(Duration::from_millis(wait));
        match fs::rename(&tmp, &path) {
            Ok(()) => return Ok(()),
            Err(e) => last = e.to_string(),
        }
    }
    Err(format!("couldn't replace data.json: {last}"))
}

/// Size and time of the data file, to notice when another program changed it.
pub fn mark(dir: &Path) -> Option<(SystemTime, u64)> {
    let m = fs::metadata(dir.join("data.json")).ok()?;
    Some((m.modified().ok()?, m.len()))
}

/* ------------------------------------------------------------------ backups */

#[derive(Clone)]
pub struct Backup {
    pub name: String,
    pub path: PathBuf,
    pub at: u64,
    pub size: u64,
    /// "auto", "manual", "before-…", or "old" for copies made by other tools or versions.
    pub reason: String,
}

fn list(dir: &Path) -> Vec<Backup> {
    let mut out = Vec::new();
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let reason = match name.strip_prefix("backup-").and_then(|r| r.strip_suffix(".json")) {
            Some(r) if r.len() > 16 && r.is_char_boundary(16) => r[16..].to_string(),
            _ if name.starts_with("data.json.bak-") || name.starts_with("data.backup-") => "old".to_string(),
            _ => continue,
        };
        let Ok(m) = e.metadata() else { continue };
        let at = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
        if m.is_file() {
            out.push(Backup { name, path: e.path(), at, size: m.len(), reason });
        }
    }
    out
}

/// Every copy Shortlist can go back to, newest first.
pub fn backups(dir: &Path) -> Vec<Backup> {
    let mut out = list(&dir.join("backups"));
    out.extend(list(dir));
    out.sort_by(|a, b| b.at.cmp(&a.at).then(b.name.cmp(&a.name)));
    out
}

#[derive(Default, Debug)]
pub struct Made {
    /// Empty when no copy was needed.
    pub name: String,
    /// Why the second folder didn't get its copy. That folder may be on a drive that isn't
    /// plugged in, so this never counts as a failed backup.
    pub warning: String,
}

/// Copies the current data file into `backups/`. Automatic copies are made at most once an hour.
pub fn backup(dir: &Path, second: &str, reason: &str) -> Result<Made, String> {
    let Ok(bytes) = fs::read(dir.join("data.json")) else { return Ok(Made::default()) };
    let folder = dir.join("backups");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let mut have = list(&folder);
    have.sort_by(|a, b| b.at.cmp(&a.at));
    if reason == "auto" && have.first().is_some_and(|b| now().saturating_sub(b.at) < AUTO_EVERY) {
        return Ok(Made::default());
    }
    let mut name = format!("backup-{}-{reason}.json", stamp(now()));
    let mut n = 2;
    while folder.join(&name).exists() {
        name = format!("backup-{}-{reason}-{n}.json", stamp(now()));
        n += 1;
    }
    let part = folder.join(format!("{name}.part"));
    if let Err(e) = write_file(&part, &bytes).and_then(|()| fs::rename(&part, folder.join(&name))) {
        let _ = fs::remove_file(&part);
        return Err(format!("couldn't save a backup: {e}"));
    }
    prune(&folder);
    if !second.trim().is_empty() {
        let other = PathBuf::from(second.trim());
        if let Err(e) = fs::create_dir_all(&other).and_then(|()| write_file(&other.join("copying.part"), &bytes)).and_then(|()| fs::rename(other.join("copying.part"), other.join(&name))) {
            return Ok(Made { name, warning: format!("The backup is saved, but not in your second folder ({}): {e}", other.display()) });
        }
        prune(&other);
    }
    Ok(Made { name, warning: String::new() })
}

/// Which backups to drop: keeps the newest few, then one a day, then one a month.
fn surplus(mut all: Vec<Backup>) -> Vec<PathBuf> {
    all.sort_by(|a, b| b.at.cmp(&a.at));
    let (auto, special): (Vec<_>, Vec<_>) = all.into_iter().filter(|b| b.reason != "old").partition(|b| b.reason == "auto");
    // The copy made before an upgrade ("before-0.2.0") is never dropped.
    let upgrade = |b: &Backup| b.reason.strip_prefix("before-").is_some_and(|r| r.starts_with(|c: char| c.is_ascii_digit()));
    let mut drop: Vec<PathBuf> = special.into_iter().filter(|b| !upgrade(b)).skip(KEEP_SPECIAL).map(|b| b.path).collect();
    let (mut days, mut months) = (Vec::new(), Vec::new());
    for (i, b) in auto.into_iter().enumerate() {
        let day = date(b.at);
        let month = day[..7].to_string();
        let mut keep = i < KEEP_RECENT;
        if !days.contains(&day) && days.len() < KEEP_DAYS {
            days.push(day);
            keep = true;
        }
        if !months.contains(&month) && months.len() < KEEP_MONTHS {
            months.push(month);
            keep = true;
        }
        if !keep {
            drop.push(b.path);
        }
    }
    drop
}

fn prune(folder: &Path) {
    for p in surplus(list(folder)) {
        let _ = fs::remove_file(p);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("shortlist-vault-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn dates() {
        assert_eq!(date(0), "1970-01-01");
        assert_eq!(date(951_782_400), "2000-02-29");
        assert_eq!(stamp(1_798_119_896), "20261224-134456");
        assert!(valid_date("2027-01-07", false) && valid_date("2028-02-29", false) && valid_date("2027-01-07T14:30", true));
        for bad in ["2027-02-29", "2027-13-01", "7 Jan", "2027-1-7", "2027-01-07T14:30", "+027-01-01"] {
            assert!(!valid_date(bad, false), "{bad}");
        }
        assert!(!valid_date("2027-01-07T25:00", true));
    }

    #[test]
    fn unknown_and_odd_values_survive() {
        let raw = br#"{"jobs":[{"id":"1","title":"A","score":71.5,"mine":{"x":1}},{"id":"2","score":null}, 7],"scan_limit":"lots","later":true}"#;
        let (d, odd) = parse(raw).unwrap();
        assert_eq!((d.jobs.len(), odd), (2, 3));
        let v = serde_json::to_value(&d).unwrap();
        assert_eq!(v["jobs"][0]["unread_score"], 71.5);
        assert_eq!(v["jobs"][0]["mine"]["x"], 1);
        assert_eq!(v["unread_jobs"][0], 7);
        assert_eq!(v["unread_scan_limit"], "lots");
        assert_eq!(v["later"], true);
        assert!(parse(b"\xef\xbb\xbf{\"jobs\":[]}").is_ok());
    }

    #[test]
    fn damaged_data_is_never_replaced_by_nothing() {
        let dir = temp("damaged");
        // Nothing there yet: a fresh start is fine.
        assert!(load(&dir).unwrap().data.jobs.is_empty());
        fs::write(dir.join("data.json"), b"{\"jobs\":[{\"id\":\"1\"").unwrap();
        assert!(load(&dir).is_err(), "no backup: must refuse to start");
        assert_eq!(fs::read(dir.join("data.json")).unwrap(), b"{\"jobs\":[{\"id\":\"1\"");
        fs::write(dir.join("data.json.bak-1"), br#"{"jobs":[{"id":"9"}]}"#).unwrap();
        let l = load(&dir).unwrap();
        assert_eq!(l.data.jobs[0].id, "9");
        assert!(l.notice.contains("damaged"));
        fs::remove_file(dir.join("data.json")).unwrap();
        assert_eq!(load(&dir).unwrap().data.jobs[0].id, "9");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn backups_are_made_and_thinned() {
        let dir = temp("backups");
        let other = dir.join("second");
        assert_eq!(backup(&dir, "", "auto").unwrap().name, "");
        write(&dir, br#"{"jobs":[{"id":"1"}]}"#).unwrap();
        assert!(!backup(&dir, &other.display().to_string(), "auto").unwrap().name.is_empty());
        assert_eq!(backup(&dir, "", "auto").unwrap().name, "", "once an hour");
        assert!(!backup(&dir, "", "before-restore").unwrap().name.is_empty());
        assert!(!backup(&dir, "", "before-restore").unwrap().name.is_empty());
        assert_eq!((backups(&dir).len(), list(&other).len()), (3, 1));
        let _ = fs::remove_dir_all(dir);

        let at = |i: u64, reason: &str| Backup { name: String::new(), path: PathBuf::from(format!("{i}")), at: 1_800_000_000 - i * 3600, size: 0, reason: reason.into() };
        let all: Vec<Backup> = (0..24 * 90).map(|i| at(i, "auto")).chain((0..12).map(|i| at(i, "before-restore"))).chain([at(99_999, "old"), at(88_888, "before-0.2.0")]).collect();
        let n = all.len();
        let gone = surplus(all);
        assert!((KEEP_SPECIAL + KEEP_DAYS + KEEP_RECENT..=KEEP_SPECIAL + KEEP_DAYS + KEEP_RECENT + KEEP_MONTHS + 2).contains(&(n - gone.len())), "{}", n - gone.len());
        assert!(!gone.contains(&PathBuf::from("99999")), "copies from elsewhere are never deleted");
        assert!(!gone.contains(&PathBuf::from("88888")), "nor is the one from before an upgrade");
    }
}
