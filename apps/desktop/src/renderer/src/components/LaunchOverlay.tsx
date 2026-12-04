import { useState } from 'react';
import { CloseButton } from './ui';

export type LaunchPhase = 'starting' | 'loading' | 'slow' | 'running' | 'exited';

const TEXT: Record<LaunchPhase, { title: string; detail: string }> = {
  starting: { title: 'Game is starting', detail: 'Steam is starting DayZ with the server’s mods.' },
  loading: { title: 'DayZ is loading', detail: 'DayZ has started. Its window usually appears within 1–2 minutes, then it connects to the server.' },
  slow: { title: 'Still loading', detail: 'This takes longer than usual. If no DayZ window appears, check the taskbar or close this and try again.' },
  running: { title: 'DayZ is open', detail: 'It connects to the server in its own window now. Have fun out there.' },
  exited: { title: 'DayZ closed', detail: 'DayZ ended before its window opened. Try joining again.' },
};

/** Full-window overlay shown while DayZ starts, so a launch never looks like nothing happened. */
export function LaunchOverlay({ phase, serverName, onClose, onCancel }: { phase: LaunchPhase; serverName: string; onClose: () => void; onCancel?: () => Promise<void> }) {
  const [cancelling, setCancelling] = useState(false);
  const text = TEXT[phase];
  const waiting = phase === 'starting' || phase === 'loading' || phase === 'slow';
  return (
    <div role="dialog" aria-modal="true" aria-label={text.title} className="fixed inset-0 z-50 flex items-center justify-center bg-good/25 backdrop-blur-[3px]">
      <CloseButton onClick={onClose} size="lg" className="absolute top-4 right-4" />
      <div className="w-[440px] rounded-xl border border-good/50 bg-bg/85 p-8 text-center shadow-2xl">
        <div className={`text-2xl font-semibold tracking-wide ${phase === 'exited' ? 'text-warn' : 'text-good'}`}>{text.title}</div>
        <div className="mt-2 truncate text-sm text-ink" title={serverName}>
          {serverName}
        </div>
        <div className="mt-6 h-1.5 overflow-hidden rounded-full bg-good/20">
          {waiting ? <div className="launch-bar h-full w-1/3 rounded-full bg-good" /> : phase === 'running' && <div className="h-full w-full bg-good" />}
        </div>
        <p className="mt-5 text-sm text-muted">{text.detail}</p>
        {onCancel && waiting && (
          <button
            type="button"
            disabled={cancelling}
            onClick={async () => {
              setCancelling(true);
              await onCancel();
            }}
            title="Ends the DayZ that is loading. Your mods stay installed."
            className="mt-5 rounded-md px-3.5 py-2 font-ui text-[13px] text-muted transition hover:bg-bg/60 hover:text-ink disabled:opacity-50"
          >
            {cancelling ? 'Cancelling…' : 'Cancel start'}
          </button>
        )}
      </div>
    </div>
  );
}
