import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ChevronRight,
  Download,
  Ellipsis,
  FileDown,
  Info,
  Loader2,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Progress, progressPercent } from '@/components/ui/progress';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { PrintEstimationCard } from '@/components/print/print-estimation-card';
import { hasPrintEstimate } from '@/lib/print-estimate';
import {
  cancelSliceJob,
  clearSliceJobs,
  deleteSliceJob,
  listSliceJobs,
  sliceJobInputUrl,
  sliceJobOutputUrl,
  sliceJobThumbnailUrl,
} from '@/lib/api/slice-jobs';
import { listPrinters } from '@/lib/api/printers';
import type { SliceJob, SliceJobStatus } from '@/lib/api/types';
import { cn } from '@/lib/utils';

const TERMINAL_STATUSES: SliceJobStatus[] = [
  'ready',
  'failed',
  'cancelled',
];

function isTerminal(status: SliceJobStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

const STATUS_LABEL: Record<SliceJobStatus, string> = {
  ready: 'Ready',
  queued: 'Queued',
  slicing: 'Slicing',
  uploading: 'Uploading',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const STATUS_CLASSES: Record<SliceJobStatus, string> = {
  ready: 'bg-success/15 text-success border border-success/40',
  queued: 'bg-bg-1 text-text-1 border border-line',
  slicing: 'bg-accent/15 text-accent border border-accent/40',
  uploading: 'bg-accent/15 text-accent border border-accent/40',
  failed: 'bg-danger/15 text-danger border border-danger/40',
  cancelled: 'bg-bg-1 text-text-1/70 border border-line line-through',
};

function formatRelativeTime(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function SliceJobsList() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // Collapsed by default. A project (filename bucket) is expanded only when
  // its filename appears in this set; toggle via the section header.
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(
    () => new Set(),
  );

  const jobsQuery = useQuery({
    queryKey: ['slice-jobs'],
    queryFn: listSliceJobs,
    retry: false,
    // Poll fast while there's work in flight, slow when everything is settled.
    refetchInterval: (q) => {
      const data = q.state.data;
      if (!data || data.some((j) => !isTerminal(j.status))) return 2000;
      return 30_000;
    },
  });

  // Resolve printer ids → names so rows can show "Printer A" instead of a
  // serial.
  const printersQuery = useQuery({
    queryKey: ['printers'],
    queryFn: listPrinters,
    refetchInterval: 4_000,
  });

  const printerNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of printersQuery.data?.printers ?? []) {
      map.set(p.id, p.name || p.id);
    }
    return map;
  }, [printersQuery.data]);

  const cancelMut = useMutation({
    mutationFn: (jobId: string) => cancelSliceJob(jobId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['slice-jobs'] }),
    onError: (e: Error) => toast.error(`Couldn't cancel job: ${e.message}`),
  });

  const deleteMut = useMutation({
    mutationFn: (jobId: string) => deleteSliceJob(jobId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['slice-jobs'] }),
    onError: (e: Error) => toast.error(`Couldn't delete job: ${e.message}`),
  });

  const clearMut = useMutation({
    mutationFn: () => clearSliceJobs(),
    onSuccess: (jobs) => {
      toast.success(`Cleared ${jobs.length} job${jobs.length === 1 ? '' : 's'}`);
      queryClient.invalidateQueries({ queryKey: ['slice-jobs'] });
    },
    onError: (e: Error) => toast.error(`Couldn't clear jobs: ${e.message}`),
  });

  const clearFailedMut = useMutation({
    mutationFn: () => clearSliceJobs(['failed']),
    onSuccess: (jobs) => {
      toast.success(`Cleared ${jobs.length} failed job${jobs.length === 1 ? '' : 's'}`);
      queryClient.invalidateQueries({ queryKey: ['slice-jobs'] });
    },
    onError: (e: Error) => toast.error(`Couldn't clear failed jobs: ${e.message}`),
  });

  // Without cached data each poll goes back to pending. Keep the same
  // alert mounted until a successful response, including during retries.
  const showError = jobsQuery.isError || (jobsQuery.isPending && jobsQuery.errorUpdatedAt > 0);
  const jobs = jobsQuery.data ?? [];
  const sortedJobs = useMemo(
    () =>
      [...jobs].sort(
        (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
      ),
    [jobs],
  );
  const terminalCount = sortedJobs.filter((j) => isTerminal(j.status)).length;
  const failedCount = sortedJobs.filter((j) => j.status === 'failed').length;

  // Bucket jobs by filename so re-slices of the same 3MF land together.
  // `sortedJobs` is already in created_at desc, so the Map preserves
  // newest-project-first order and within each group the newest job is
  // first. Filename collisions across unrelated 3MFs merge — accepted
  // trade-off for not adding a server-side project id.
  const projects = useMemo(() => {
    const map = new Map<string, SliceJob[]>();
    for (const job of sortedJobs) {
      const key = job.filename || '(unnamed)';
      const bucket = map.get(key);
      if (bucket) bucket.push(job);
      else map.set(key, [job]);
    }
    return Array.from(map, ([filename, items]) => ({ filename, jobs: items }));
  }, [sortedJobs]);

  return (
    <Card className="p-4 bg-card border border-line flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-text-0">Slice jobs</h2>
        {terminalCount > 0 && (
          <div className="flex flex-wrap gap-1">
            {failedCount > 0 && (
              <ClearAction
                failedOnly
                count={failedCount}
                disabled={clearFailedMut.isPending || clearMut.isPending || jobsQuery.isError}
                onConfirm={() => clearFailedMut.mutate()}
              />
            )}
            <ClearAction
              count={terminalCount}
              disabled={clearFailedMut.isPending || clearMut.isPending || jobsQuery.isError}
              onConfirm={() => clearMut.mutate()}
            />
          </div>
        )}
      </div>

      {showError && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span role="alert" className="text-sm text-danger">
            {jobsQuery.data ? 'Could not refresh slice jobs.' : 'Could not load slice jobs.'}
          </span>
          <Button
            variant="outline"
            className="min-h-11"
            disabled={jobsQuery.isFetching}
            onClick={() => jobsQuery.refetch()}
          >
            Retry
          </Button>
        </div>
      )}
      {jobsQuery.isLoading && !showError ? (
        <p className="text-[13px] text-text-1">Loading…</p>
      ) : sortedJobs.length === 0 ? (
        !showError && (
          <p className="text-[13px] text-text-1">
            No slice jobs yet.{' '}
            <Link to="/print" className="inline-flex min-h-11 items-center text-accent underline">
              Go to Print
            </Link>
          </p>
        )
      ) : (
        <div className="flex flex-col gap-2">
          {projects.map(({ filename, jobs: projectJobs }) => {
            const active = projectJobs.filter((job) => !isTerminal(job.status)).length;
            const failed = projectJobs.filter((job) => job.status === 'failed').length;
            const isExpanded = expandedProjects.has(filename);
            const toggle = () => {
              setExpandedProjects((prev) => {
                const next = new Set(prev);
                if (next.has(filename)) next.delete(filename);
                else next.add(filename);
                return next;
              });
            };
            // Show the newest available thumbnail across this group's jobs.
            // `projectJobs` is already newest-first (created_at desc) from the
            // sort in `sortedJobs`.
            const thumbnailJob = projectJobs.find((j) => j.has_thumbnail);
            const thumbnailUrl = thumbnailJob
              ? sliceJobThumbnailUrl(thumbnailJob.job_id)
              : null;
            return (
              <section
                key={filename}
                className="flex flex-col rounded-lg border border-line bg-surface-0"
              >
                <button
                  type="button"
                  onClick={toggle}
                  aria-expanded={isExpanded}
                  className="flex min-h-11 items-center justify-between gap-2 px-3 py-2 text-left hover:bg-bg-1/40 rounded-lg"
                >
                  <span className="flex items-center gap-2 min-w-0 flex-1">
                    {thumbnailUrl && (
                      <img
                        src={thumbnailUrl}
                        alt=""
                        aria-hidden
                        className="h-8 w-8 flex-shrink-0 rounded-md border border-line bg-bg-1 object-contain"
                        loading="lazy"
                      />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-[14px] font-semibold text-text-0">
                        {filename}
                      </span>
                      <span className="flex flex-wrap gap-x-2 text-[12px] text-text-1">
                        <span>{projectJobs.length} {projectJobs.length === 1 ? 'job' : 'jobs'}</span>
                        {active > 0 && <span className="text-accent">{active} active</span>}
                        {failed > 0 && <span className="text-danger">{failed} failed</span>}
                      </span>
                    </span>
                  </span>
                  <ChevronRight
                    className={cn(
                      'h-4 w-4 shrink-0 text-text-1 transition-transform duration-200',
                      isExpanded && 'rotate-90',
                    )}
                    aria-hidden
                  />
                </button>
                {isExpanded && (
                  <ul className="flex flex-col gap-2 px-2 pb-2 pt-1">
                    {projectJobs.map((job) => (
                      <SliceJobRow
                        key={job.job_id}
                        job={job}
                        printerName={
                          job.printer_id ? printerNameById.get(job.printer_id) ?? job.printer_id : null
                        }
                        onCancel={() => cancelMut.mutate(job.job_id)}
                        onDelete={() => deleteMut.mutate(job.job_id)}
                        onPrint={() => navigate(`/print?reprint=${encodeURIComponent(job.job_id)}`)}
                        isCancelling={cancelMut.isPending && cancelMut.variables === job.job_id}
                        isDeleting={deleteMut.isPending && deleteMut.variables === job.job_id}
                      />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function SliceJobRow({
  job,
  printerName,
  onCancel,
  onDelete,
  onPrint,
  isCancelling,
  isDeleting,
}: {
  job: SliceJob;
  printerName: string | null;
  onCancel: () => void;
  onDelete: () => void;
  onPrint: () => void;
  isCancelling: boolean;
  isDeleting: boolean;
}) {
  const [showMore, setShowMore] = useState(false);
  const terminal = isTerminal(job.status);
  const progress = progressPercent(job.progress);
  const hasOutput = (job.output_size ?? 0) > 0;
  const isReprintable =
    job.status === 'failed' || job.status === 'cancelled';
  const canPrint = (job.status === 'ready' || isReprintable) && hasOutput;
  const canDownload = job.status === 'ready';
  const rowBusy = isCancelling || isDeleting;

  const showSummary = hasPrintEstimate(job.estimate);

  return (
    <li className="rounded-lg border border-line bg-surface-0 p-3 flex flex-col gap-2 [overflow-wrap:anywhere]">
      <div className="flex items-start gap-3">
        {job.has_thumbnail && (
          <img
            src={sliceJobThumbnailUrl(job.job_id)}
            alt=""
            aria-hidden
            className="h-10 w-10 sm:h-14 sm:w-14 shrink-0 rounded-md border border-line bg-bg-1 object-contain"
            loading="lazy"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold text-text-0">
            {job.filename || '(unnamed)'}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-[11px] font-semibold',
                STATUS_CLASSES[job.status],
              )}
            >
              {STATUS_LABEL[job.status]}
              {!terminal && progress != null && ` ${progress}%`}
            </span>
            {job.auto_print && (
              <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold bg-bg-1 text-text-1 border border-line">
                Auto-print
              </span>
            )}
          </div>
          <div className="text-[12px] text-text-1 mt-1">
            {[printerName, formatRelativeTime(job.created_at)].filter(Boolean).join(' · ')}
          </div>
        </div>
      </div>
      {job.error && <p className="text-[12px] text-danger">{job.error}</p>}
      {!terminal && (
        <>
          {job.phase && <div className="text-[12px] text-text-1">{job.phase}</div>}
          <Progress
            value={progress}
            aria-label={`Slicing progress for ${job.filename}`}
            className="h-2 bg-bg-1 [&>div]:bg-gradient-to-r [&>div]:from-accent-strong [&>div]:to-accent"
          />
        </>
      )}
      <div className="flex flex-wrap items-center gap-1">
        {canPrint && (
          <Button
            type="button"
            onClick={onPrint}
            disabled={rowBusy}
            aria-label={`Reprint ${job.filename}`}
            className="min-h-11 px-2"
          >
            <Printer aria-hidden />
            Reprint
          </Button>
        )}
        {!terminal && (
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={rowBusy}
            aria-label={`Cancel slice job for ${job.filename}`}
            className="min-h-11 px-2 text-danger"
          >
            {isCancelling ? <Loader2 className="animate-spin" aria-hidden /> : <X aria-hidden />}
            Cancel
          </Button>
        )}
        {showSummary && (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={`Show summary for ${job.filename}`}
                title="Summary"
                className="h-11 w-11 text-text-1"
              >
                <Info aria-hidden />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              aria-label="Print summary"
              collisionPadding={12}
              className="w-[320px] max-w-[calc(100vw-24px)] max-h-[var(--radix-popover-content-available-height)] overflow-auto border-line bg-bg-1 p-0"
            >
              <PrintEstimationCard
                estimate={job.estimate}
                className="border-0 bg-transparent shadow-none p-3"
              />
            </PopoverContent>
          </Popover>
        )}
        <Button
          type="button"
          variant="ghost"
          aria-label={`More actions for ${job.filename}`}
          aria-expanded={showMore}
          className="min-h-11 px-2 ml-auto"
          onClick={() => setShowMore((value) => !value)}
        >
          <Ellipsis className="hidden sm:block" aria-hidden />
          More
        </Button>
      </div>
      {showMore && (
        <div className="flex flex-wrap gap-1 border-t border-line pt-1">
          <Button asChild variant="ghost" className="h-auto min-h-11 whitespace-normal px-2">
            <a
              href={rowBusy ? undefined : sliceJobInputUrl(job.job_id)}
              download
              aria-label={`Download prepared original 3MF for ${job.filename}`}
            >
              <FileDown aria-hidden />
              Download prepared original 3MF
            </a>
          </Button>
          {canDownload && (
            <Button asChild variant="ghost" className="h-auto min-h-11 whitespace-normal px-2">
              <a
                href={rowBusy ? undefined : sliceJobOutputUrl(job.job_id)}
                download
                aria-label={`Download sliced 3MF for ${job.filename}`}
              >
                <Download aria-hidden />
                Download sliced 3MF
              </a>
            </Button>
          )}
          <DeleteAction
            filename={job.filename}
            onConfirm={onDelete}
            disabled={rowBusy}
            isDeleting={isDeleting}
          />
        </div>
      )}
    </li>
  );
}

function ClearAction({
  failedOnly = false,
  count,
  disabled,
  onConfirm,
}: {
  failedOnly?: boolean;
  count: number;
  disabled: boolean;
  onConfirm: () => void;
}) {
  const label = failedOnly ? 'Clear failed' : 'Clear completed';
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          className="min-h-11 px-2 text-text-1 text-[12px] font-semibold"
        >
          {label} ({count})
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{label} jobs ({count})?</AlertDialogTitle>
          <AlertDialogDescription>
            This permanently removes {failedOnly ? 'failed' : 'ready, failed and cancelled'} jobs
            and their files. Active jobs are kept.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">Cancel</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" disabled={disabled} onClick={onConfirm}>
            {label}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeleteAction({
  filename,
  onConfirm,
  disabled,
  isDeleting,
}: {
  filename: string;
  onConfirm: () => void;
  disabled: boolean;
  isDeleting: boolean;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          aria-label={`Delete slice job for ${filename}`}
          title="Delete"
          className="min-h-11 px-2 text-danger"
        >
          {isDeleting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Trash2 className="h-4 w-4" aria-hidden />
          )}
          Delete
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this slice job?</AlertDialogTitle>
          <AlertDialogDescription>
            <span className="font-semibold">{filename}</span> and its sliced 3MF
            will be permanently removed. This can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">Cancel</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" onClick={onConfirm}>Delete</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
