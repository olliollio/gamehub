import type { ServerRegion } from '../../../shared/ipc';
import { msg, t } from './i18n';

/** Server regions in the order the region filter lists them (from the server's IP address, see the API's geo.ts). */
export const REGIONS: Array<{ id: ServerRegion; label: string }> = [
  { id: 'eu', label: msg('EU') },
  { id: 'us-east', label: msg('US East') },
  { id: 'us-west', label: msg('US West') },
  { id: 'ru', label: msg('RU/CIS') },
  { id: 'asia', label: msg('Asia') },
  { id: 'oce', label: msg('Australia') },
  { id: 'sa', label: msg('South America') },
  { id: 'af', label: msg('Africa') },
];

export function regionLabel(id: string): string {
  const r = REGIONS.find((x) => x.id === id);
  return r ? t(r.label) : id;
}
