//! DayZ version of the installed client, in the form servers report it (`1.30.164423`).
//! Port of dayz-core's game-version.ts: read from the ProductVersion string in DayZ_x64.exe's
//! version resource, so no process has to be started.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

pub fn read_dayz_version(dayz_dir: &Path) -> Option<String> {
    normalize(&read_exe_product_version(&dayz_dir.join("DayZ_x64.exe"))?)
}

/// `1.30.164423.89` → `1.30.164423` (major.minor.build); None for anything else.
pub fn normalize(version: &str) -> Option<String> {
    let mut parts = version.trim().splitn(3, '.');
    let number = |p: &str| (!p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())).then(|| p.parse::<u64>().ok()).flatten();
    let major = number(parts.next()?)?;
    let minor = number(parts.next()?)?;
    // The build may be followed by more (`164423.89`): only its leading digits count.
    let rest = parts.next()?;
    let build = number(&rest[..rest.bytes().take_while(u8::is_ascii_digit).count()])?;
    Some(format!("{major}.{minor}.{build}"))
}

/// True when a server reports a different DayZ build than the client. Unknown versions never count.
pub fn is_mismatch(server: Option<&str>, local: Option<&str>) -> bool {
    match (server.and_then(normalize), local.and_then(normalize)) {
        (Some(s), Some(l)) => s != l,
        _ => false,
    }
}

static CACHE: Mutex<Option<HashMap<PathBuf, (SystemTime, Option<String>)>>> = Mutex::new(None);

/// ProductVersion (or FileVersion) of a Windows executable; cached per file until it changes.
pub fn read_exe_product_version(file: &Path) -> Option<String> {
    let mtime = std::fs::metadata(file).and_then(|m| m.modified()).ok()?;
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let map = cache.get_or_insert_with(HashMap::new);
    if let Some((t, v)) = map.get(file) {
        if *t == mtime {
            return v.clone();
        }
    }
    let version = read_resource_section(file).and_then(|r| find_version_string(&r, "ProductVersion").or_else(|| find_version_string(&r, "FileVersion")));
    map.insert(file.to_path_buf(), (mtime, version.clone()));
    version
}

/// Raw bytes of the PE file's `.rsrc` section (only that part is read, not the whole exe).
fn read_resource_section(file: &Path) -> Option<Vec<u8>> {
    let mut f = File::open(file).ok()?;
    let mut read = |pos: u64, len: usize| -> Option<Vec<u8>> {
        f.seek(SeekFrom::Start(pos)).ok()?;
        let mut buf = Vec::with_capacity(len);
        (&mut f).take(len as u64).read_to_end(&mut buf).ok()?;
        Some(buf)
    };
    let u16_at = |b: &[u8], i: usize| u16::from_le_bytes([b[i], b[i + 1]]);
    let u32_at = |b: &[u8], i: usize| u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
    let dos = read(0, 64)?;
    if dos.len() < 64 || &dos[..2] != b"MZ" {
        return None;
    }
    let pe = u32_at(&dos, 0x3c) as u64;
    let coff = read(pe, 24)?;
    if coff.len() < 24 || &coff[..4] != b"PE\0\0" {
        return None;
    }
    let sections = u16_at(&coff, 6) as usize;
    let optional_size = u16_at(&coff, 20) as u64;
    let table = read(pe + 24 + optional_size, sections * 40)?;
    for s in table.chunks_exact(40).take(sections) {
        if s[..8].split(|b| *b == 0).next() != Some(b".rsrc") {
            continue;
        }
        let size = u32_at(s, 16) as usize;
        let offset = u32_at(s, 20) as u64;
        // Version resources are small; a sane upper bound keeps a broken header from reading gigabytes.
        return (size > 0 && size < 64 * 1024 * 1024).then(|| read(offset, size)).flatten();
    }
    None
}

/// Value of a StringFileInfo entry (`ProductVersion`, `FileVersion`) in a version resource.
pub fn find_version_string(rsrc: &[u8], key: &str) -> Option<String> {
    let needle: Vec<u8> = format!("{key}\0").encode_utf16().flat_map(u16::to_le_bytes).collect();
    let at = (0..rsrc.len().saturating_sub(needle.len() - 1)).step_by(2).find(|&i| rsrc[i..].starts_with(&needle))?;
    let start = at + needle.len();
    let mut pos = start;
    // Zero padding up to the next 4-byte boundary, then the value as a null-terminated UTF-16 string.
    while pos + 1 < rsrc.len() && rsrc[pos] == 0 && rsrc[pos + 1] == 0 && pos < start + 4 {
        pos += 2;
    }
    let mut units = Vec::new();
    let mut end = pos;
    while end + 1 < rsrc.len() && units.len() < 64 {
        let u = u16::from_le_bytes([rsrc[end], rsrc[end + 1]]);
        if u == 0 {
            break;
        }
        units.push(u);
        end += 2;
    }
    let value = String::from_utf16_lossy(&units).trim().to_string();
    (!value.is_empty()).then_some(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A StringFileInfo entry the way Windows lays it out: key, zero padding, value.
    fn entry(key: &str, value: &str) -> Vec<u8> {
        let utf16 = |s: &str| -> Vec<u8> { s.encode_utf16().flat_map(u16::to_le_bytes).collect() };
        let k = utf16(&format!("{key}\0"));
        let pad = (4 - ((6 + k.len()) % 4)) % 4;
        [vec![0; 6], k, vec![0; pad], utf16(&format!("{value}\0"))].concat()
    }

    #[test]
    fn reads_product_version() {
        let rsrc = [vec![0; 10], entry("FileVersion", "1.30.164.423"), entry("ProductVersion", "1.30.164423.89")].concat();
        assert_eq!(find_version_string(&rsrc, "ProductVersion").as_deref(), Some("1.30.164423.89"));
        assert_eq!(find_version_string(&rsrc, "FileVersion").as_deref(), Some("1.30.164.423"));
        assert_eq!(find_version_string(&rsrc, "Missing"), None);
    }

    #[test]
    fn compares_major_minor_build_only() {
        assert_eq!(normalize("1.30.164423.89").as_deref(), Some("1.30.164423"));
        assert!(!is_mismatch(Some("1.30.164423"), Some("1.30.164423.89")));
        assert!(is_mismatch(Some("1.30.164289"), Some("1.30.164423")));
        assert!(is_mismatch(Some("1.29.163709"), Some("1.30.164423")));
        assert!(!is_mismatch(Some(""), Some("1.30.164423")));
        assert!(!is_mismatch(Some("1.30.164289"), None));
        assert_eq!(normalize("1.30"), None);
    }
}
