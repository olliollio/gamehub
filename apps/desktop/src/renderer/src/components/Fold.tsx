import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { setOpen, useFold, type FoldId } from '../lib/folds';

/** Title of a section that folds in and out, with the arrow in front. */
export function FoldButton({ open, onClick, children }: { open: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-expanded={open} onClick={onClick} className="flex w-full items-center gap-2 text-left text-xs tracking-wide text-muted uppercase hover:text-ink">
      <ChevronRight className={`size-4 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />
      {children}
    </button>
  );
}

/** Section of the server details that folds in and out; GameHub remembers which (lib/folds.ts). */
export function Fold({ id, title, aside, className = '', children }: { id: FoldId; title: string; /** Right of the title while open. */ aside?: ReactNode; className?: string; children: ReactNode }) {
  const open = useFold(id);
  return (
    <section className={className} aria-label={title}>
      <div className="flex min-h-13 items-center gap-2 px-5">
        <FoldButton open={open} onClick={() => setOpen(id, !open)}>
          {title}
        </FoldButton>
        {open && aside}
      </div>
      {open && children}
    </section>
  );
}
