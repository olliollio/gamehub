import pg from 'pg';
import type { Snapshot } from './store.js';

/** Minimal query interface, so tests can pass a fake. */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: any[] }>;
  end?(): Promise<void>;
}

/**
 * Tables are created on start; each statement is safe to run again. Later changes get
 * their own numbered entry and are recorded in `schema_migrations`.
 */
const MIGRATIONS: Array<[number, string]> = [
  [
    1,
    `CREATE TABLE IF NOT EXISTS snapshots (
       game text PRIMARY KEY,
       data jsonb NOT NULL,
       saved_at timestamptz NOT NULL DEFAULT now()
     );
     CREATE TABLE IF NOT EXISTS hourly_stats (
       game text NOT NULL,
       hour timestamptz NOT NULL,
       servers integer NOT NULL,
       populated integer NOT NULL,
       players integer NOT NULL,
       PRIMARY KEY (game, hour)
     );`,
  ],
];

export interface GameStats {
  servers: number;
  populated: number;
  players: number;
}

/**
 * Postgres storage for the server list service: the per-game snapshot that survives
 * restarts (replaces the JSON files in DATA_DIR) and an hourly player count per game for
 * statistics on the website later.
 */
export class Database {
  constructor(private readonly db: Queryable) {}

  static connect(url: string): Database {
    // Few queries, one every few minutes: a small pool is plenty.
    return new Database(new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 60_000 }));
  }

  async migrate(): Promise<void> {
    await this.db.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await this.db.query('SELECT version FROM schema_migrations')).rows.map((r) => Number(r.version)));
    for (const [version, sql] of MIGRATIONS) {
      if (done.has(version)) continue;
      await this.db.query('BEGIN');
      try {
        await this.db.query(sql);
        await this.db.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
        await this.db.query('COMMIT');
      } catch (err) {
        await this.db.query('ROLLBACK');
        throw err;
      }
    }
  }

  async loadSnapshot(game: string): Promise<Snapshot | null> {
    const { rows } = await this.db.query('SELECT data FROM snapshots WHERE game = $1', [game]);
    return (rows[0]?.data as Snapshot | undefined) ?? null;
  }

  async saveSnapshot(game: string, snapshot: Snapshot): Promise<void> {
    await this.db.query(
      `INSERT INTO snapshots (game, data, saved_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (game) DO UPDATE SET data = EXCLUDED.data, saved_at = EXCLUDED.saved_at`,
      [game, JSON.stringify(snapshot)],
    );
  }

  /** Keeps the highest numbers seen within each hour. */
  async recordStats(game: string, stats: GameStats, at: Date = new Date()): Promise<void> {
    await this.db.query(
      `INSERT INTO hourly_stats (game, hour, servers, populated, players) VALUES ($1, date_trunc('hour', $2::timestamptz), $3, $4, $5)
       ON CONFLICT (game, hour) DO UPDATE SET
         servers = GREATEST(hourly_stats.servers, EXCLUDED.servers),
         populated = GREATEST(hourly_stats.populated, EXCLUDED.populated),
         players = GREATEST(hourly_stats.players, EXCLUDED.players)`,
      [game, at.toISOString(), stats.servers, stats.populated, stats.players],
    );
  }

  /** Statistics older than this are dropped (default one year). */
  async pruneStats(keepDays = 365): Promise<void> {
    await this.db.query(`DELETE FROM hourly_stats WHERE hour < now() - ($1::integer * interval '1 day')`, [keepDays]);
  }

  async close(): Promise<void> {
    await this.db.end?.();
  }
}
