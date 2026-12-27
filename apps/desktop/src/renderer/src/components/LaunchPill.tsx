import { useEffect } from 'react';
import { formatWaitShort } from '../lib/eta';
import { t } from '../lib/i18n';
import { useStreamerMode } from '../lib/streamer-mode';
import { minimiseLaunch, returnLaunch } from '../lib/launch';
import type { Preparing } from '../lib/preparing';
import type { ServerDownload } from '../lib/server-downloads';

/** The shrunk screen comes back this long before the downloads are done. */
const RETURN_SECONDS = 15;

/**
 * The shrunk screen in the top bar, in place of the download button: time until the game starts; a click
 * opens the screen again. It comes back by itself shortly before the downloads are done.
 */
export function LaunchPill({ download, preparing }: { download: ServerDownload; preparing: Preparing | null }) {
  const { address } = download;
  const streamer = useStreamerMode();
  const soon = preparing !== null && preparing.seconds !== null && preparing.seconds <= RETURN_SECONDS && preparing.share > 0;
  useEffect(() => {
    if (soon) returnLaunch(address);
  }, [soon, address]);
  const share = preparing?.share ?? 0;
  const text = preparing && preparing.seconds !== null ? t('Launch in {time}', { time: formatWaitShort(preparing.seconds) }) : t('Preparing launch');
  return (
    <button
      type="button"
      onClick={() => minimiseLaunch(null)}
      title={streamer.name(download.name)}
      className="flex h-10 items-center gap-2.5 cut-button bg-panel-2 px-3 font-mono text-[13px] whitespace-nowrap text-ink tabular-nums transition-colors hover:bg-line focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:outline-none"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="size-5 -rotate-90">
        <circle cx="12" cy="12" r="9.5" fill="none" stroke="var(--color-line)" strokeWidth="4" />
        <circle cx="12" cy="12" r="9.5" fill="none" stroke="var(--color-accent)" strokeWidth="4" pathLength={100} strokeDasharray={`${share * 100} 100`} />
      </svg>
      {text}
    </button>
  );
}
