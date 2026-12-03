import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';
import { LayoutGroup, MotionConfig, motion, type TargetAndTransition, type Transition } from 'motion/react';

export interface NavItem<Id extends string> {
  id: Id;
  label: string;
  icon: LucideIcon;
  /** Little move the icon plays when its item becomes active. */
  pop?: TargetAndTransition;
  /** Icon that animates a part of itself (e.g. only the compass needle); gets told whether its item is active. */
  animatedIcon?: ComponentType<{ active: boolean; className?: string; strokeWidth?: number }>;
}

/** Timing of every icon move, including parts that move inside an icon (Olli: all like Settings). */
export const POP_TRANSITION: Transition = { duration: 0.45, ease: 'easeOut' };

/**
 * How the selection moves. Colours and sizes are theme tokens in styles.css (--color-nav-*,
 * --radius-nav, --spacing-nav-*); only the feel of the motion lives here.
 */
const GLIDE: Transition = { type: 'spring', stiffness: 380, damping: 30, mass: 1 };
const PRESS = { scale: 0.96 };
const DEFAULT_POP: TargetAndTransition = { scale: [1, 1.22, 1], rotate: [0, -10, 0] };
const REST: TargetAndTransition = { scale: 1, rotate: 0, y: 0 };

/**
 * Vertical menu: a soft pill glides to the active item, the icon plays a small move, and every
 * press gives a little squeeze. Users who turned off animations in Windows get no motion.
 * `iconOnly`: bare icons without pill (the active one turns green); the name shows as a tooltip
 * on hover or keyboard focus.
 */
export function SideNav<Id extends string>({
  items,
  active,
  onSelect,
  iconOnly = false,
}: {
  items: Array<NavItem<Id>>;
  active: Id;
  onSelect: (id: Id) => void;
  iconOnly?: boolean;
}) {
  return (
    <MotionConfig reducedMotion="user">
      <LayoutGroup id="side-nav">
        <ul className={`flex flex-col ${iconOnly ? '' : 'gap-nav-gap px-3'}`}>
          {items.map((item) => {
            const isActive = item.id === active;
            const Icon = item.icon;
            return (
              <li key={item.id}>
                <motion.button
                  type="button"
                  onClick={() => onSelect(item.id)}
                  aria-label={iconOnly ? item.label : undefined}
                  whileTap={PRESS}
                  aria-current={isActive ? 'page' : undefined}
                  className={`group relative flex items-center text-left text-sm outline-none ${
                    iconOnly ? 'size-nav-tile justify-center' : 'w-full rounded-nav gap-3 px-nav-item-x py-nav-item-y'
                  } transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${isActive ? 'text-nav-text-active' : 'text-nav-text hover:text-nav-text-active'}`}
                >
                  {/* The pill travels across the other items, so it sits below every icon and label (z-0 vs z-10). */}
                  {isActive && !iconOnly && (
                    <motion.span
                      layoutId="side-nav-indicator"
                      transition={GLIDE}
                      className="absolute inset-0 z-0 rounded-nav border border-nav-indicator-line bg-nav-indicator"
                      aria-hidden
                    />
                  )}
                  <motion.span
                    className={`relative z-10 flex shrink-0 transition-colors ${isActive ? 'text-nav-icon-active' : ''}`}
                    initial={false}
                    animate={isActive ? (item.pop ?? DEFAULT_POP) : REST}
                    transition={POP_TRANSITION}
                  >
                    {item.animatedIcon ? (
                      <item.animatedIcon active={isActive} className={iconOnly ? 'size-nav-icon-lg' : 'size-nav-icon'} strokeWidth={iconOnly ? 1.75 : 2} />
                    ) : (
                      <Icon className={iconOnly ? 'size-nav-icon-lg' : 'size-nav-icon'} strokeWidth={iconOnly ? 1.75 : 2} aria-hidden />
                    )}
                  </motion.span>
                  {iconOnly ? (
                    <span
                      className="pointer-events-none absolute top-1/2 left-[calc(50%+var(--spacing-nav-icon-lg)/2+0.625rem)] z-50 -translate-x-1 -translate-y-1/2 rounded-md bg-panel-2 px-2.5 py-1.5 font-ui text-[11px] tracking-wider whitespace-nowrap text-ink uppercase opacity-0 shadow-(--shadow-dropdown) transition-[opacity,translate] duration-150 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100"
                      aria-hidden
                    >
                      {item.label}
                    </span>
                  ) : (
                    <span className="relative z-10">{item.label}</span>
                  )}
                </motion.button>
              </li>
            );
          })}
        </ul>
      </LayoutGroup>
    </MotionConfig>
  );
}
