import { useCallback, useEffect, useState } from 'react';
import type { ProfilesView } from '../../../shared/ipc';
import { api } from '../lib/api';
import { Button, Input, Notice } from './ui';
import { Dropdown } from './Dropdown';
import { t } from '../lib/i18n';

const OTHER = '__other__';

/**
 * Picks the DayZ profile GameHub starts with (`-name=`). The profile name is also the name other
 * players see. Lists the profiles found on this PC, allows a new name, and copies a profile so
 * a new name keeps its keybinds and video settings.
 */
export function ProfileField({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  const [view, setView] = useState<ProfilesView | null>(null);
  const [copyName, setCopyName] = useState('');
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [custom, setCustom] = useState(false);
  /** Offered as the new name: most players want the name their friends already know. */
  const [steamName, setSteamName] = useState<string | null>(null);

  const load = useCallback(async () => setView(await api.listProfiles()), []);
  useEffect(() => {
    void load();
    void api.getSteamName().then(setSteamName, () => undefined);
  }, [load]);

  const profiles = view?.profiles ?? [];
  const known = profiles.find((p) => p.name.toLowerCase() === value.trim().toLowerCase());
  const showCustom = custom || (!!value && !known && !!view);
  const selectValue = showCustom ? OTHER : (known?.name ?? '');
  // The profile a copy starts from: the selected one, else the main profile, else the newest.
  const copySource = known ?? profiles.find((p) => p.location === 'main') ?? profiles[0] ?? null;

  async function copy() {
    if (!copySource) return;
    setCopyError(null);
    const result = await api.cloneProfile(copySource.name, copyName.trim());
    if (!result.ok) return setCopyError(result.error);
    setView(result.value);
    setCopied(copyName.trim());
    onChange(copyName.trim());
    setCustom(false);
    setCopyName('');
  }

  return (
    <div className="space-y-2">
      <span className="text-sm text-muted">{t('DayZ profile and in-game name')}</span>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Dropdown
            label={t('DayZ profile')}
            className="w-full"
            value={selectValue}
            onChange={(v) => {
              if (v === OTHER) {
                setCustom(true);
                onChange('');
              } else {
                setCustom(false);
                onChange(v);
              }
            }}
            options={[
              { value: '', label: t('Let DayZ choose (no -name)') },
              ...profiles.map((p) => ({
                value: p.name,
                label: `${p.name}${p.location === 'main' ? ` ${t('(main profile)')}` : ''}${p.hasKeybinds ? '' : ` ${t('(no own keybinds)')}`}`,
              })),
              { value: OTHER, label: t('Another name…') },
            ]}
          />
        </div>
        <Button className="shrink-0" onClick={() => api.openProfilesFolder()} title={view?.profilesDir}>
          {t('Open folder')}
        </Button>
      </div>

      {showCustom && (
        <Input value={value} maxLength={32} onChange={(e) => onChange(e.target.value)} placeholder={t('New in-game name')} autoFocus />
      )}
      {showCustom && !value.trim() && steamName && <SteamNameButton name={steamName} onUse={onChange} />}
      {showCustom && value.trim() && !known && (
        <Notice>
          {t('DayZ has no profile called "{name}" yet. It creates one with default keybinds and video settings. To keep yours, copy a profile below instead.', { name: value.trim() })}
        </Notice>
      )}
      <p className="text-xs text-muted">{t('Other players see this name. Changing it here is safer than in-game, because DayZ keeps keybinds per profile.')}</p>

      {copySource && (
        <div className="rounded-box border border-box-line bg-panel-2 p-3">
          <div className="text-sm">
            {t('Copy {profile} under a new name', { profile: copySource.name })}
          </div>
          <p className="mb-2 text-xs text-muted">{t('Keeps keybinds, control presets and video settings, then uses the new name in-game.')}</p>
          <div className="flex gap-2">
            <Input value={copyName} maxLength={32} onChange={(e) => setCopyName(e.target.value)} placeholder={t('New in-game name')} />
            <Button className="shrink-0 whitespace-nowrap" onClick={copy} disabled={!copyName.trim()}>
              {t('Copy profile')}
            </Button>
          </div>
          {!copyName.trim() && steamName && !profiles.some((p) => p.name.toLowerCase() === steamName.toLowerCase()) && (
            <SteamNameButton name={steamName} onUse={setCopyName} />
          )}
          {copyError && <p className="mt-2 text-sm text-bad">{t(copyError)}</p>}
          {copied && !copyError && <p className="mt-2 text-sm text-good">{t('Created "{name}". Press Save to start DayZ with it.', { name: copied })}</p>}
        </div>
      )}
    </div>
  );
}

/** Fills a name field with the player's Steam name. */
function SteamNameButton({ name, onUse }: { name: string; onUse: (name: string) => void }) {
  return (
    <button type="button" onClick={() => onUse(name)} className="mt-1.5 text-xs text-accent hover:underline">
      {t('Use your Steam name: {name}', { name })}
    </button>
  );
}
