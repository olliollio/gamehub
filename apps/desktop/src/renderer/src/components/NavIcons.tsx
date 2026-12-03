import { motion } from 'motion/react';
import { POP_TRANSITION } from './SideNav';

/**
 * Lucide's compass, with the needle as its own part: when Browse becomes active only the needle
 * turns half a turn clockwise, the ring stays put.
 */
export function CompassNeedle({ active, className, strokeWidth = 2 }: { active: boolean; className?: string; strokeWidth?: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <circle cx="12" cy="12" r="10" />
      <motion.path
        d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"
        style={{ transformBox: 'view-box', transformOrigin: '12px 12px' }}
        initial={false}
        animate={{ rotate: active ? 180 : 0 }}
        transition={POP_TRANSITION}
      />
    </svg>
  );
}
