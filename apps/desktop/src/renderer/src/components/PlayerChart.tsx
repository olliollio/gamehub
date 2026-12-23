import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ChevronRight } from 'lucide-react';
import type { GameId, PlayerHistory } from '../../../shared/ipc';
import { api } from '../lib/api';
import { locale, msg, t } from '../lib/i18n';
import { PLAYER_RANGES, checkSeries, daySeries, playerSummary, scaleTop, timeAxis, type PlayerRange } from '../lib/player-history';
import { getPlayerChart, setPlayerChart } from '../lib/prefs';

const RANGE_LABEL: Record<PlayerRange, string> = { '24h': msg('24 h'), '7d': msg('7 days'), '30d': msg('30 days') };

/** Plot: room for the scale's top number, the plot itself, the time labels below. */
const TOP = 14;
const PLOT = 64;
const BASE = TOP + PLOT;
const HEIGHT = BASE + 16;

type State = { status: 'loading' } | { status: 'none' } | { status: 'failed'; error: string } | { status: 'ready'; history: PlayerHistory };

/**
 * Players on this server over time, in the server details of every game LauncherDB keeps a history
 * for: 24 hours and 7 days as a line, 30 days as each day's peak. Folds in like the note.
 */
export function PlayerChart({ game, listId }: { game: GameId; listId: number }) {
  const [prefs, setPrefs] = useState(getPlayerChart);
  const [state, setState] = useState<State>({ status: 'loading' });
  const { open, range } = prefs;

  function change(patch: Partial<typeof prefs>) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    setPlayerChart(next);
  }

  // Folded in: nothing is asked for until it is opened.
  useEffect(() => {
    if (!open) return;
    let stale = false;
    setState({ status: 'loading' });
    api.getPlayerHistory(game, listId).then(
      (r) => {
        if (stale) return;
        if (!r.ok) setState({ status: 'failed', error: r.error });
        else setState(r.value?.points.length ? { status: 'ready', history: r.value } : { status: 'none' });
      },
      () => !stale && setState({ status: 'failed', error: msg('Player history is not available right now.') }),
    );
    return () => {
      stale = true;
    };
  }, [game, listId, open]);

  const history = state.status === 'ready' ? state.history : null;
  const summary = history && playerSummary(history);

  return (
    <section className="border-b border-line px-5 py-3.5" aria-label={t('Players over time')}>
      <div className="flex min-h-6 items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => change({ open: !open })}
          className="flex flex-1 items-center gap-2 text-xs tracking-wide text-muted uppercase hover:text-ink"
        >
          <ChevronRight className={`size-4 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />
          {t('Players over time')}
        </button>
        {open && (
          <div role="group" aria-label={t('Time range')} className="flex gap-1">
            {PLAYER_RANGES.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={range === r}
                onClick={() => change({ range: r })}
                className={`rounded px-1.5 py-0.5 font-ui text-[11px] whitespace-nowrap transition-colors ${range === r ? 'bg-chip-on text-chip-text-on' : 'text-muted hover:text-ink'}`}
              >
                {t(RANGE_LABEL[r])}
              </button>
            ))}
          </div>
        )}
      </div>
      {open && (
        <div className="mt-2">
          {/* Same height while loading and without numbers, so the mod list below does not jump. */}
          <div style={{ height: HEIGHT }}>
            {history ? (
              <Plot history={history} range={range} />
            ) : (
              <p className="flex h-full items-center justify-center text-center text-xs text-muted">
                {state.status === 'none' ? t('No player history for this server yet.') : state.status === 'failed' ? t(state.error) : null}
              </p>
            )}
          </div>
          <dl className="mt-2 flex min-h-4 flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-muted">
            {summary && (
              <>
                <Stat label={t('Peak 24 h')} value={summary.peakDay} />
                <Stat label={t('Average 7 days')} value={summary.averageWeek} />
                <Stat label={t('Peak 7 days')} value={summary.peakWeek} />
              </>
            )}
          </dl>
        </div>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="flex gap-1.5 whitespace-nowrap">
      <dt>{label}</dt>
      <dd className="text-ink">{value === null ? '–' : value.toLocaleString(locale())}</dd>
    </div>
  );
}

/** One place the pointer or the arrow keys can stop at. */
interface Stop {
  x: number;
  /** Null: nothing to mark there (no answer, no numbers for the day). */
  y: number | null;
  value: string;
  when: string;
}

function Plot({ history, range }: { history: PlayerHistory; range: PlayerRange }) {
  const box = useRef<HTMLDivElement>(null);
  const hatch = useId();
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => setAt(null), [range, history]);

  const view = useMemo(() => (width === 0 ? null : range === '30d' ? dayView(history, width) : checkView(history, range, width)), [history, range, width]);
  const stop = view && at !== null ? view.stops[at] : undefined;

  function point(e: PointerEvent) {
    if (!view?.stops.length) return;
    const x = e.clientX - box.current!.getBoundingClientRect().left;
    let nearest = 0;
    view.stops.forEach((s, i) => {
      if (Math.abs(s.x - x) < Math.abs(view.stops[nearest]!.x - x)) nearest = i;
    });
    setAt(nearest);
  }

  function step(e: KeyboardEvent) {
    const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!by || !view?.stops.length) return;
    e.preventDefault();
    const end = view.stops.length - 1;
    setAt(at === null ? end : Math.min(end, Math.max(0, at + by)));
  }

  return (
    <div
      ref={box}
      role="group"
      tabIndex={0}
      aria-label={t('Players over time')}
      onPointerMove={point}
      onPointerDown={point}
      onPointerLeave={() => setAt(null)}
      onKeyDown={step}
      onBlur={() => setAt(null)}
      className="relative h-full rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-accent"
    >
      {view && (
        <svg width={width} height={HEIGHT} className="block" aria-hidden>
          <defs>
            <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="1" height="6" className="fill-line" />
            </pattern>
          </defs>
          <line x1={0} x2={width} y1={TOP + 0.5} y2={TOP + 0.5} className="stroke-line" />
          <line x1={0} x2={width} y1={BASE + 0.5} y2={BASE + 0.5} className="stroke-line" />
          {view.grid.map((x) => (
            <line key={x} x1={x} x2={x} y1={TOP} y2={BASE} className="stroke-line/60" />
          ))}
          <text x={0} y={TOP - 4} className="fill-muted font-mono text-[10px]">
            {view.top.toLocaleString(locale())}
          </text>
          {view.missing > 0 && (
            <>
              <rect x={0} y={TOP + 1} width={view.missing} height={PLOT - 1} fill={`url(#${hatch})`}>
                <title>{t('Collecting data')}</title>
              </rect>
              {view.missing > 110 && (
                <text
                  x={view.missing / 2}
                  y={TOP + PLOT / 2 + 4}
                  textAnchor="middle"
                  strokeWidth={6}
                  strokeLinejoin="round"
                  className="fill-muted stroke-panel text-[11px] [paint-order:stroke]"
                >
                  {t('Collecting data')}
                </text>
              )}
            </>
          )}
          {view.areas.map((d, i) => (
            <path key={i} d={d} className="fill-accent/10" />
          ))}
          {view.lines.map((d, i) => (
            <path key={i} d={d} fill="none" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round" className="stroke-accent" />
          ))}
          {view.bridges.map((d, i) => (
            <path key={i} d={d} fill="none" strokeWidth={1.25} strokeDasharray="3 4" className="stroke-accent/60" />
          ))}
          {view.bars.map((b, i) => (
            <path key={i} d={b} className={at === null || at === i ? 'fill-accent' : 'fill-accent/50'} />
          ))}
          {view.labels.map((l) => (
            <text key={l.x} x={l.x} y={HEIGHT - 3} textAnchor={l.anchor} className="fill-muted font-mono text-[10px]">
              {l.text}
            </text>
          ))}
          {stop && range !== '30d' && (
            <>
              <line x1={stop.x} x2={stop.x} y1={TOP} y2={BASE} className="stroke-muted" />
              {stop.y !== null && <circle cx={stop.x} cy={stop.y} r={4} strokeWidth={2} className="fill-accent stroke-panel" />}
            </>
          )}
        </svg>
      )}
      {stop && (
        <div
          role="status"
          // Beside the pointer, on the side with more room.
          style={stop.x > width / 2 ? { right: width - stop.x + 10 } : { left: stop.x + 10 }}
          className="pointer-events-none absolute top-0 z-10 rounded-md bg-ink px-2 py-1 text-xs whitespace-nowrap text-bg shadow-lg"
        >
          <div className="font-semibold">{stop.value}</div>
          <div className="opacity-75">{stop.when}</div>
        </div>
      )}
    </div>
  );
}

interface View {
  /** Value of the upper line. */
  top: number;
  /** Width at the start for which nothing was recorded yet. */
  missing: number;
  /** Upright lines at round times. */
  grid: number[];
  areas: string[];
  lines: string[];
  /** Dashed, over the time without numbers. */
  bridges: string[];
  /** One per stop (30 days). */
  bars: string[];
  labels: { x: number; text: string; anchor: 'start' | 'middle' | 'end' }[];
  stops: Stop[];
}

/** Stops in a stretch without checks, about as dense as the checks themselves. */
const UNSEEN_STEP = 2 * 3_600_000;

const moment = (time: number) => new Date(time).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const players = (n: number) => t('{n} players', { n });
const r1 = (n: number) => Math.round(n * 10) / 10;

function checkView(history: PlayerHistory, range: '24h' | '7d', width: number): View | null {
  const s = checkSeries(history.points, range);
  if (!s) return null;
  const top = scaleTop(Math.max(0, ...s.points.filter((p) => p.online).map((p) => p.players)));
  // 5 px at the right keep the last point's marker inside.
  const x = (time: number) => r1(((time - s.from) / (s.to - s.from)) * (width - 5));
  const y = (n: number) => r1(BASE - (n / top) * PLOT);
  const lines = s.runs.map((run) => {
    const d = run.map((p, i) => `${i ? 'L' : 'M'}${x(p.t)} ${y(p.players)}`).join('');
    return run.length === 1 ? `${d}h0.01` : d; // a single check still shows, as a dot
  });
  const areas = s.runs.filter((run) => run.length > 1).map((run) => `${run.map((p, i) => `${i ? 'L' : 'M'}${x(p.t)} ${y(p.players)}`).join('')}L${x(run.at(-1)!.t)} ${BASE}L${x(run[0]!.t)} ${BASE}Z`);
  const axis = timeAxis(s.from, s.to, range);
  const label = (time: number) => new Date(time).toLocaleString(locale(), range === '24h' ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short' });
  return {
    top,
    missing: s.missingUntil === null ? 0 : x(s.missingUntil),
    grid: axis.lines.map(x),
    areas,
    lines,
    bridges: s.bridges.map(([a, b]) => `M${x(a.t)} ${y(a.players)}L${x(b.t)} ${y(b.players)}`),
    bars: [],
    // Close to an edge the text starts or ends there instead of being cut off.
    labels: axis.labels.map(x).map((at, i) => {
      const text = label(axis.labels[i]!);
      return at < 26 ? { x: 0, text, anchor: 'start' } : at > width - 26 ? { x: width, text, anchor: 'end' } : { x: at, text, anchor: 'middle' };
    }),
    stops: [
      ...s.points.map((p) => ({ x: x(p.t), y: p.online ? y(p.players) : null, value: p.online ? players(p.players) : t('No answer'), when: moment(p.t) })),
      // Nothing on record: pointing anywhere in there tells from when until when.
      ...s.unseen.flatMap(({ from, to }) => {
        const n = Math.floor((to - from) / UNSEEN_STEP);
        return Array.from({ length: n - 1 }, (_, i) => ({ x: x(from + ((i + 1) * (to - from)) / n), y: null, value: t('No data'), when: `${moment(from)} – ${moment(to)}` }));
      }),
    ].sort((a, b) => a.x - b.x),
  };
}

function dayView(history: PlayerHistory, width: number): View | null {
  const s = daySeries(history.daily);
  if (!s) return null;
  const top = scaleTop(Math.max(0, ...s.days.map((d) => d.peak ?? 0)));
  const slot = width / s.days.length;
  // The days are UTC days: shown as such, or they would slip by one west of Greenwich.
  const day = (date: string, o: Intl.DateTimeFormatOptions) => new Date(`${date}T00:00:00Z`).toLocaleDateString(locale(), { ...o, timeZone: 'UTC' });
  const label = (i: number) => day(s.days[i]!.date, { day: 'numeric', month: 'short' });
  const last = s.days.length - 1;
  const mid = Math.floor(last / 2);
  return {
    top,
    missing: r1(s.missing * slot),
    grid: [],
    areas: [],
    lines: [],
    bridges: [],
    bars: s.days.map((d, i) => {
      if (!d.peak) return '';
      const left = r1(i * slot + 1);
      const w = r1(slot - 2);
      const h = r1((d.peak / top) * PLOT);
      const r = Math.min(3, w / 2, h);
      return `M${left} ${BASE}v${-(h - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}Z`;
    }),
    labels: [
      { x: 0, text: label(0), anchor: 'start' },
      { x: r1((mid + 0.5) * slot), text: label(mid), anchor: 'middle' },
      { x: width, text: label(last), anchor: 'end' },
    ],
    stops: s.days.map((d, i) => ({
      x: r1((i + 0.5) * slot),
      y: null,
      value: d.peak === null ? (i < s.missing ? t('Collecting data') : t('No data')) : t('Peak {peak} · average {average}', { peak: d.peak, average: Math.round(d.avg ?? 0) }),
      when: day(d.date, { weekday: 'short', day: 'numeric', month: 'short' }),
    })),
  };
}
