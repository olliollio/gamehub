export interface SortState<K extends string> {
  key: K;
  desc: boolean;
}

/** Next sort state after clicking a column: same column flips, a new column starts ascending (or descending for numbers). */
export function nextSort<K extends string>(current: SortState<K>, key: K, descFirst = false): SortState<K> {
  return current.key === key ? { key, desc: !current.desc } : { key, desc: descFirst };
}

/** Clickable table header cell with an arrow on the active column. */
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
    <th className={`${className} font-medium ${align === 'right' ? 'text-right' : ''}`} aria-sort={active ? (desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" onClick={onClick} className={`uppercase tracking-wide ${active ? 'text-ink' : 'hover:text-ink'}`} title={`Sort by ${label.toLowerCase()}`}>
        {label} <span className={active ? '' : 'opacity-0'}>{desc ? '↓' : '↑'}</span>
      </button>
    </th>
  );
}
