// No console window behind GameHub in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    gamehub_lib::run()
}
