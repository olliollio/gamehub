import type { ReactNode } from 'react';
import { Skull } from 'lucide-react';
import { Dropdown } from './Dropdown';
import { locale, msg, t } from '../lib/i18n';

/*
 * PvE / PvP filter, the same in every game (Olli, 2026-12-21): one dropdown with the skull,
 * choices in this order, no extra PvE/PvP chips. "PvPvE" only where the server list knows it.
 */
export type PvpChoice = 'any' | 'pvp' | 'pve' | 'pvpve';

const CHOICES: Array<[PvpChoice, string]> = [
  ['any', msg('PvE + PvP')],
  ['pvp', msg('PvP')],
  ['pve', msg('PvE')],
  ['pvpve', msg('PvPvE')],
];

/** Text of a choice, for the active-filter chip. */
export const pvpChoiceLabel = (v: PvpChoice): string => t(CHOICES.find(([k]) => k === v)?.[1] ?? v);

export function PvpDropdown<V extends PvpChoice>({
  value,
  onChange,
  withPvpve = false,
  counts,
  footer,
}: {
  value: V;
  onChange: (v: V) => void;
  /** Offer "PvPvE" (PvP in some areas or at some times). */
  withPvpve?: boolean;
  /** Servers per choice, shown on the right. */
  counts?: Partial<Record<PvpChoice, number>>;
  footer?: ReactNode;
}) {
  const options = CHOICES.filter(([k]) => withPvpve || k !== 'pvpve').map(([k, label]) => ({
    value: k as V,
    label: t(label),
    meta: k !== 'any' && counts?.[k] != null ? counts[k].toLocaleString(locale()) : undefined,
  }));
  return <Dropdown label={t('PvE or PvP')} icon={Skull} className="min-w-40 max-w-72" value={value} onChange={onChange} options={options} footer={footer} />;
}
