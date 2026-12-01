//! Quick check that a mod folder can load: an `addons` folder with at least one non-empty .pbo.
//! Does not hash anything; it catches half-deleted folders, interrupted downloads and empty mods.

use std::fs;
use std::path::Path;

#[derive(Debug, PartialEq, Eq)]
pub enum Issue {
    MissingFolder,
    EmptyFolder,
    NoAddons,
    NoPbo,
    EmptyPbo,
}

impl Issue {
    pub fn describe(&self) -> &'static str {
        match self {
            Issue::MissingFolder => "The mod folder is missing.",
            Issue::EmptyFolder => "The mod folder is empty.",
            Issue::NoAddons => "The mod has no addons folder.",
            Issue::NoPbo => "The addons folder holds no .pbo files.",
            Issue::EmptyPbo => "At least one .pbo file is empty (download was interrupted).",
        }
    }
}

pub fn check_mod_folder(dir: Option<&Path>) -> Vec<Issue> {
    let Some(dir) = dir else { return vec![Issue::MissingFolder] };
    let Ok(entries) = fs::read_dir(dir) else { return vec![Issue::MissingFolder] };
    let names: Vec<String> = entries.flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
    if names.is_empty() {
        return vec![Issue::EmptyFolder];
    }
    let Some(addons) = names.iter().find(|n| n.eq_ignore_ascii_case("addons")) else { return vec![Issue::NoAddons] };
    let Ok(files) = fs::read_dir(dir.join(addons)) else { return vec![Issue::NoAddons] };
    let pbos: Vec<_> = files.flatten().filter(|f| f.file_name().to_string_lossy().to_lowercase().ends_with(".pbo")).collect();
    if pbos.is_empty() {
        return vec![Issue::NoPbo];
    }
    if pbos.iter().any(|f| f.metadata().map(|m| m.len() == 0).unwrap_or(true)) {
        return vec![Issue::EmptyPbo];
    }
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flags_missing_empty_and_broken_folders() {
        let root = std::env::temp_dir().join(format!("modhealth-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        assert_eq!(check_mod_folder(Some(&root.join("nope"))), vec![Issue::MissingFolder]);
        let empty = root.join("empty");
        fs::create_dir(&empty).unwrap();
        assert_eq!(check_mod_folder(Some(&empty)), vec![Issue::EmptyFolder]);
        let no_pbo = root.join("nopbo");
        fs::create_dir_all(no_pbo.join("Addons")).unwrap();
        fs::write(no_pbo.join("meta.cpp"), "name = \"x\";").unwrap();
        assert_eq!(check_mod_folder(Some(&no_pbo)), vec![Issue::NoPbo]);
        let broken = root.join("broken");
        fs::create_dir_all(broken.join("addons")).unwrap();
        fs::write(broken.join("addons").join("a.pbo"), "data").unwrap();
        fs::write(broken.join("addons").join("b.pbo"), "").unwrap();
        assert_eq!(check_mod_folder(Some(&broken)), vec![Issue::EmptyPbo]);
        fs::write(broken.join("addons").join("b.pbo"), "data").unwrap();
        assert!(check_mod_folder(Some(&broken)).is_empty());
    }
}
