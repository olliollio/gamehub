import { t } from '../lib/i18n';
export interface SortState<K extends string> {
  key: K;
  desc: boolean;
}

/** Next sort state after clicking a column: same column flips, a new column starts ascending (or descending for numbers). */
export function nextSort<K extends string>(current: SortState<K>, key: K, descFirst = false): SortState<K> {
  return current.key === key ? { key, desc: !current.desc } : { key, desc: descFirst };
}

/**
 * The up/down arrow pair every sortable column in GameHub uses (same look as the server list):
 * both arrows faint when the column is not sorted, the active direction highlighted.
 */
export function SortArrows({ active, desc }: { active: boolean; desc: boolean }) {
  return (
    <span className="flex flex-col text-[9px] leading-[8px]" aria-hidden="true">
      <span className={active && !desc ? 'text-accent' : 'opacity-40'}>▲</span>
      <span className={active && desc ? 'text-accent' : 'opacity-40'}>▼</span>
    </span>
  );
}

/** Clickable table header cell with the up/down arrows. */
export function SortHeader({
  label,
  active,
  desc,
  onClick,
  className = 'px-3 py-2',
  align = 'left',
}: {
  label: string;
  active: boolean;
  desc: boolean;
  onClick: () => void;
  className?: string;
  align?: 'left' | 'right';
}) {
  return (
    <th className={`${className} font-normal`} aria-sort={active ? (desc ? 'descending' : 'ascending') : 'none'}>
      <button
        type="button"
        onClick={onClick}
        title={t('Sort by {column}', { column: label })}
        className={`inline-flex items-center gap-1.5 whitespace-nowrap uppercase tracking-wide hover:text-ink ${align === 'right' ? 'w-full justify-end' : ''} ${active ? 'text-ink' : ''}`}
      >
        {label}
        <SortArrows active={active} desc={desc} />
      </button>
    </th>
  );
}
