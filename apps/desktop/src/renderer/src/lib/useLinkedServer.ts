import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';
import type { BrowseServer } from '../../../shared/ipc';

/**
 * The server a link opened ("Join with GameHub", a "slot is free" notice) stands at the top of the
 * list, whatever the sort and filters say, so the list and the details column show the same server.
 * It keeps that place while the user clicks through the list, and returns to its own one with a
 * change in `resetOn` (search, filters, tab, sort). A new `list` alone does not count as a change.
 */
export function useLinkedServer(resetOn: DependencyList, list: unknown) {
  const [linked, setLinked] = useState<{ address: string } | null>(null);
  /** The link itself switches to the "All servers" tab: that change must not take the server away again. */
  const fresh = useRef(false);
  const seenList = useRef(list);
  useEffect(() => {
    if (!fresh.current && seenList.current === list) setLinked(null);
  }, resetOn); // eslint-disable-line react-hooks/exhaustive-deps -- the caller names what resets it
  useEffect(() => {
    seenList.current = list;
  }, [list]);
  useEffect(() => {
    fresh.current = false;
  }, [linked]);
  const link = useCallback((address: string) => {
    fresh.current = true;
    setLinked({ address });
  }, []);
  return { linked, link };
}

/** `rows` with the linked server first, also when search or filters hide it. Not in `all` (unlisted): unchanged. */
export function linkedFirst(rows: BrowseServer[], all: BrowseServer[], linked: { address: string } | null): BrowseServer[] {
  const server = linked && all.find((s) => s.address === linked.address);
  return server ? [server, ...rows.filter((s) => s !== server)] : rows;
}
