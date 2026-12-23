import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ChevronDown, Globe } from 'lucide-react';
import { LANGUAGES, language, setLanguage, t } from '../lib/i18n';
import { DropdownItem, DropdownPanel, listKeys, useDropdown } from './Dropdown';

/**
 * Top bar, far right (Olli, 2026-12-07): a globe with the current language's short form ("EN"),
 * opening the list of languages, each in its own name. Picking one switches the whole interface.
 */
export function LanguagePicker() {
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useDropdown(root);
  const current = language();
  const index = Math.max(0, LANGUAGES.findIndex((l) => l.code === current.code));
  const [active, setActive] = useState(index);

  useEffect(() => {
    if (!open) return;
    setActive(index);
    list.current?.focus();
    // Only when it opens: start on the current language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pick = (code: string) => {
    setOpen(false);
    setLanguage(code);
  };

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        title={t('Language')}
        aria-label={`${t('Language')}: ${current.name}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`flex h-10 items-center gap-2 cut-button px-3 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
          open ? 'bg-panel-2 text-ink' : 'bg-panel text-muted hover:bg-panel-2 hover:text-ink'
        }`}
      >
        <Globe className="size-4" strokeWidth={2} aria-hidden />
        <span className="font-mono text-[13px] text-ink">{current.short}</span>
        <motion.span className="flex" animate={{ rotate: open ? 180 : 0 }} transition={{ type: 'spring', stiffness: 600, damping: 42 }}>
          <ChevronDown className="size-3.5" aria-hidden />
        </motion.span>
      </button>
      <DropdownPanel
        open={open}
        align="right"
        className="w-52"
        onKeyDown={(e) => listKeys(e, LANGUAGES.length, setActive, () => LANGUAGES[active] && pick(LANGUAGES[active]!.code), () => setOpen(false))}
      >
        <ul ref={list} tabIndex={-1} role="listbox" aria-label={t('Language')} className="p-1.5 outline-none" onMouseLeave={() => setActive(-1)}>
          {LANGUAGES.map((l, i) => (
            <DropdownItem
              key={l.code}
              label={l.name}
              meta={<span className="font-mono">{l.short}</span>}
              selected={l.code === current.code}
              active={i === active}
              onPoint={() => setActive(i)}
              onSelect={() => pick(l.code)}
            />
          ))}
        </ul>
      </DropdownPanel>
    </div>
  );
}
