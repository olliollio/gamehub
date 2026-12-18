import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ExternalLink, Map as MapIcon } from 'lucide-react';
import type { RustMapPreview, RustWorld } from '@gamehub/games';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { Spinner } from './ui';

/**
 * Map picture in the Rust details column (Olli, 2026-12-18). A server that links a picture of its
 * map (`map_image_url`, mostly custom maps) shows that one. A procedural map is defined by size +
 * seed alone, so its picture comes from RustMaps.com, through the GameHub service (which holds the
 * RustMaps key). Custom maps without a picture of their own show nothing.
 */

/** Ready previews by `size/seed`, so switching between servers does not ask again. */
const ready = new Map<string, Extract<RustMapPreview, { state: 'ready' }>>();
const RETRY_MS = 15_000;
const MAX_TRIES = 12;

type Shown = { src: string; full: string; source: 'server' | 'rustmaps'; pageUrl: string | null } | 'generating' | null;

function useMapPicture(world: RustWorld | undefined): Shown {
  const serverPicture = world?.imageUrl ?? null;
  const procedural = !!world && !world.custom && !serverPicture && !!world.seed && !!world.size && world.size >= 1000 && world.size <= 6000;
  const key = procedural ? `${world!.size}/${world!.seed}` : null;
  const [preview, setPreview] = useState<RustMapPreview | null>(() => (key ? (ready.get(key) ?? null) : null));

  useEffect(() => {
    if (!key) return setPreview(null);
    const known = ready.get(key);
    if (known) return setPreview(known);
    setPreview(null);
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const [size, seed] = key.split('/').map(Number) as [number, number];
    const ask = async (tries: number) => {
      const got = await api.getRustMap(size, seed).catch(() => null);
      if (stop) return;
      if (got?.state === 'ready') ready.set(key, got);
      setPreview(got);
      // RustMaps draws a new map in a minute or two: look again until it is there.
      if (got?.state === 'generating' && tries < MAX_TRIES) timer = setTimeout(() => void ask(tries + 1), RETRY_MS);
    };
    void ask(1);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [key]);

  if (serverPicture) return { src: serverPicture, full: serverPicture, source: 'server', pageUrl: null };
  if (preview?.state === 'ready') return { src: preview.imageUrl, full: preview.imageUrl, source: 'rustmaps', pageUrl: preview.pageUrl };
  if (preview?.state === 'generating') return 'generating';
  return null;
}

export function RustMapPicture({ world }: { world: RustWorld | undefined }) {
  const shown = useMapPicture(world);
  const [loaded, setLoaded] = useState(false);
  const [broken, setBroken] = useState(false);
  const [large, setLarge] = useState(false);
  const src = shown && shown !== 'generating' ? shown.src : null;
  useEffect(() => {
    setLoaded(false);
    setBroken(false);
    setLarge(false);
  }, [src]);

  if (!shown || broken) return null;
  if (shown === 'generating') {
    return (
      <div className="px-5 pt-5">
        <div className="flex aspect-square w-full flex-col items-center justify-center gap-3 rounded-lg bg-panel-2 p-6 text-center text-sm text-muted">
          <Spinner />
          {t('RustMaps.com is drawing this map. It shows up here in a minute or two.')}
        </div>
      </div>
    );
  }
  return (
    <div className="px-5 pt-5">
      <button
        type="button"
        onClick={() => setLarge(true)}
        title={t('Show larger')}
        aria-label={t('Show the map larger')}
        className="group relative block aspect-square w-full cursor-zoom-in overflow-hidden rounded-lg bg-panel-2 focus-visible:outline-2 focus-visible:outline-accent"
      >
        {!loaded && <MapIcon className="absolute top-1/2 left-1/2 size-8 -translate-1/2 text-muted/40" aria-hidden />}
        <img
          src={shown.src}
          alt={t('Map')}
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={() => setBroken(true)}
          className={`size-full object-cover transition-[opacity,transform] duration-300 ease-out group-hover:scale-[1.02] motion-reduce:transition-none ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      </button>
      <div className="mt-1.5 flex items-center justify-between gap-3 font-mono text-[11px] text-muted">
        <span>{shown.source === 'server' ? t('Picture from the server') : t('Map from RustMaps.com')}</span>
        {shown.pageUrl && (
          <button type="button" onClick={() => void api.openRustMap(shown.pageUrl!)} className="inline-flex items-center gap-1 hover:text-ink">
            {t('Open on RustMaps')}
            <ExternalLink className="size-3" aria-hidden />
          </button>
        )}
      </div>
      <MapLightbox src={large ? shown.full : null} onClose={() => setLarge(false)} />
    </div>
  );
}

/** The map over the whole window; a click or Esc closes it. */
function MapLightbox({ src, onClose }: { src: string | null; onClose: () => void }) {
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!src) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [src, onClose]);
  return createPortal(
    <AnimatePresence>
      {src && (
        <motion.div
          key="map"
          role="dialog"
          aria-modal="true"
          aria-label={t('Map')}
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0 : 0.18 }}
          className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-scrim/80 p-8"
        >
          <motion.img
            src={src}
            alt={t('Map')}
            draggable={false}
            referrerPolicy="no-referrer"
            initial={{ scale: reduce ? 1 : 0.96 }}
            animate={{ scale: 1 }}
            exit={{ scale: reduce ? 1 : 0.96 }}
            transition={{ duration: reduce ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
          />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
