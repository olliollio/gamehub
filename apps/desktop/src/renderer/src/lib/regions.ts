import type { ListSource, ServerRegion } from '../../../shared/ipc';
import { locale, msg, t } from './i18n';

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

/** Credit the IP data's licence asks for wherever regions show (LauncherDB uses IPinfo, the GameHub service DB-IP). */
export function ipDataCredit(source: ListSource | undefined): string {
  return source === 'gamehubdb' ? 'IP address data powered by IPinfo' : 'IP Geolocation by DB-IP';
}

export function regionLabel(id: string): string {
  const r = REGIONS.find((x) => x.id === id);
  return r ? t(r.label) : id;
}

/** Name of a country (ISO code) in the app's language: "Germany", "Deutschland". */
export function countryLabel(code: string): string {
  try {
    return new Intl.DisplayNames([locale()], { type: 'region' }).of(code) ?? code;
  } catch {
    return code; // Not a country code.
  }
}
