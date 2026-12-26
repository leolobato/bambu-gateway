import { useState } from 'react';
import { CheckCircle2, ChevronDown } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Card } from '@/components/ui/card';
import { Progress, progressPercent } from '@/components/ui/progress';
import { StateBadge } from '@/components/state-badge';
import { formatRemaining } from '@/lib/format';
import { listSliceJobs } from '@/lib/api/slice-jobs';
import { findSliceJobThumbnailUrl } from '@/lib/project-thumbnail';
import type { PrinterStatus } from '@/lib/api/types';
import { cn } from '@/lib/utils';

export function HeroCard({ printer }: { printer: PrinterStatus }) {
  // The slice-jobs query is already polled elsewhere (slice-jobs-list, print
  // route). Sharing the cache key keeps this cheap — same data, no extra
  // network when those pages are mounted.
  const sliceJobsQuery = useQuery({
    queryKey: ['slice-jobs'],
    queryFn: listSliceJobs,
    staleTime: 30_000,
  });
  const thumbnailUrl = findSliceJobThumbnailUrl(
    printer.job?.file_name ?? '',
    sliceJobsQuery.data ?? [],
  );

  if (!printer.online) return <OfflineHero printer={printer} />;
  if (printer.state === 'error') return <ErrorHero printer={printer} />;
  if (printer.state === 'printing' || printer.state === 'preparing' || printer.state === 'paused') {
    return <ActiveHero printer={printer} thumbnailUrl={thumbnailUrl} />;
  }
  return <IdleHero printer={printer} thumbnailUrl={thumbnailUrl} />;
}

function ActiveHero({
  printer,
  thumbnailUrl,
}: {
  printer: PrinterStatus;
  thumbnailUrl: string | null;
}) {
  const job = printer.job;
  const progress = progressPercent(job?.progress);
  return (
    <Card className="p-5 bg-card border-border flex flex-col gap-3">
      <PrinterHeading printer={printer} />
      <div className="flex flex-wrap items-center gap-3">
        <div className="text-[40px] sm:text-[48px] font-extrabold tracking-[-0.03em] font-mono tabular-nums text-white leading-none">
          {progress == null ? '—' : `${progress}%`}
        </div>
        <span className="text-sm font-mono tabular-nums text-text-0">
          {formatRemaining(job?.remaining_minutes)} left
        </span>
      </div>
      <Progress
        value={progress}
        aria-label="Print progress"
        className="h-2 bg-bg-1 [&>div]:bg-gradient-to-r [&>div]:from-accent-strong [&>div]:to-accent"
      />
      <div className="flex items-center gap-3">
        {thumbnailUrl && (
          <img
            src={thumbnailUrl}
            alt=""
            className="h-12 w-12 shrink-0 rounded-md border border-line bg-bg-1 object-contain"
            loading="lazy"
          />
        )}
        <div className="min-w-0 max-w-full flex-1 text-sm text-text-1 [overflow-wrap:anywhere]">
          {job?.file_name && <FileName key={job.file_name} name={job.file_name} />}
          {printer.stage_name || (job && job.total_layers > 0 && (
            <span className="font-mono tabular-nums">
              Layer {job.current_layer}/{job.total_layers}
            </span>
          ))}
        </div>
      </div>
    </Card>
  );
}

function PrinterHeading({ printer }: { printer: PrinterStatus }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-semibold text-white [overflow-wrap:anywhere]">{printer.name || printer.id}</span>
      <StateBadge state={printer.online ? printer.state : 'offline'} />
    </div>
  );
}

function FileName({ name }: { name: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <button
      type="button"
      className="flex min-h-11 w-full min-w-0 max-w-full items-center gap-2 text-left text-sm text-text-0"
      aria-expanded={expanded}
      onClick={() => setExpanded((value) => !value)}
      title={name}
    >
      <span className={expanded ? '[overflow-wrap:anywhere]' : 'truncate'}>{name}</span>
      <ChevronDown aria-hidden className={cn('h-4 w-4 shrink-0 text-text-1', expanded && 'rotate-180')} />
    </button>
  );
}

function IdleHero({
  printer,
  thumbnailUrl,
}: {
  printer: PrinterStatus;
  thumbnailUrl: string | null;
}) {
  const lastFile = printer.job?.file_name || '';
  return (
    <Card className="p-5 bg-card border-border flex flex-col gap-4">
      <PrinterHeading printer={printer} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3 text-white">
          <CheckCircle2 className="w-7 h-7 text-success" aria-hidden />
          <div className="text-[28px] font-extrabold tracking-tight">Ready</div>
        </div>
        {thumbnailUrl && (
          <img
            src={thumbnailUrl}
            alt=""
            aria-hidden
            className="h-16 w-16 flex-shrink-0 rounded-md border border-line bg-bg-1 object-contain"
            loading="lazy"
          />
        )}
      </div>
      {lastFile && <FileName key={lastFile} name={`Last: ${lastFile}`} />}
    </Card>
  );
}

function OfflineHero({ printer }: { printer: PrinterStatus }) {
  return (
    <Card className="p-5 bg-card border-border opacity-60 flex flex-col gap-3">
      <PrinterHeading printer={printer} />
      <div className="text-[22px] font-bold text-white">Offline · Check connection</div>
      <div className="text-sm text-text-1">
        <a href="/settings" className="inline-flex min-h-11 items-center text-accent hover:underline">
          Open Settings to verify the printer's IP and access code →
        </a>
      </div>
    </Card>
  );
}

function ErrorHero({ printer }: { printer: PrinterStatus }) {
  const msg = printer.error_message || 'The printer reported an error.';
  return (
    <div className="flex flex-col gap-3">
      <Card className="p-5 bg-card border-border flex flex-col gap-3">
        <PrinterHeading printer={printer} />
        <div className="text-[22px] font-bold text-white">Error</div>
      </Card>
      <Card role="alert" className="p-4 bg-card border border-danger/40 flex items-start gap-3">
        <div className="w-1 self-stretch rounded-full bg-danger" aria-hidden />
        <div className="min-w-0 flex-1 text-sm text-text-0 break-words">{msg}</div>
      </Card>
    </div>
  );
}
