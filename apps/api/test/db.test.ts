import { describe, expect, it } from 'vitest';
import { Database } from '../src/db.js';
import { ServerStore } from '../src/store.js';

/**
 * Runs against a real Postgres when TEST_DATABASE_URL is set, e.g.
 * TEST_DATABASE_URL=postgres://gh:gh@127.0.0.1:5432/ghtest npm test -w @gamehub/api
 */
const url = process.env['TEST_DATABASE_URL'];

describe.runIf(url)('Database (Postgres)', () => {
  it('migrates twice, round-trips a snapshot and keeps hourly peaks', async () => {
    const db = Database.connect(url!);
    try {
      await db.migrate();
      await db.migrate();
      const store = new ServerStore('/nonexistent', 86_400_000);
      store.applySteamList([
        { ip: '1.2.3.4', queryPort: 27016, gamePort: 2302, steamId: '1', name: 'Test', map: 'enoch', players: 7, maxPlayers: 60, version: '1.30', keywords: ['battleye'], secure: true },
      ]);
      store.recordMods('1.2.3.4:2302', [{ workshopId: '1559212036', name: 'CF' }], false);
      await db.saveSnapshot('test-game', store.snapshot());
      await db.saveSnapshot('test-game', store.snapshot());

      const restored = new ServerStore('/nonexistent', 86_400_000);
      restored.restore(await db.loadSnapshot('test-game'));
      expect(restored.getPublic('1.2.3.4:2302')).toMatchObject({ players: 7, modIds: ['1559212036'] });
      expect(await db.loadSnapshot('missing-game')).toBeNull();

      const at = new Date('2026-01-01T10:15:00Z');
      await db.recordStats('test-game', { servers: 10, populated: 5, players: 100 }, at);
      await db.recordStats('test-game', { servers: 9, populated: 6, players: 80 }, new Date('2026-01-01T10:45:00Z'));
      const pool = (db as unknown as { db: { query: (q: string) => Promise<{ rows: any[] }> } }).db;
      const { rows } = await pool.query("SELECT servers, populated, players FROM hourly_stats WHERE game = 'test-game'");
      expect(rows).toEqual([{ servers: 10, populated: 6, players: 100 }]);
      await db.pruneStats(1);
      expect((await pool.query("SELECT count(*)::int AS n FROM hourly_stats WHERE game = 'test-game'")).rows[0].n).toBe(0);
      await pool.query("DELETE FROM snapshots WHERE game = 'test-game'");
    } finally {
      await db.close();
    }
  });
});

describe('Database migrations', () => {
  it('rolls back a failing migration', async () => {
    const seen: string[] = [];
    const fake = {
      query: async (text: string) => {
        seen.push(text.trim().split(/\s+/)[0]!);
        if (text.includes('CREATE TABLE IF NOT EXISTS snapshots')) throw new Error('boom');
        return { rows: [] };
      },
    };
    await expect(new Database(fake).migrate()).rejects.toThrow('boom');
    expect(seen).toEqual(['CREATE', 'SELECT', 'BEGIN', 'CREATE', 'ROLLBACK']);
  });
});
