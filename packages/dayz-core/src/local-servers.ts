import { execFile } from 'node:child_process';
import dgram from 'node:dgram';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRequest, parseInfo, type ServerInfo } from './a2s.js';
import { DAYZ_APP_ID } from './constants.js';

/**
 * Finding DayZ servers that are not in the public list: one running on this PC (a modder's
 * test server) and ones on the home network. Security: the caller never chooses targets. The
 * scan only talks to 127.0.0.1 and to the broadcast addresses of this machine's own private
 * networks, and only accepts answers from inside those networks.
 */

/** DayZ's default game port, used when a server's command line has no -port. */
export const DEFAULT_GAME_PORT = 2302;
/** DayZ's default steamQueryPort. */
export const DEFAULT_QUERY_PORT = 27016;
/** Query ports tried on the LAN: DayZ's default, Steam's LAN range and the usual game port + 1..4. */
export const LAN_QUERY_PORTS = [27016, 27015, 27017, 27018, 27019, 27020, 2303, 2304, 2305, 2306];

export interface LocalServerProcess {
  pid: number;
  exe: string;
  gamePort: number;
  queryPort: number;
  configPath: string | null;
  name: string | null;
  passwordProtected: boolean;
  /** Raw -mod= and -serverMod= entries from the command line. */
  mods: string[];
  serverMods: string[];
}

/** Splits a Windows command line into arguments (double quotes group, no escapes needed for DayZ). */
export function splitCommandLine(commandLine: string): string[] {
  return (commandLine.match(/(?:[^\s"]+|"[^"]*")+/g) ?? []).map((t) => t.replace(/"/g, ''));
}

function argValue(args: string[], name: string): string | null {
  const prefix = `-${name.toLowerCase()}=`;
  const hit = args.find((a) => a.toLowerCase().startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

/** Reads `key = value;` entries of serverDZ.cfg (top level only; strings unquoted). */
export function parseServerCfg(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  const withoutComments = content.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  for (const line of withoutComments.split(/\r?\n/)) {
    if (depth === 0) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*("([^"]*)"|[^;]*)\s*;/);
      if (m) out[m[1]!.toLowerCase()] = (m[3] ?? m[2] ?? '').trim();
    }
    depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
    if (depth < 0) depth = 0;
  }
  return out;
}

/** Turns a DayZServer command line plus its config file into what Direct Connect needs. */
export function describeServerProcess(
  pid: number,
  exe: string,
  commandLine: string,
  readFile: (file: string) => string | null = (f) => {
    try {
      return readFileSync(f, 'utf8');
    } catch {
      return null;
    }
  },
): LocalServerProcess {
  const args = splitCommandLine(commandLine);
  const gamePort = Number(argValue(args, 'port')) || DEFAULT_GAME_PORT;
  const configArg = argValue(args, 'config') ?? 'serverDZ.cfg';
  // Windows paths (C:\…) are resolved as Windows paths on every OS, so tests behave the same on Linux CI.
  const p = /^[a-z]:[\\/]|^\\\\/i.test(exe) ? path.win32 : path;
  const configPath = p.isAbsolute(configArg) ? configArg : p.join(p.dirname(exe), configArg);
  const cfgText = readFile(configPath);
  const cfg = cfgText ? parseServerCfg(cfgText) : {};
  const split = (v: string | null) => (v ? v.split(';').map((m) => m.trim()).filter(Boolean) : []);
  return {
    pid,
    exe,
    gamePort,
    queryPort: Number(cfg['steamqueryport']) || DEFAULT_QUERY_PORT,
    configPath: cfgText ? configPath : null,
    name: cfg['hostname'] || null,
    passwordProtected: !!cfg['password'],
    mods: split(argValue(args, 'mod')),
    serverMods: split(argValue(args, 'servermod')),
  };
}

/** DayZ dedicated servers running on this PC (Windows). */
export function findLocalServerProcesses(): Promise<LocalServerProcess[]> {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const script =
    "Get-CimInstance Win32_Process -Filter \"Name like 'DayZServer%'\" | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress";
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 8000 }, (err, stdout) => {
      if (err || !stdout.trim()) return resolve([]);
      try {
        const parsed = JSON.parse(stdout) as unknown;
        const rows = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{ ProcessId?: number; ExecutablePath?: string; CommandLine?: string }>;
        resolve(
          rows
            .filter((r) => typeof r.ProcessId === 'number' && r.ExecutablePath && r.CommandLine)
            .map((r) => describeServerProcess(r.ProcessId!, r.ExecutablePath!, r.CommandLine!)),
        );
      } catch {
        resolve([]);
      }
    });
  });
}

/** True for RFC 1918 private and loopback IPv4 addresses. */
export function isPrivateIPv4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return p[0] === 10 || p[0] === 127 || (p[0] === 172 && p[1]! >= 16 && p[1]! <= 31) || (p[0] === 192 && p[1] === 168);
}

function toInt(ip: string): number {
  return ip.split('.').reduce((acc, n) => ((acc << 8) | Number(n)) >>> 0, 0);
}

function fromInt(n: number): string {
  return [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
}

export interface LocalNetwork {
  address: string;
  netmask: string;
  broadcast: string;
}

/** This machine's private IPv4 networks; tiny or huge masks are skipped. */
export function privateNetworks(interfaces = os.networkInterfaces()): LocalNetwork[] {
  const out: LocalNetwork[] = [];
  for (const list of Object.values(interfaces)) {
    for (const nic of list ?? []) {
      if (nic.family !== 'IPv4' || nic.internal || !isPrivateIPv4(nic.address)) continue;
      const mask = toInt(nic.netmask);
      const bits = mask.toString(2).replace(/0/g, '').length;
      if (bits < 16 || bits > 30) continue;
      out.push({ address: nic.address, netmask: nic.netmask, broadcast: fromInt((toInt(nic.address) & mask) | (~mask >>> 0)) });
    }
  }
  return out;
}

export function inNetwork(ip: string, net: LocalNetwork): boolean {
  const mask = toInt(net.netmask);
  return (toInt(ip) & mask) === (toInt(net.address) & mask);
}

export interface LanServer {
  host: string;
  queryPort: number;
  info: ServerInfo;
}

const S2C_CHALLENGE = 0x41;
const S2A_INFO = 0x49;

/**
 * Asks every query port on 127.0.0.1 and on the broadcast address of each private network,
 * then collects DayZ servers that answer within `timeoutMs`. Answers from outside this
 * machine's networks are ignored.
 */
export function scanLan(options: { timeoutMs?: number; includeLan?: boolean; ports?: number[]; networks?: LocalNetwork[] } = {}): Promise<LanServer[]> {
  const timeoutMs = options.timeoutMs ?? 1500;
  const ports = options.ports ?? LAN_QUERY_PORTS;
  const networks = options.includeLan === false ? [] : (options.networks ?? privateNetworks());
  const targets = ['127.0.0.1', ...networks.map((n) => n.broadcast)];

  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    const found = new Map<string, LanServer>();
    const request = buildRequest(0x54);

    const accept = (ip: string) => ip === '127.0.0.1' || networks.some((n) => inNetwork(ip, n));

    socket.on('message', (msg, rinfo) => {
      if (!accept(rinfo.address) || msg.length < 5 || msg.readInt32LE(0) !== -1) return;
      const type = msg.readUInt8(4);
      if (type === S2C_CHALLENGE && msg.length >= 9) {
        socket.send(buildRequest(0x54, msg.subarray(5, 9)), rinfo.port, rinfo.address);
        return;
      }
      if (type !== S2A_INFO) return;
      try {
        const info = parseInfo(msg);
        if (info.appId !== Number(DAYZ_APP_ID) && info.game.toLowerCase() !== 'dayz') return;
        // This PC answers on 127.0.0.1 and on its own LAN address: count it once, as 127.0.0.1.
        const host = networks.some((n) => n.address === rinfo.address) ? '127.0.0.1' : rinfo.address;
        found.set(`${host}:${rinfo.port}`, { host, queryPort: rinfo.port, info });
      } catch {
        // not a valid info packet
      }
    });
    socket.on('error', () => {
      socket.close();
      resolve([...found.values()]);
    });
    socket.bind(0, () => {
      socket.setBroadcast(true);
      for (const target of targets) for (const port of ports) socket.send(request, port, target);
      setTimeout(() => {
        try {
          socket.close();
        } catch {
          // already closed
        }
        resolve([...found.values()]);
      }, timeoutMs);
    });
  });
}
