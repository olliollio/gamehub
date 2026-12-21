import { useEffect, useMemo, useState } from 'react';
import type { FriendsView, GameId } from '../../../shared/ipc';
import { api } from './api';

/**
 * Steam friends playing `game` (once turned on in Settings), read from Steam on this PC every half minute,
 * and which listed server each of them is on (`host:port` → names). Used by the Friends tab of every game.
 * Asks only while `active` (the page is on screen); once more when it shows again.
 */
export function useSteamFriends(game: GameId, enabled: boolean, active = true): { friends: FriendsView | null; friendsOn: Map<string, string[]> } {
  const [friends, setFriends] = useState<FriendsView | null>(null);
  useEffect(() => {
    let live = true;
    const pull = () => void api.getFriends(game).then((f) => live && setFriends(f), () => undefined);
    if (!active && friends !== null) return () => void (live = false);
    pull();
    if (!enabled || !active) return () => void (live = false);
    const timer = setInterval(pull, 30_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [game, enabled, active]); // eslint-disable-line react-hooks/exhaustive-deps -- `friends` only says whether a first answer came
  const friendsOn = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const f of friends?.playing ?? []) if (f.server) map.set(f.server, [...(map.get(f.server) ?? []), f.name]);
    return map;
  }, [friends]);
  return { friends, friendsOn };
}
