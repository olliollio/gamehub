import { app, shell } from 'electron';
import type log from 'electron-log';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  MAIN_PROFILE_DIR,
  cloneDayZProfile,
  closeDayZ,
  diagnoseSetup,
  findLocalServerProcesses,
  getLocalDayZBuild,
  isDayZRunning,
  isElevated,
  isProcessRunning,
  isSteamDir,
  listDayZProfiles,
  queryInfo,
  resolveDayZExecutable,
  scanLan,
  setupReport,
  waitForDayZExit,
  type SetupFacts,
} from '@gamehub/dayz-core';
import type { LocalServer, ProfilesView, Result, SetupStatus, Settings } from '../shared/ipc';
import type { SteamWorkshop } from './steam-workshop';

export interface PlaySetupDeps {
  logger: typeof log;
  workshop: SteamWorkshop;
  settings: () => Settings;
}

/**
 * Everything around getting into a game that is not a server list: DayZ profiles, servers on
 * this PC and the home network, the setup diagnosis and closing a running DayZ.
 */
export class PlaySetup {
  constructor(private readonly deps: PlaySetupDeps) {}

  // ---- profiles ----

  private documentsDir(): string {
    // Test hook (unpackaged builds only): a throw-away Documents folder for automated tests.
    const override = !app.isPackaged ? process.env['GAMEHUB_DOCUMENTS_DIR'] : undefined;
    return override || app.getPath('documents');
  }

  listProfiles(): ProfilesView {
    const docs = this.documentsDir();
    return {
      profilesDir: path.join(docs, MAIN_PROFILE_DIR),
      profiles: listDayZProfiles(docs).map(({ name, location, hasKeybinds, lastModified }) => ({ name, location, hasKeybinds, lastModified })),
    };
  }

  cloneProfile(sourceName: string, newName: string): Result<ProfilesView> {
    const result = cloneDayZProfile(this.documentsDir(), sourceName, newName.trim());
    if (!result.ok) return result;
    this.deps.logger.info(`[Profiles] copied "${sourceName}" to "${result.profile.name}"`);
    return { ok: true, value: this.listProfiles() };
  }

  async openProfilesFolder(): Promise<void> {
    const dir = path.join(this.documentsDir(), MAIN_PROFILE_DIR);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    await shell.openPath(dir);
  }

  // ---- servers on this PC / LAN ----

  async discoverLocalServers(includeLan: boolean): Promise<LocalServer[]> {
    const [processes, answered] = await Promise.all([findLocalServerProcesses(), scanLan({ includeLan })]);
    const out = new Map<string, LocalServer>();

    for (const s of answered) {
      const port = s.info.gamePort ?? 2302;
      const address = `${s.host}:${port}`;
      out.set(address, {
        address,
        host: s.host,
        port,
        queryPort: s.queryPort,
        source: s.host === '127.0.0.1' ? 'pc' : 'lan',
        name: s.info.name,
        map: s.info.map || null,
        players: s.info.players,
        maxPlayers: s.info.maxPlayers,
        passwordProtected: s.info.passwordProtected,
        version: s.info.version || null,
        answering: true,
      });
    }

    // Servers on this PC whose query port is outside the scanned range, or not answering yet.
    for (const p of processes) {
      const address = `127.0.0.1:${p.gamePort}`;
      if (out.has(address)) continue;
      const info = await queryInfo('127.0.0.1', p.queryPort, { timeoutMs: 1200 }).catch(() => null);
      out.set(address, {
        address,
        host: '127.0.0.1',
        port: p.gamePort,
        queryPort: p.queryPort,
        source: 'pc',
        name: info?.name ?? p.name ?? 'DayZ server on this PC',
        map: info?.map ?? null,
        players: info?.players ?? null,
        maxPlayers: info?.maxPlayers ?? null,
        passwordProtected: info?.passwordProtected ?? p.passwordProtected,
        version: info?.version ?? null,
        answering: !!info,
      });
    }
    return [...out.values()].sort((a, b) => (a.source === b.source ? a.name.localeCompare(b.name) : a.source === 'pc' ? -1 : 1));
  }

  // ---- setup diagnosis ----

  async setupStatus(): Promise<SetupStatus> {
    const s = this.deps.settings();
    const steamDirValid = !!s.steamPath && isSteamDir(s.steamPath);
    const [steamProcessRunning, elevated] = await Promise.all([isProcessRunning('steam.exe'), isElevated()]);
    const steamworksReady = this.deps.workshop.init();
    const dayzExeFound = !!s.dayzPath && resolveDayZExecutable(s.dayzPath) !== null;
    const build = steamDirValid ? getLocalDayZBuild(s.steamPath) : null;
    const facts: SetupFacts = {
      platform: process.platform,
      appVersion: app.getVersion(),
      steamPath: s.steamPath,
      steamDirValid,
      steamProcessRunning,
      steamworksReady,
      steamworksError: this.deps.workshop.lastError,
      steamworksDisabled: process.env['GAMEHUB_DISABLE_STEAMWORKS'] === '1',
      elevated,
      dayzPath: s.dayzPath,
      dayzExeFound,
      dayzInstalledInSteam: build !== null,
      dayzBuild: build?.buildId ?? null,
    };
    const problems = diagnoseSetup(facts);
    return { problems, report: setupReport(facts, problems) };
  }

  // ---- running DayZ ----

  async closeDayZ(): Promise<Result<{ closed: boolean }>> {
    if (!(await isDayZRunning())) return { ok: true, value: { closed: false } };
    this.deps.logger.info('[Launch] closing the running DayZ for a new join');
    await closeDayZ();
    const gone = await waitForDayZExit(15_000);
    return gone ? { ok: true, value: { closed: true } } : { ok: false, error: 'DayZ did not close. Close it yourself, then join again.' };
  }
}
