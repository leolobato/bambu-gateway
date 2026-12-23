import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';
import { clearSliceJobs, deleteSliceJob, listSliceJobs } from '@/lib/api/slice-jobs';
import type { SliceJob } from '@/lib/api/types';
import { SliceJobsList } from './slice-jobs-list';

vi.mock('@/lib/api/printers', () => ({ listPrinters: async () => ({ printers: [] }) }));
vi.mock('@/lib/api/slice-jobs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/slice-jobs')>()),
  clearSliceJobs: vi.fn(async () => []),
  deleteSliceJob: vi.fn(),
  listSliceJobs: vi.fn(),
}));

const ready: SliceJob = {
  job_id: 'job/1', filename: 'model.3mf', printer_id: 'printer-1', status: 'ready',
  progress: 100, phase: null, auto_print: false, has_thumbnail: true, printed: false,
  created_at: '2026-01-01', updated_at: '2026-01-01', estimate: null,
  settings_transfer: null, output_size: 10, error: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listSliceJobs).mockResolvedValue([
    ready,
    { ...ready, job_id: '2', status: 'failed', error: 'Slice failed', output_size: null },
    { ...ready, job_id: '3', status: 'slicing', progress: 46, has_thumbnail: false },
  ]);
});

function PrintDestination() {
  return <p>{useLocation().search}</p>;
}

function renderJobs() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<SliceJobsList />} />
          <Route path="/print" element={<PrintDestination />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

test('identifies active and failed work and preserves the reprint destination', async () => {
  const user = renderJobs();
  await user.click(await screen.findByRole('button', { name: /model.3mf.*1 active.*1 failed/ }));
  expect(screen.getByText('Ready')).toBeVisible();
  expect(screen.getByText('Slice failed')).toBeVisible();
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '46');
  const row = within(screen.getAllByRole('listitem')[0]);
  expect(row.queryByRole('link')).toBeNull();
  await user.click(row.getByRole('button', { name: /More actions/ }));
  expect(row.getByRole('link', { name: /prepared original/ })).toHaveAttribute('href', '/api/slice-jobs/job%2F1/input');
  expect(row.getByRole('link', { name: /sliced 3MF/ })).toHaveAttribute('href', '/api/slice-jobs/job%2F1/output');
  await user.click(row.getByRole('button', { name: /Delete slice job/ }));
  await user.click(within(screen.getByRole('alertdialog')).getByText('Cancel'));
  expect(deleteSliceJob).not.toHaveBeenCalled();
  await user.click(row.getByRole('button', { name: /Reprint/ }));
  expect(screen.getByText('?reprint=job%2F1')).toBeVisible();
});

test('counts only terminal jobs and confirms cleanup before clearing failed jobs', async () => {
  const user = renderJobs();
  await user.click(await screen.findByRole('button', { name: 'Clear completed (2)' }));
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(clearSliceJobs).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Clear failed (1)' }));
  await user.click(screen.getByRole('button', { name: 'Clear failed' }));
  await waitFor(() => expect(clearSliceJobs).toHaveBeenCalledWith(['failed']));
});

test('distinguishes a failed request from an empty list and retries', async () => {
  let finishRetry!: (jobs: SliceJob[]) => void;
  const retry = new Promise<SliceJob[]>((resolve) => { finishRetry = resolve; });
  vi.mocked(listSliceJobs).mockRejectedValueOnce(new Error('offline')).mockReturnValue(retry);
  const user = renderJobs();
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Could not load');
  expect(screen.queryByText(/No slice jobs/)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  expect(screen.getByRole('alert')).toBe(alert);
  finishRetry([]);
  expect(await screen.findByRole('link', { name: /Print/ })).toHaveAttribute('href', '/print');
});
