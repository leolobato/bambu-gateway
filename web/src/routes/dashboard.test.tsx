import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { getAms } from '@/lib/api/ams';
import { listPrinters } from '@/lib/api/printers';
import { PrinterProvider } from '@/lib/printer-context';
import DashboardRoute from './dashboard';

vi.mock('@/lib/api/printers', () => ({ listPrinters: vi.fn() }));
vi.mock('@/lib/api/ams', () => ({ getAms: vi.fn() }));
vi.mock('@/lib/api/slice-jobs', () => ({ listSliceJobs: async () => [] }));

test('keeps printer and progress visible during an AMS failure and allows retry', async () => {
  vi.mocked(listPrinters).mockResolvedValue({
    printers: [{
      id: 'p1', name: 'Workshop', machine_model: 'GM020', online: true, state: 'printing',
      stg_cur: 0, stage_name: null, stage_category: null, speed_level: 2, active_tray: null,
      temperatures: { nozzle_temp: 210, nozzle_target: 220, bed_temp: 60, bed_target: 60 },
      job: {
        file_name: 'model.3mf', progress: 46, remaining_minutes: 80, current_layer: 2, total_layers: 5,
      },
      hms_codes: [], print_error: 0, error_message: null, camera: null,
    }],
  });
  vi.mocked(getAms).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
    printer_id: 'p1', trays: [], units: [], vt_tray: null,
    auto_refill_enabled: null, auto_refill_supported: null,
  });
  const user = userEvent.setup();
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <PrinterProvider><DashboardRoute /></PrinterProvider>
    </QueryClientProvider>,
  );

  expect(await screen.findByRole('alert')).toHaveTextContent('AMS status unavailable');
  expect(screen.getByText('Workshop')).toBeVisible();
  expect(screen.getByText('1h 20m left')).toBeVisible();
  expect(screen.getByRole('progressbar', { name: 'Print progress' })).toHaveAttribute('aria-valuenow', '46');
  const file = screen.getByRole('button', { name: 'model.3mf' });
  await user.click(file);
  expect(file).toHaveAttribute('aria-expanded', 'true');
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  expect(getAms).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});
