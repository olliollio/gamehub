import { useId, type CSSProperties } from 'react';
import './BrandLogo.css';

/*
 * GameHub logo in the top bar: the mark and the GAMEHUB wordmark (paths, Oxanium, HUB in accent),
 * same artwork and start animation as the website nav (website/src/components/Lockup.astro).
 * In the app the two are set apart (Olli, 2026-12-07): the mark sits centred over the sidebar icons,
 * the wordmark starts on the line of the main column (search field, tabs). GameBar.tsx passes the sizes.
 *
 * Start animation, once when the window opens (about 2.6 s): the ring is cut into six segments
 * through a mask, the mark slides from the middle of the whole logo to its place, the letters rise.
 * Then it stands still, so nothing animates while DayZ runs. Reduced motion shows the finished
 * logo at once (BrandLogo.css). Colours come only from the theme (ink + accent, BrandLogo.css), for dark
 * and light mode; the paths carry no fills of their own. The one exception is the reveal mask: its white
 * and black are not colours on screen but "show" and "cut" (#fff / #000).
 */
const markMarkup = (uid: string) =>
  `<defs><mask id="${uid}-m" maskUnits="userSpaceOnUse" x="-150" y="-150" width="300" height="300"><rect x="-150" y="-150" width="300" height="300" fill="#fff"/><g class="gh-cut" fill="#000" stroke="#000" stroke-width="31.6" stroke-linejoin="miter"><path d="M283.246,0.000L236.423,81.100L142.777,81.100L95.954,0.000L142.777,-81.100L236.423,-81.100Z"/><path d="M188.446,164.198L141.623,245.298L47.977,245.298L1.154,164.198L47.977,83.098L141.623,83.098Z"/><path d="M-1.154,164.198L-47.977,245.298L-141.623,245.298L-188.446,164.198L-141.623,83.098L-47.977,83.098Z"/><path d="M-95.954,0.000L-142.777,81.100L-236.423,81.100L-283.246,0.000L-236.423,-81.100L-142.777,-81.100Z"/><path d="M-1.154,-164.198L-47.977,-83.098L-141.623,-83.098L-188.446,-164.198L-141.623,-245.298L-47.977,-245.298Z"/><path d="M188.446,-164.198L141.623,-83.098L47.977,-83.098L1.154,-164.198L47.977,-245.298L141.623,-245.298Z"/></g></mask><clipPath id="${uid}-w"><path class="gh-wedge" d="M0,0L150.00,-259.81L300,0Z"/></clipPath></defs><g transform="translate(96.461 99.614)"><g mask="url(#${uid}-m)"><path class="gh-ring" d="M115.020,0.000L57.510,99.610L-57.510,99.610L-115.020,0.000L-57.510,-99.610L57.510,-99.610ZM82.688,0.000L41.344,71.610L-41.344,71.610L-82.688,0.000L-41.344,-71.610L41.344,-71.610Z" fill-rule="evenodd"/><path class="gh-ring gh-acc" d="M115.020,0.000L57.510,99.610L-57.510,99.610L-115.020,0.000L-57.510,-99.610L57.510,-99.610ZM82.688,0.000L41.344,71.610L-41.344,71.610L-82.688,0.000L-41.344,-71.610L41.344,-71.610Z" fill-rule="evenodd" clip-path="url(#${uid}-w)"/></g></g><g transform="matrix(1,0,0,1,-250.992479,-2162.944343)"><g class="gh-core"><g transform="matrix(0,0.560512,-0.560512,0,449.006151,1761.445571)"><path d="M894.026,92.028L971.234,136.603L971.234,225.755L894.026,270.331L816.819,225.755L816.819,136.603L894.026,92.028Z"/></g></g></g>`;

const wordMarkup = `<g transform="matrix(1,0,0,1,-250.992479,-2162.944343)"><g transform="translate(30 0)"><g class="gh-word" transform="matrix(1.44799,0,0,1.44799,-1141.98518,1622.38193)"><g class="gh-ltr" style="--i:0"><g transform="matrix(86.628358,0,0,86.628358,1112.873693,472)"><path d="M0.068,-0.176L0.068,-0.514C0.068,-0.631 0.127,-0.69 0.244,-0.69L0.526,-0.69L0.604,-0.63L0.604,-0.533L0.253,-0.533C0.246,-0.533 0.242,-0.529 0.242,-0.522L0.242,-0.168C0.242,-0.161 0.246,-0.157 0.253,-0.157L0.45,-0.157L0.45,-0.273L0.337,-0.273L0.337,-0.43L0.624,-0.43L0.624,-0L0.244,-0C0.127,-0 0.068,-0.059 0.068,-0.176Z"/></g></g><g class="gh-ltr" style="--i:1"><g transform="matrix(86.628358,0,0,86.628358,1171.954233,472)"><path d="M0.017,-0.032L0.212,-0.69L0.472,-0.69L0.667,-0.032L0.646,-0L0.5,-0L0.466,-0.123L0.218,-0.123L0.184,-0L0.038,-0L0.017,-0.032ZM0.264,-0.28L0.42,-0.28L0.348,-0.533L0.336,-0.533L0.264,-0.28Z"/></g></g><g class="gh-ltr" style="--i:2"><g transform="matrix(86.628358,0,0,86.628358,1231.20803,472)"><path d="M0.078,-0L0.078,-0.69L0.28,-0.69L0.456,-0.314L0.632,-0.69L0.834,-0.69L0.834,-0L0.66,-0L0.66,-0.372L0.526,-0.085L0.386,-0.085L0.252,-0.372L0.252,-0L0.078,-0Z"/></g></g><g class="gh-ltr" style="--i:3"><g transform="matrix(86.628358,0,0,86.628358,1310.213092,472)"><path d="M0.078,-0L0.078,-0.69L0.561,-0.69L0.561,-0.533L0.252,-0.533L0.252,-0.43L0.531,-0.43L0.531,-0.273L0.252,-0.273L0.252,-0.157L0.561,-0.157L0.561,-0L0.078,-0Z"/></g></g><g class="gh-ltr gh-acc" style="--i:4"><g transform="matrix(86.628358,0,0,86.628358,1363.143019,472)"><path d="M0.078,-0L0.078,-0.69L0.252,-0.69L0.252,-0.43L0.46,-0.43L0.46,-0.69L0.634,-0.69L0.634,-0L0.46,-0L0.46,-0.273L0.252,-0.273L0.252,-0L0.078,-0Z"/></g></g><g class="gh-ltr gh-acc" style="--i:5"><g transform="matrix(86.628358,0,0,86.628358,1424.82241,472)"><path d="M0.072,-0.176L0.072,-0.69L0.246,-0.69L0.246,-0.168C0.246,-0.161 0.25,-0.157 0.257,-0.157L0.443,-0.157C0.45,-0.157 0.454,-0.161 0.454,-0.168L0.454,-0.69L0.628,-0.69L0.628,-0.176C0.628,-0.059 0.569,-0 0.452,-0L0.248,-0C0.131,-0 0.072,-0.059 0.072,-0.176Z"/></g></g><g class="gh-ltr gh-acc" style="--i:6"><g transform="matrix(86.628358,0,0,86.628358,1485.46226,472)"><path d="M0.078,-0L0.078,-0.69L0.408,-0.69C0.525,-0.69 0.584,-0.631 0.584,-0.514L0.584,-0.459C0.584,-0.436 0.577,-0.417 0.564,-0.401L0.529,-0.359L0.571,-0.324C0.593,-0.306 0.604,-0.279 0.604,-0.244L0.604,-0.176C0.604,-0.059 0.545,-0 0.428,-0L0.078,-0ZM0.252,-0.157L0.419,-0.157C0.426,-0.157 0.43,-0.161 0.43,-0.168L0.43,-0.262C0.43,-0.269 0.426,-0.273 0.419,-0.273L0.252,-0.273L0.252,-0.157ZM0.252,-0.43L0.399,-0.43C0.406,-0.43 0.41,-0.434 0.41,-0.441L0.41,-0.522C0.41,-0.529 0.406,-0.533 0.399,-0.533L0.252,-0.533L0.252,-0.43Z"/></g></g></g></g></g>`;

/** Width of the mark at this height (the artwork is 193 x 200). */
const markWidth = (height: number) => Math.round((height * 193) / 200);

// The letters span x 257..864 and y 56..143 in the lockup artwork; the viewBox leaves 2 units of air around.
const WORD_BOX = { x: 255, y: 54, w: 611, h: 91 };
const CAP = 86.5;
const wordHeight = (capHeight: number) => Math.round((capHeight * WORD_BOX.h) / CAP);
const wordWidth = (capHeight: number) => Math.round((capHeight * WORD_BOX.w) / CAP);

/** The mark alone; it centres itself in the box it is given. */
export function BrandMark({ height }: { height: number }) {
  // The mask and clip path need ids unique to this instance; React ids contain colons, which url(#…) dislikes.
  const uid = 'gh' + useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg
      className="gh-mark gh-rv gh-reveal"
      viewBox="0 0 193 200"
      width={markWidth(height)}
      height={height}
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: markMarkup(uid) }}
    />
  );
}

/** The GAMEHUB letters; `capHeight` is the height of the capitals in px. */
export function BrandWord({ capHeight }: { capHeight: number }) {
  return (
    <svg
      className="gh-wordmark"
      viewBox={`${WORD_BOX.x} ${WORD_BOX.y} ${WORD_BOX.w} ${WORD_BOX.h}`}
      width={wordWidth(capHeight)}
      height={wordHeight(capHeight)}
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: wordMarkup }}
    />
  );
}

/**
 * Mark and wordmark as one logo. `markBox` is the width of the box the mark is centred in, `gap` the space
 * before the letters (CSS lengths, see GameBar). The start position of the mark, the middle of the whole logo,
 * is worked out in CSS from these (--gh-from in BrandLogo.css), so nothing has to be measured.
 */
export function BrandLogo({ markHeight, capHeight, markBox, gap }: { markHeight: number; capHeight: number; markBox: string; gap: string }) {
  const vars = { '--gh-box': markBox, '--gh-gap': gap, '--gh-word': `${wordWidth(capHeight)}px` } as CSSProperties;
  return (
    <div className="gh-brand flex items-center" style={vars} role="img" aria-label="GameHub">
      <div className="gh-markbox flex justify-center">
        <BrandMark height={markHeight} />
      </div>
      <div className="gh-wordbox">
        <BrandWord capHeight={capHeight} />
      </div>
    </div>
  );
}
