import { useEffect, useMemo, useState } from 'react';
import type { FriendsView, GameId } from '../../../shared/ipc';
import { api } from './api';

/**
 * Steam friends playing `game` (once turned on in Settings), read from Steam on this PC every half minute,
 * and which listed server each of them is on (`host:port` → names). Used by the Friends tab of every game.
 */
export function useSteamFriends(game: GameId, enabled: boolean): { friends: FriendsView | null; friendsOn: Map<string, string[]> } {
  const [friends, setFriends] = useState<FriendsView | null>(null);
  useEffect(() => {
    let live = true;
    const pull = () => void api.getFriends(game).then((f) => live && setFriends(f), () => undefined);
    pull();
    if (!enabled) return () => void (live = false);
    const timer = setInterval(pull, 30_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [game, enabled]);
  const friendsOn = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const f of friends?.playing ?? []) if (f.server) map.set(f.server, [...(map.get(f.server) ?? []), f.name]);
    return map;
  }, [friends]);
  return { friends, friendsOn };
}
