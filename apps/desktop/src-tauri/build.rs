fn main() {
    // Steamworks needs steam_api64.dll next to the exe. Installers get it from bundle.resources;
    // for `tauri dev` and tests it is copied next to the built binary.
    if std::env::var("CARGO_CFG_WINDOWS").is_ok() {
        let out = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap());
        // OUT_DIR is target/<profile>/build/<crate>/out
        if let Some(profile_dir) = out.ancestors().nth(3) {
            let _ = std::fs::copy("steam/steam_api64.dll", profile_dir.join("steam_api64.dll"));
            let _ = std::fs::copy("steam/steam_api64.dll", profile_dir.join("deps").join("steam_api64.dll"));
        }
        println!("cargo:rerun-if-changed=steam/steam_api64.dll");
    }
    // tauri-build does not watch the icon files: without this a new icon only showed after `cargo clean`.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}
