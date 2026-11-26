import { useEffect, useMemo, useState } from 'react';
import type { InstalledModsReport } from '../../../shared/ipc';
import { api, formatBytes, formatDate } from '../lib/api';
import { Badge, Button, Card, Input, Notice, Spinner } from '../components/ui';

export function ModsPage() {
  const [report, setReport] = useState<InstalledModsReport | null>(null);
  const [filter, setFilter] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    setReport(null);
    setReport(await api.listInstalledMods());
  }

  useEffect(() => {
    void load();
  }, []);

  const visible = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const mods = report?.mods ?? [];
    return f ? mods.filter((m) => (m.name ?? '').toLowerCase().includes(f) || m.workshopId.includes(f)) : mods;
  }, [report, filter]);

  const outdated = report?.mods.filter((m) => m.status === 'outdated') ?? [];

  async function updateAll() {
    const result = await api.downloadMods(outdated.map((m) => m.workshopId));
    setMessage(result.ok ? 'Updates were queued in Steam. They finish in the background.' : result.error);
  }

  return (
    <div className="flex h-full flex-col gap-4 p-5">
      <div className="flex items-center gap-3">
        <h1 className="text-lg font-semibold">Installed mods</h1>
        {report && (
          <span className="text-sm text-muted">
            {report.mods.length} mods · {formatBytes(report.totalSize)}
          </span>
        )}
        <div className="flex-1" />
        <Input placeholder="Filter by name or id" value={filter} onChange={(e) => setFilter(e.target.value)} className="max-w-64" />
        {outdated.length > 0 && (
          <Button variant="primary" onClick={updateAll}>
            Update {outdated.length} mod(s)
          </Button>
        )}
        <Button variant="ghost" onClick={load}>
          Rescan
        </Button>
      </div>
      {report?.updateCheckFailed && <Notice>The Steam Workshop could not be reached, so update states are unknown.</Notice>}
      {message && <Notice tone="good">{message}</Notice>}

      <Card className="min-h-0 flex-1 overflow-y-auto">
        {!report ? (
          <div className="flex items-center gap-2 p-5 text-muted">
            <Spinner /> Scanning Steam libraries…
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-panel text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-5 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Workshop id</th>
                <th className="px-3 py-2 font-medium">Size</th>
                <th className="px-3 py-2 font-medium">Updated</th>
                <th className="px-5 py-2 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((m) => (
                <tr key={m.workshopId} className="border-t border-line/60 hover:bg-panel-2">
                  <td className="px-5 py-2">
                    <button type="button" className="text-left hover:text-accent" onClick={() => api.openWorkshopPage(m.workshopId)}>
                      {m.name ?? <span className="text-muted">Unnamed mod</span>}
                    </button>
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-muted">{m.workshopId}</td>
                  <td className="px-3 py-2 text-muted">{formatBytes(m.size)}</td>
                  <td className="px-3 py-2 text-muted">{formatDate(m.timeUpdated)}</td>
                  <td className="px-5 py-2 text-right">
                    {m.status === 'outdated' ? <Badge tone="warn">Update available</Badge> : m.status === 'unknown' ? <Badge>Unknown</Badge> : <Badge tone="good">Up to date</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
