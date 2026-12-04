import dgram from 'node:dgram';

/**
 * Steam server query (A2S) over UDP, with the parts DayZ needs:
 * challenge handling, split-packet reassembly (servers with many mods answer
 * A2S_RULES in several packets) and decoding of DayZ's binary mod list.
 * Protocol reference: https://developer.valvesoftware.com/wiki/Server_queries
 */

const A2S_INFO = 0x54;
const A2S_RULES = 0x56;
const A2S_PLAYER = 0x55;
const S2C_CHALLENGE = 0x41;
const S2A_INFO = 0x49;
const S2A_RULES = 0x45;
const S2A_PLAYER = 0x44;

type RequestType = typeof A2S_INFO | typeof A2S_RULES | typeof A2S_PLAYER;

export class A2SError extends Error {}

export interface QueryOptions {
  timeoutMs?: number;
}

/** Builds a request packet. Without a challenge, RULES sends -1 to ask the server for one. */
export function buildRequest(type: RequestType, challenge?: Buffer): Buffer {
  const head = Buffer.from([0xff, 0xff, 0xff, 0xff, type]);
  if (type === A2S_INFO) {
    const body = Buffer.from('Source Engine Query\0', 'latin1');
    return challenge ? Buffer.concat([head, body, challenge]) : Buffer.concat([head, body]);
  }
  return Buffer.concat([head, challenge ?? Buffer.from([0xff, 0xff, 0xff, 0xff])]);
}

/**
 * Collects the fragments of a split response (header -2, Source engine format)
 * and returns the reassembled payload once every fragment has arrived.
 */
export class SplitPacketAssembler {
  private readonly parts = new Map<number, Map<number, Buffer>>();
  private readonly totals = new Map<number, number>();

  /** Returns the full payload (starting with the -1 header) when complete, otherwise null. */
  push(packet: Buffer): Buffer | null {
    if (packet.length < 12) throw new A2SError('split packet too short');
    const id = packet.readInt32LE(4);
    if (id & 0x80000000) throw new A2SError('compressed split responses are not supported');
    const total = packet.readUInt8(8);
    const index = packet.readUInt8(9);
    // bytes 10–11: maximum packet size (Source engine only)
    const payload = packet.subarray(12);
    if (total === 0 || index >= total) throw new A2SError('invalid split packet header');

    const parts = this.parts.get(id) ?? new Map<number, Buffer>();
    parts.set(index, payload);
    this.parts.set(id, parts);
    this.totals.set(id, total);
    if (parts.size < total) return null;

    const ordered: Buffer[] = [];
    for (let i = 0; i < total; i++) {
      const part = parts.get(i);
      if (!part) return null;
      ordered.push(part);
    }
    this.parts.delete(id);
    this.totals.delete(id);
    return Buffer.concat(ordered);
  }
}

/** Sends one A2S request and resolves with the response payload (including the -1 header). */
export function a2sRequest(
  host: string,
  port: number,
  type: RequestType,
  options: QueryOptions = {},
): Promise<Buffer> {
  const timeoutMs = options.timeoutMs ?? 3000;
  const expected = type === A2S_INFO ? S2A_INFO : type === A2S_PLAYER ? S2A_PLAYER : S2A_RULES;

  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const assembler = new SplitPacketAssembler();
    let challenges = 0;
    let done = false;

    const finish = (err: Error | null, value?: Buffer) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.close();
      if (err) reject(err);
      else resolve(value!);
    };
    const timer = setTimeout(() => finish(new A2SError(`timeout after ${timeoutMs} ms (${host}:${port})`)), timeoutMs);

    const send = (packet: Buffer) =>
      socket.send(packet, port, host, (err) => {
        if (err) finish(err);
      });

    const handlePayload = (payload: Buffer) => {
      if (payload.length < 5) return finish(new A2SError('response too short'));
      const kind = payload[4];
      if (kind === S2C_CHALLENGE) {
        if (++challenges > 3 || payload.length < 9) return finish(new A2SError('challenge loop'));
        send(buildRequest(type, payload.subarray(5, 9)));
        return;
      }
      if (kind !== expected) return finish(new A2SError(`unexpected response type 0x${kind?.toString(16)}`));
      finish(null, payload);
    };

    socket.on('error', (err) => finish(err));
    socket.on('message', (msg) => {
      try {
        if (msg.length < 5) return;
        const header = msg.readInt32LE(0);
        if (header === -1) return handlePayload(msg);
        if (header === -2) {
          const full = assembler.push(msg);
          if (full) handlePayload(full);
          return;
        }
        finish(new A2SError('unknown packet header'));
      } catch (err) {
        finish(err as Error);
      }
    });

    send(buildRequest(type));
  });
}

class Reader {
  offset = 0;
  constructor(private readonly buf: Buffer) {}
  get remaining(): number {
    return this.buf.length - this.offset;
  }
  private need(n: number): void {
    if (this.remaining < n) throw new A2SError('buffer exhausted');
  }
  u8(): number {
    this.need(1);
    return this.buf.readUInt8(this.offset++);
  }
  u16(): number {
    this.need(2);
    const v = this.buf.readUInt16LE(this.offset);
    this.offset += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = this.buf.readUInt32LE(this.offset);
    this.offset += 4;
    return v;
  }
  u64(): bigint {
    this.need(8);
    const v = this.buf.readBigUInt64LE(this.offset);
    this.offset += 8;
    return v;
  }
  bytes(n: number): Buffer {
    this.need(n);
    const v = this.buf.subarray(this.offset, this.offset + n);
    this.offset += n;
    return v;
  }
  cstringBytes(): Buffer {
    const end = this.buf.indexOf(0, this.offset);
    if (end === -1) throw new A2SError('unterminated string');
    const v = this.buf.subarray(this.offset, end);
    this.offset = end + 1;
    return v;
  }
  cstring(): string {
    return this.cstringBytes().toString('utf8');
  }
}

export interface ServerInfo {
  name: string;
  map: string;
  folder: string;
  game: string;
  appId: number;
  players: number;
  maxPlayers: number;
  bots: number;
  serverType: string;
  environment: string;
  passwordProtected: boolean;
  vac: boolean;
  version: string;
  gamePort: number | null;
  steamId: string | null;
  keywords: string[];
  gameId: string | null;
}

export function parseInfo(payload: Buffer): ServerInfo {
  const r = new Reader(payload);
  r.bytes(5); // -1 header + type
  r.u8(); // protocol
  const info: ServerInfo = {
    name: r.cstring(),
    map: r.cstring(),
    folder: r.cstring(),
    game: r.cstring(),
    appId: r.u16(),
    players: r.u8(),
    maxPlayers: r.u8(),
    bots: r.u8(),
    serverType: String.fromCharCode(r.u8()),
    environment: String.fromCharCode(r.u8()),
    passwordProtected: r.u8() === 1,
    vac: r.u8() === 1,
    version: r.cstring(),
    gamePort: null,
    steamId: null,
    keywords: [],
    gameId: null,
  };
  if (r.remaining === 0) return info;
  const edf = r.u8();
  if (edf & 0x80) info.gamePort = r.u16();
  if (edf & 0x10) info.steamId = r.u64().toString();
  if (edf & 0x40) {
    r.u16();
    r.cstring();
  }
  if (edf & 0x20) info.keywords = r.cstring().split(',').map((k) => k.trim()).filter(Boolean);
  if (edf & 0x01) info.gameId = r.u64().toString();
  return info;
}

export interface RawRule {
  key: Buffer;
  value: Buffer;
}

/** Rules are kept as raw bytes: DayZ's mod list is binary and would be corrupted by text decoding. */
export function parseRules(payload: Buffer): RawRule[] {
  const r = new Reader(payload);
  r.bytes(5);
  const count = r.u16();
  const rules: RawRule[] = [];
  for (let i = 0; i < count && r.remaining > 0; i++) {
    rules.push({ key: r.cstringBytes(), value: r.cstringBytes() });
  }
  return rules;
}

/** Plain-text rules such as `allowedBuild`, `island`, `requiredVersion`. */
export function textRules(rules: RawRule[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { key, value } of rules) {
    if (key.length === 2) continue;
    out[key.toString('utf8')] = value.toString('utf8');
  }
  return out;
}

/**
 * Reverses DayZ/Arma's byte stuffing (0x01 0x01 → 0x01, 0x01 0x02 → 0x00,
 * 0x01 0x03 → 0xFF) in a single left-to-right pass.
 */
export function unescapeRulesBlob(blob: Buffer): Buffer {
  const out = Buffer.alloc(blob.length);
  let o = 0;
  for (let i = 0; i < blob.length; i++) {
    const b = blob[i]!;
    if (b === 0x01 && i + 1 < blob.length) {
      const next = blob[i + 1]!;
      if (next === 0x01 || next === 0x02 || next === 0x03) {
        out[o++] = next === 0x01 ? 0x01 : next === 0x02 ? 0x00 : 0xff;
        i++;
        continue;
      }
    }
    out[o++] = b;
  }
  return out.subarray(0, o);
}

export interface DayZMod {
  workshopId: string;
  name: string;
  hash: number;
}

export interface DayZRulesInfo {
  protocolVersion: number;
  overflowFlags: number;
  dlcFlags: number;
  mods: DayZMod[];
  signatures: string[];
  description: string;
  /** True when the blob ended before all advertised mods were read. */
  truncated: boolean;
}

/**
 * Decodes the mod list DayZ servers publish in A2S_RULES: 2-byte keys hold chunks
 * of one escaped binary blob (layout as in Arma 3's ServerBrowserProtocol3).
 * Returns null when the server publishes no such blob (vanilla servers).
 */
export function decodeDayZRules(rules: RawRule[]): DayZRulesInfo | null {
  const chunks = rules
    .filter((r) => r.key.length === 2)
    .map((r) => ({ index: r.key.readUInt16LE(0), value: r.value }))
    .sort((a, b) => a.index - b.index);
  if (chunks.length === 0) return null;

  const r = new Reader(unescapeRulesBlob(Buffer.concat(chunks.map((c) => c.value))));
  const result: DayZRulesInfo = {
    protocolVersion: 0,
    overflowFlags: 0,
    dlcFlags: 0,
    mods: [],
    signatures: [],
    description: '',
    truncated: false,
  };
  let modCount = -1;
  try {
    result.protocolVersion = r.u8();
    result.overflowFlags = r.u8();
    result.dlcFlags = r.u16();
    for (let bits = result.dlcFlags; bits; bits &= bits - 1) r.u32(); // one hash per owned DLC
    modCount = r.u8();
    for (let i = 0; i < modCount; i++) {
      const hash = r.u32();
      const idBytes = r.bytes(r.u8() & 0x0f);
      let id = 0n;
      for (let b = idBytes.length - 1; b >= 0; b--) id = (id << 8n) | BigInt(idBytes[b]!);
      const name = r.bytes(r.u8()).toString('utf8');
      result.mods.push({ workshopId: id.toString(), name, hash });
    }
    const sigCount = r.u8();
    for (let i = 0; i < sigCount; i++) result.signatures.push(r.bytes(r.u8()).toString('utf8'));
    if (r.remaining > 0) result.description = r.bytes(r.u8()).toString('utf8');
  } catch (err) {
    if (!(err instanceof A2SError)) throw err;
    // Signatures and description are optional; only a short mod list counts as truncated.
    result.truncated = modCount < 0 || result.mods.length < modCount;
  }
  return result;
}

export async function queryInfo(host: string, queryPort: number, options?: QueryOptions): Promise<ServerInfo> {
  return parseInfo(await a2sRequest(host, queryPort, A2S_INFO, options));
}

export async function queryRules(host: string, queryPort: number, options?: QueryOptions): Promise<RawRule[]> {
  return parseRules(await a2sRequest(host, queryPort, A2S_RULES, options));
}

/**
 * A2S_PLAYER: how long each connected player has been on the server, in seconds. DayZ sends no
 * names, only one entry per player; the durations are what tells real players from bots.
 */
export function parsePlayers(payload: Buffer): number[] {
  const r = new Reader(payload);
  r.bytes(4); // -1 header
  if (r.u8() !== S2A_PLAYER) throw new A2SError('not a player response');
  const count = r.u8();
  const durations: number[] = [];
  try {
    for (let i = 0; i < count; i++) {
      r.u8(); // index
      r.cstringBytes(); // name (empty on DayZ)
      r.u32(); // score
      const seconds = r.bytes(4).readFloatLE(0);
      durations.push(Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
    }
  } catch (err) {
    if (!(err instanceof A2SError)) throw err; // a cut-off list still tells something
  }
  return durations;
}

export async function queryPlayers(host: string, queryPort: number, options?: QueryOptions): Promise<number[]> {
  return parsePlayers(await a2sRequest(host, queryPort, A2S_PLAYER, options));
}

export interface DayZServerQuery {
  queryPort: number;
  info: ServerInfo;
  rules: Record<string, string>;
  dayz: DayZRulesInfo | null;
  /**
   * Set when the server answered A2S_INFO but not A2S_RULES (where DayZ sends its mod list).
   * Some hosts withhold it; the server is online, only its mods are unknown.
   */
  rulesError: string | null;
}

/**
 * Query ports DayZ hosts commonly use when only the game port is known.
 * 27016 is DayZ's default `steamQueryPort`.
 */
export function candidateQueryPorts(gamePort: number): number[] {
  return [...new Set([27016, gamePort + 1, gamePort + 2, gamePort + 3, gamePort + 4, 27015, 27017, 27018, 27019, gamePort])].filter(
    (p) => p > 0 && p <= 65535,
  );
}

/**
 * Finds the server's query port (if not given) by checking which candidate answers
 * A2S_INFO with the expected game port, then reads its rules and mod list.
 */
export async function queryDayZServer(
  host: string,
  gamePort: number,
  options: QueryOptions & { queryPort?: number } = {},
): Promise<DayZServerQuery> {
  let queryPort = options.queryPort;
  let info: ServerInfo;

  if (queryPort) {
    info = await queryInfo(host, queryPort, options);
  } else {
    const found = await Promise.any(
      candidateQueryPorts(gamePort).map(async (port) => {
        const i = await queryInfo(host, port, options);
        if (i.gamePort !== null && i.gamePort !== gamePort) throw new A2SError(`port ${port} belongs to game port ${i.gamePort}`);
        return { port, info: i };
      }),
    ).catch(() => {
      throw new A2SError(`no query port answered for ${host}:${gamePort}`);
    });
    queryPort = found.port;
    info = found.info;
  }

  // No mod list is not "offline": the info answer above already proved the server is up.
  try {
    const raw = await queryRules(host, queryPort, options);
    return { queryPort, info, rules: textRules(raw), dayz: decodeDayZRules(raw), rulesError: null };
  } catch (e) {
    return { queryPort, info, rules: {}, dayz: null, rulesError: e instanceof Error ? e.message : String(e) };
  }
}
