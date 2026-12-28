/**
 * Small filled play triangle (7 x 8 px) beside the time until a server is playable. Takes the
 * text colour around it. The bigger play buttons use the lucide icon.
 */
export function PlayMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 7 8" width="7" height="8" className={`shrink-0 ${className}`} fill="currentColor" aria-hidden>
      <path d="M0 0 7 4 0 8Z" />
    </svg>
  );
}
