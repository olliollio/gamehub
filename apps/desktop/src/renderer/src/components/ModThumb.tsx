import { useState } from 'react';
import { useModPreview } from '../lib/mod-previews';
import { PuzzleUpright } from './icons';

/** A mod's Workshop image as a small rounded square; a puzzle piece when it has none. */
export function ModThumb({ workshopId, size = 40 }: { workshopId: string; size?: number }) {
  const url = useModPreview(workshopId);
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);
  return (
    <span className="flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-panel-2" style={{ width: size, height: size }} aria-hidden>
      {url && !broken ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setBroken(true)}
          className={`size-full object-cover transition-opacity duration-300 ease-out motion-reduce:transition-none ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      ) : (
        url !== undefined && <PuzzleUpright className="text-muted/40" style={{ width: size * 0.5, height: size * 0.5 }} strokeWidth={1.75} />
      )}
    </span>
  );
}
