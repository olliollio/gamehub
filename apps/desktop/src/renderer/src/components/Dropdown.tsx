import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, LayoutGroup, MotionConfig, motion, type Transition } from 'motion/react';
import { Check, ChevronDown, X, type LucideIcon } from 'lucide-react';
import { t } from '../lib/i18n';

/*
 * Building blocks for every dropdown in the app: a button that opens it, a menu that folds out
 * with a little spring, and items with a highlight that glides to the one under the pointer or
 * keyboard. Colours, corners and shadow are theme tokens (--color-dropdown-*, --radius-dropdown*,
 * --shadow-dropdown in styles.css); only the feel of the motion lives here.
 */

const FOLD: Transition = { type: 'spring', stiffness: 520, damping: 34, mass: 0.7 };
const GLIDE: Transition = { type: 'spring', stiffness: 600, damping: 42 };

/** Open state of one dropdown; closes on a click outside `root`. */
export function useDropdown(root: RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      // The open menu is drawn outside `root` (on top of the page), so clicks in it count as inside.
      const inMenu = target instanceof Element && target.closest('[data-dropdown-panel]');
      if (!root.current?.contains(target) && !inMenu) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, root]);
  return [open, setOpen] as const;
}

export function DropdownTrigger({
  open,
  onToggle,
  icon: Icon,
  label,
  highlighted = false,
  className = '',
  title,
  onKeyDown,
  onClear,
  clearTitle = t('Clear'),
}: {
  open: boolean;
  onToggle: () => void;
  icon?: LucideIcon;
  label: ReactNode;
  /** A non-default value is chosen: the button shows it in the accent colour. */
  highlighted?: boolean;
  className?: string;
  title?: string;
  onKeyDown?: (e: KeyboardEvent) => void;
  /** Shows an × in place of the arrow that resets the value. */
  onClear?: () => void;
  clearTitle?: string;
}) {
  const button = (
    <button
      type="button"
      onClick={onToggle}
      onKeyDown={onKeyDown}
      title={title}
      aria-haspopup="listbox"
      aria-expanded={open}
      className={`flex items-center gap-2 cut-button border px-2.5 py-filter-y text-left text-sm outline-none transition-colors focus-visible:border-accent ${
        open ? 'border-box-line bg-dropdown-trigger-open' : 'border-box-line bg-dropdown-trigger hover:bg-dropdown-trigger-open'
      } ${highlighted ? 'text-ink' : 'text-ink/90'} ${className}`}
    >
      {Icon && <Icon className={`size-4 shrink-0 ${highlighted ? 'text-dropdown-selected' : 'text-muted'}`} aria-hidden />}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {onClear ? (
        <span className="size-4 shrink-0" />
      ) : (
        <motion.span className="flex shrink-0 text-muted" animate={{ rotate: open ? 180 : 0 }} transition={GLIDE}>
          <ChevronDown className="size-4" aria-hidden />
        </motion.span>
      )}
    </button>
  );
  if (!onClear) return button;
  return (
    <div className="relative">
      {button}
      <button
        type="button"
        onClick={onClear}
        title={clearTitle}
        aria-label={clearTitle}
        className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-dropdown-highlight hover:text-ink"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

/**
 * The menu that folds out under the trigger. Put it next to the trigger inside a `relative` box.
 * It is drawn on top of the whole page (a portal with fixed position), so no list, card or
 * folding panel can cover or clip it; it follows the trigger when the page scrolls or resizes.
 */
export function DropdownPanel({
  open,
  align = 'left',
  className = '',
  onKeyDown,
  children,
}: {
  open: boolean;
  align?: 'left' | 'right';
  className?: string;
  onKeyDown?: (e: KeyboardEvent) => void;
  children: ReactNode;
}) {
  const group = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number; minWidth: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const box = anchor.current?.parentElement;
    if (!box) return;
    const place = () => {
      const r = box.getBoundingClientRect();
      // At least as wide as the trigger, otherwise as wide as the content (or the width the caller sets).
      // Not min-w-full: the panel is fixed on the page, so 100 % would mean the whole window.
      const minWidth = r.width;
      setPos(align === 'left' ? { top: r.bottom + 8, left: r.left, minWidth } : { top: r.bottom + 8, right: window.innerWidth - r.right, minWidth });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, align]);

  return (
    <>
      <span ref={anchor} hidden />
      {createPortal(
        <MotionConfig reducedMotion="user">
          <AnimatePresence>
            {open && pos && (
              <motion.div
                data-dropdown-panel=""
                initial={{ opacity: 0, scale: 0.95, y: -6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: -4, transition: { duration: 0.12 } }}
                transition={FOLD}
                style={{ ...pos, transformOrigin: align === 'left' ? 'top left' : 'top right' }}
                onKeyDown={onKeyDown}
                className={`fixed z-[90] overflow-hidden cut-box border border-box-line bg-dropdown shadow-(--shadow-dropdown) ${className}`}
              >
                <LayoutGroup id={group}>{children}</LayoutGroup>
              </motion.div>
            )}
          </AnimatePresence>
        </MotionConfig>,
        document.body,
      )}
    </>
  );
}

/** One choice. `active` is the item under the pointer or keyboard; the highlight glides to it. */
export function DropdownItem({
  label,
  icon: Icon,
  meta,
  selected = false,
  active = false,
  onSelect,
  onPoint,
  index,
  layout = false,
}: {
  label: ReactNode;
  icon?: LucideIcon;
  /** Small text on the right, e.g. a server count. */
  meta?: ReactNode;
  selected?: boolean;
  active?: boolean;
  onSelect: () => void;
  onPoint: () => void;
  /** Used to scroll the keyboard-picked item into view. */
  index?: number;
  /** The row slides to its new place when the list is re-ordered (e.g. ticked items move to the top). */
  layout?: boolean;
}) {
  return (
    <motion.li layout={layout ? 'position' : undefined} transition={GLIDE} data-index={index} role="option" aria-selected={selected}>
      <button
        type="button"
        tabIndex={-1}
        onMouseMove={active ? undefined : onPoint}
        onClick={onSelect}
        className={`relative flex w-full items-center gap-2.5 cut-button px-2.5 py-2 text-left text-sm outline-none ${selected ? 'text-dropdown-selected' : active ? 'text-ink' : 'text-ink/80'}`}
      >
        {/* The highlight glides across other items: -z-10 keeps it under every text (the panel is the stacking context). */}
        {active && <motion.span layoutId="dropdown-highlight" transition={GLIDE} className="absolute inset-0 -z-10 cut-button bg-dropdown-highlight" aria-hidden />}
        {Icon && <Icon className={`relative size-4 shrink-0 ${selected ? '' : 'text-muted'}`} aria-hidden />}
        <span className="relative min-w-0 flex-1 truncate">{label}</span>
        {meta !== undefined && <span className="relative shrink-0 pl-3 text-xs text-muted tabular-nums">{meta}</span>}
        {/* The tick keeps its slot in plain lists (labels line up); next to a count it only shows when picked, so counts sit flush right. */}
        {(selected || meta === undefined) && <Check className={`relative size-4 shrink-0 ${selected ? '' : 'invisible'}`} aria-hidden />}
      </button>
    </motion.li>
  );
}

export function DropdownSeparator() {
  return <li role="separator" className="mx-2.5 my-1.5 border-t border-dropdown-line" />;
}

export function DropdownHeading({ children }: { children: ReactNode }) {
  return <li className="px-2.5 pt-2.5 pb-1 text-[11px] uppercase tracking-wide text-muted">{children}</li>;
}

/** Search box at the top of a long dropdown. */
export function DropdownSearch({ inputRef, value, onChange, placeholder }: { inputRef: RefObject<HTMLInputElement | null>; value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="border-b border-dropdown-line p-2">
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full cut-button border border-line bg-field px-2.5 py-1.5 text-sm text-ink outline-none placeholder:text-muted/60 focus:border-accent"
      />
    </div>
  );
}

/** Arrow keys, Enter and Escape for a list of `count` items. */
export function listKeys(e: KeyboardEvent, count: number, setActive: (f: (i: number) => number) => void, onEnter: () => void, onClose: () => void) {
  if (e.key === 'Escape') {
    e.preventDefault();
    onClose();
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    setActive((i) => Math.min(i + 1, count - 1));
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    setActive((i) => Math.max(i - 1, 0));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    onEnter();
  }
}

export interface DropdownOption<V extends string> {
  value: V;
  label: string;
  icon?: LucideIcon;
  /** Small text on the right, e.g. how many servers this choice leaves. */
  meta?: string;
  /** Heading over this choice and the ones after it. */
  heading?: string;
}

/**
 * Replacement for a plain <select>. The first option is the "no filter" choice and is set apart
 * from the rest by a line, like the reference design.
 */
export function Dropdown<V extends string>({
  value,
  onChange,
  options,
  icon,
  label,
  className = 'w-36',
  align = 'left',
  footer,
}: {
  value: V;
  onChange: (v: V) => void;
  options: Array<DropdownOption<V>>;
  /** Icon in the button that says what this dropdown filters. */
  icon?: LucideIcon;
  /** Accessible name of the button. */
  label: string;
  className?: string;
  align?: 'left' | 'right';
  /** Small print under the options (a source credit, say). */
  footer?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useDropdown(root);
  const current = Math.max(0, options.findIndex((o) => o.value === value));
  const [active, setActive] = useState(current);

  useEffect(() => {
    if (open) {
      setActive(current);
      // The menu mounts in this render; focus it once it is in the page, so the arrow keys work.
      requestAnimationFrame(() => list.current?.focus());
    }
    // Only when it opens: start on the chosen item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Long menus scroll: keep the highlighted row visible while moving with the arrow keys.
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const pick = (v: V) => {
    onChange(v);
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      setOpen(true);
    }
  };

  return (
    <div ref={root} className="relative">
      <DropdownTrigger
        open={open}
        onToggle={() => setOpen((o) => !o)}
        onKeyDown={onKeyDown}
        icon={icon}
        label={options[current]?.label ?? value}
        highlighted={current > 0}
        title={label}
        className={className}
      />
      <DropdownPanel
        open={open}
        align={align}
        onKeyDown={(e) => listKeys(e, options.length, setActive, () => options[active] && pick(options[active]!.value), () => setOpen(false))}
      >
        <ul ref={list} tabIndex={-1} role="listbox" aria-label={label} className="max-h-[70vh] overflow-y-auto p-1.5 outline-none" onMouseLeave={() => setActive(-1)}>
          {options.map((o, i) => (
            <OptionRow key={o.value} first={i === 0} hasRest={options.length > 1} heading={o.heading}>
              <DropdownItem index={i} label={o.label} icon={o.icon} meta={o.meta} selected={o.value === value} active={i === active} onPoint={() => setActive(i)} onSelect={() => pick(o.value)} />
            </OptionRow>
          ))}
        </ul>
        {footer && <div className="border-t border-line/60 px-3 py-2 font-ui text-[10px] text-muted">{footer}</div>}
      </DropdownPanel>
    </div>
  );
}

function OptionRow({ first, hasRest, heading, children }: { first: boolean; hasRest: boolean; heading?: string; children: ReactNode }) {
  return (
    <>
      {heading && <DropdownHeading>{heading}</DropdownHeading>}
      {children}
      {first && hasRest && <DropdownSeparator />}
    </>
  );
}
