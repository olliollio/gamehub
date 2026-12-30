/**
 * The version for Nexus Mods (`vite build --mode nexus`, see src-tauri/tauri.nexus.conf.json). It must not
 * lead anywhere the version that updates itself can be downloaded, so it has no share links.
 */
export const NEXUS_EDITION = import.meta.env.MODE === 'nexus';
