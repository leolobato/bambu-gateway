import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Lightbulb, Loader2 } from 'lucide-react';
import type { PrinterStatus } from '@/lib/api/types';
import { setChamberLight } from '@/lib/api/printer-commands';
import { cn } from '@/lib/utils';

type Action = {
  target: boolean;
  phase: 'sending' | 'waiting' | 'unconfirmed' | 'failed' | 'timeout';
};

function describe(action: Action | null, reported: boolean | null) {
  if (!action) return reported === null ? 'State unknown' : reported ? 'On' : 'Off';
  const target = action.target ? 'on' : 'off';
  switch (action.phase) {
    case 'sending': return `Sending ${target}…`;
    case 'waiting': return `Sent ${target}. Waiting for printer…`;
    case 'unconfirmed': return `Sent ${target}. No confirmation. Check the light.`;
    case 'timeout': return 'Request timed out. Check the light before retrying.';
    case 'failed': return 'Request failed. Check the light before retrying.';
  }
}

export function ChamberLightToggle({ printer }: { printer: PrinterStatus }) {
  const light = printer.camera?.chamber_light;
  const reported = printer.online ? light?.on ?? null : null;
  const [action, setAction] = useState<Action | null>(null);
  const request = useRef<AbortController | null>(null);
  const qc = useQueryClient();
  const matchesReport = action?.target === reported;
  const pending = action?.phase === 'sending' || action?.phase === 'waiting';

  useEffect(() => () => request.current?.abort(), []);

  // A successful POST only means the command was sent. Keep polling at the
  // camera page's normal cadence and accept late light reports after timeout.
  useEffect(() => {
    if (!action || action.phase === 'sending') return;
    if (matchesReport) {
      setAction(null);
    } else if (action.phase === 'waiting') {
      const timer = window.setTimeout(() => {
        setAction({ ...action, phase: 'unconfirmed' });
      }, 10_000);
      return () => window.clearTimeout(timer);
    }
  }, [action, matchesReport]);

  async function send(target: boolean) {
    if (request.current || pending || !printer.online || reported === target) return;
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    setAction({ target, phase: 'sending' });
    try {
      await setChamberLight(printer.id, target, controller.signal);
      setAction({ target, phase: 'waiting' });
    } catch {
      setAction({ target, phase: controller.signal.aborted ? 'timeout' : 'failed' });
    } finally {
      window.clearTimeout(timer);
      request.current = null;
      void qc.invalidateQueries({ queryKey: ['printers'] });
    }
  }

  if (!light?.supported) return null;

  const busyTarget = printer.online && pending ? action.target : null;
  const announceOnly = printer.online && (pending || (!action && reported !== null));

  return (
    <div role="group" aria-label="Chamber light"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-1 p-3">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <Lightbulb className={cn('h-5 w-5', reported && 'fill-current text-accent')} aria-hidden />
        Chamber light
      </div>
      <div className="flex gap-2">
        {[true, false].map((target) => (
          <button
            key={String(target)}
            type="button"
            aria-label={`Turn chamber light ${target ? 'on' : 'off'}`}
            aria-pressed={reported === null ? undefined : reported === target}
            aria-busy={busyTarget === target}
            disabled={!printer.online || pending || reported === target}
            onClick={() => void send(target)}
            className={cn(
              'inline-flex h-11 min-w-14 items-center justify-center rounded-lg border text-sm font-semibold disabled:cursor-not-allowed',
              reported === target
                ? 'border-accent bg-accent/10 text-accent'
                : 'border-border text-text-0 hover:text-white disabled:opacity-60',
            )}
          >
            {busyTarget === target
              ? <Loader2 className="h-4 w-4 motion-safe:animate-spin text-accent" aria-hidden />
              : target ? 'On' : 'Off'}
          </button>
        ))}
      </div>
      <p role="status" className={announceOnly ? 'sr-only' : 'w-full text-sm text-text-1'}>
        {printer.online ? describe(action, reported) : 'Printer offline'}
      </p>
    </div>
  );
}
