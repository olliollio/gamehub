/** Steam app id of DayZ (the game client). */
export const DAYZ_APP_ID = '221100';

/** Workshop ids are positive integers; Steam currently issues 9–10 digit ids. */
export const WORKSHOP_ID_PATTERN = /^\d{1,20}$/;

export function isWorkshopId(value: unknown): value is string {
  return typeof value === 'string' && WORKSHOP_ID_PATTERN.test(value);
}
