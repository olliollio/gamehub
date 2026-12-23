/*
 * Texts that GameHub's Rust backend (src-tauri) and the GameHub service send to the interface: errors,
 * setup problems, mod checks, reasons a server looks fake. They are English, like every key, and
 * the interface shows them through t() like its own texts.
 *
 * Listed here so the translation test (test/i18n.test.ts) asks every language for them; a second
 * test (test/backend-texts.test.ts) reads the Rust sources and fails when a new text is missing here.
 *
 * Texts with a value in them (a game, a folder, a number) are written with {places}: t() matches
 * the filled-in text the backend sends against these and translates the template.
 */

/** Marks a text for the translation test (same as msg() in i18n.ts, kept here to avoid an import cycle). */
const msg = (key: string): string => key;

/** Fixed texts. */
export const BACKEND_TEXTS: string[] = [
  // Joining and asking servers (lib.rs)
  msg('GameHub supports DayZ, Rust, 7 Days to Die, SCUM, Project Zomboid and ARK: Survival Ascended.'),
  msg('The server did not answer. It may be offline, or its query port is blocked.'),
  msg('The server did not answer.'),
  msg('Player history is not available right now.'),
  msg('Invalid server address.'),
  msg('This server address cannot be joined.'),
  msg('Steam could not be started. Is Steam installed?'),
  msg('Steam is not running. Start Steam and sign in, then press Join again. DayZ needs Steam to connect to a server.'),
  msg('DayZ folder is not set. Open the settings and select it.'),
  msg('DayZ is already starting. Give it a moment.'),
  msg('DayZ is already running. Close it first to join another server.'),
  msg('DayZ did not close. Close it yourself, then join again.'),
  msg('The game did not close. Close it yourself.'),
  msg('The Documents folder was not found.'),
  msg('DayZ server on this PC'),
  msg('No valid Workshop ids.'),
  // 7 Days to Die worlds
  msg('Close 7 Days to Die first. It uses its worlds while it runs.'),
  msg('The folder of 7 Days to Die was not found.'),
  msg('A world could not be deleted. Close 7 Days to Die and try again.'),
  msg('This is not a world folder of 7 Days to Die.'),
  // Server lists
  msg('Server list has an unexpected format'),
  msg('The server list is not available in this build yet.'),
  msg('The server list came back empty.'),
  msg('The GameHub server list did not answer in time. Check your internet connection and try again.'),
  msg('The local GameHub API is not running. Start it with `npm run api` and try again.'),
  msg('Could not reach the GameHub server list. Check your internet connection and try again.'),
  // Mods: downloads, subscriptions, file checks
  msg('Not a valid Workshop id.'),
  msg('Steam is not running. Start Steam and retry.'),
  msg('Steam had no new files for this mod (the author only edited its page).'),
  msg('Steam did not download this mod. Check the Steam downloads page, then retry.'),
  msg('Skipped. Steam may still finish it in the background.'),
  msg('Steam is not running. Start Steam to manage subscriptions.'),
  msg('Steam did not accept the request. Try again in a moment.'),
  msg('Steam reports that this mod needs an update.'),
  msg('Steam closed the request'),
  msg('Steam did not answer'),
  msg('The mod folder is missing.'),
  msg('The mod folder is empty.'),
  msg('The mod has no addons folder.'),
  msg('The addons folder holds no .pbo files.'),
  msg('At least one .pbo file is empty (download was interrupted).'),
  // DayZ profiles
  msg('Use 1–32 characters without \\ / : * ? " < > | and no leading or trailing spaces.'),
  msg('The copy was written but DayZ would not find it.'),
  // Setup check (setup.rs): problem and fix
  msg('Steam was not found on this PC.'),
  msg('Install Steam, or pick its folder under Settings → General. If Steam is on another drive, start it once and press "Detect automatically".'),
  msg('Steam integration is switched off for this start (GAMEHUB_DISABLE_STEAMWORKS=1).'),
  msg('Start GameHub without this setting to download mods through Steam.'),
  msg('Steam is installed but not running.'),
  msg('Start Steam and sign in, then press "Check again". Mods cannot be downloaded without it.'),
  msg('GameHub runs as administrator, so Windows does not let it talk to Steam.'),
  msg('Close GameHub and start it normally (not "Run as administrator").'),
  msg('Steam is running, but GameHub could not connect to it.'),
  msg("Wait until Steam has finished starting and you are signed in, then press \"Check again\". If it keeps failing, an antivirus may have blocked GameHub's Steam component (steamworks)."),
  msg('The DayZ folder is not set.'),
  msg('Pick the DayZ folder under Settings → DayZ, or press "Detect automatically".'),
  msg('DayZ_BE.exe is not in the selected DayZ folder.'),
  msg('Pick the folder that contains DayZ_BE.exe (usually …\\steamapps\\common\\DayZ), or verify the game files in Steam.'),
  msg('Steam does not have DayZ installed.'),
  msg('Install DayZ from your Steam library, then press "Check again".'),
  // App updates
  msg('Updates are off in development builds.'),
  msg('Updates are not set up in this build.'),
  msg('The update server could not be reached.'),
  msg('No update information on the server yet.'),
  msg('The downloaded update was damaged and has been discarded.'),
  // Why a server looks fake (GameHub service and the app's own player check)
  msg('Default server name: most likely a private test server'),
  msg('Test server, going by its name'),
  msg('Named like an official server, but it is a private server'),
  msg('Most players have been online for over a day without a break: likely bots'),
];

/** Texts with values; {places} stand for what the backend fills in. */
export const BACKEND_TEMPLATES: string[] = [
  msg('Enter a server address like {address}.'),
  msg('This server is not in the {game} list right now. It may be offline.'),
  msg('Invalid server address: {address}'),
  msg('Invalid server port: {port}'),
  msg('{host} has no IPv4 address'),
  msg('DayZ was not found in "{folder}". Check the DayZ folder in the settings.'),
  msg('{count} required mod(s) are not installed.'),
  msg('Could not start DayZ: {reason}'),
  msg('Steam refused the subscription: {reason}'),
  msg('The {game} server list is not available in this build yet.'),
  msg('The {game} server list could not be loaded. Check your internet connection and try again.'),
  msg('The {game} server list is not available yet. Try again later.'),
  msg('The {game} server list answered with an error ({status}). Try again in a minute.'),
  msg('The {game} server list came back empty. Try again in a minute.'),
  msg('DayZ has no profile called "{name}".'),
  msg('A profile called "{name}" already exists.'),
  msg('The folder "{folder}" already exists.'),
  msg('The profile "{name}" has no files to copy.'),
  msg('Copying failed: {reason}'),
  msg('Reports {players} players on {slots} slots'),
  msg('Same name as {count} other servers on other networks'),
  msg('One of {count} near-identical servers on the same machine'),
  msg('Most players have been online for up to {days} days without a break: likely bots'),
  msg('Shows {reported} players, but only {count} are connected'),
];

let compiled: Array<{ template: string; names: string[]; re: RegExp }> | null = null;

/** The template a filled-in backend text was made from, with the values it holds; null when none fits. */
export function matchBackendTemplate(text: string): { template: string; params: Record<string, string> } | null {
  compiled ??= BACKEND_TEMPLATES.map((template) => {
    const names = [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
    const pattern = template
      .split(/\{\w+\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('(.+?)');
    return { template, names, re: new RegExp(`^${pattern}$`, 's') };
  });
  for (const { template, names, re } of compiled) {
    const m = re.exec(text);
    if (m) return { template, params: Object.fromEntries(names.map((n, i) => [n, m[i + 1]!])) };
  }
  return null;
}
