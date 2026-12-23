import { useState, type CSSProperties } from 'react';
import { Check } from 'lucide-react';
import { GAMES, GAME_IDS } from '@gamehub/games';
import type { GameId } from '../../../shared/ipc';
import { DEFAULT_ACCENT, accentVars, getAccent, getGameAccent, getTintSurfaces, hueOf, setAccent, setTintSurfaces, type Accent } from '../lib/accent';
import { msg, t } from '../lib/i18n';
import { Card, SwitchRow } from './ui';

/** No red and orange here: they mean "full" and "careful" in the lists. The slider still reaches them. */
const PRESETS: Array<{ accent: Accent; name: string }> = [
  { accent: DEFAULT_ACCENT, name: msg('Green') },
  { accent: 160, name: msg('Mint') },
  { accent: 190, name: msg('Turquoise') },
  { accent: 230, name: msg('Sky blue') },
  { accent: 265, name: msg('Blue') },
  { accent: 300, name: msg('Violet') },
  { accent: 345, name: msg('Pink') },
  { accent: 'gray', name: msg('Gray') },
];

/** Colour fields and a slider for every hue in between. A click or drag shows at once in the whole app. */
function AccentPicker({ value, onChange, game }: { value: Accent; onChange: (accent: Accent) => void; game?: GameId }) {
  const official = value === 'official';
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
      <div role="radiogroup" aria-label={t('Accent color')} className="flex flex-wrap gap-2">
        {PRESETS.map(({ accent, name }) => {
          const on = value === accent;
          return (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={t(name)}
              title={t(name)}
              onClick={() => onChange(accent)}
              style={accentVars(accent) as CSSProperties}
              className={`accent-field flex size-9 hover:brightness-110 items-center justify-center cut-button transition focus-visible:ring-2 focus-visible:ring-ink/70 focus-visible:outline-none`}
            >
              {on && <Check className="size-4.5" strokeWidth={3} aria-hidden />}
            </button>
          );
        })}
        <button
          type="button"
          role="radio"
          aria-checked={official}
          title={game ? GAMES[game].name : t('Every game in its own color')}
          onClick={() => onChange('official')}
          className={`flex h-9 items-center gap-2.5 cut-button px-3 font-ui text-[13px] transition-colors focus-visible:ring-2 focus-visible:ring-ink/70 focus-visible:outline-none ${
            official ? 'bg-chip-on text-chip-text-on' : 'bg-panel-2 text-ink hover:bg-line'
          }`}
        >
          <span className="flex gap-0.5" aria-hidden>
            {(game ? [game] : GAME_IDS).map((id) => (
              <span key={id} style={accentVars('official', id) as CSSProperties} className={`accent-field h-4 ${game ? 'w-4' : 'w-1.5'}`} />
            ))}
          </span>
          {game ? t('Official color') : t('Official game colors')}
          {official && <Check className="size-3.5" strokeWidth={2.5} aria-hidden />}
        </button>
      </div>
      <input
        type="range"
        min={0}
        max={359}
        value={Math.round(hueOf(value, game ?? null))}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={t('Hue')}
        title={t('Hue')}
        className="hue-slider min-w-56 flex-1"
      />
    </div>
  );
}

/** Settings → General: the colour of the whole app and whether surfaces take on a touch of it. */
export function AccentCard() {
  const [accent, setAccentState] = useState(getAccent);
  const [tint, setTint] = useState(getTintSurfaces);
  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="text-sm font-semibold">{t('Accent color')}</h2>
        <p className="mt-1 text-xs text-muted">{t('Colors buttons, marks and charts in all games. Each game can have its own color, in its tab above.')}</p>
      </div>
      <AccentPicker
        value={accent}
        onChange={(v) => {
          setAccent(null, v);
          setAccentState(v);
        }}
      />
      <SwitchRow
        label={t('Tint surfaces')}
        hint={t('Gives backgrounds and text a touch of the accent color. Off: neutral gray.')}
        checked={tint}
        onChange={(on) => {
          setTintSurfaces(on);
          setTint(on);
        }}
      />
    </Card>
  );
}

/** A game's tab: its own colour instead of the one for the whole app. */
export function GameAccentCard({ game }: { game: GameId }) {
  const [accent, setAccentState] = useState(() => getGameAccent(game));
  const change = (v: Accent | null) => {
    setAccent(game, v);
    setAccentState(v);
  };
  return (
    <Card className="space-y-4 p-5">
      <SwitchRow
        label={t('Own accent color for {game}', { game: GAMES[game].name })}
        hint={t('Off: the color from the General tab.')}
        checked={accent !== null}
        onChange={(on) => change(on ? getAccent() : null)}
      />
      {accent !== null && <AccentPicker value={accent} onChange={change} game={game} />}
    </Card>
  );
}
