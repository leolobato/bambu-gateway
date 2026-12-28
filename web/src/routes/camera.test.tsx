import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { PrinterProvider } from '@/lib/printer-context';
import { listPrinters } from '@/lib/api/printers';
import CameraRoute from './camera';

vi.mock('@/components/camera/hls-feed', () => ({
  HlsFeed: ({ printerId }: { printerId: string }) => <div>Playing {printerId}</div>,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

test('the shared browser list never falls back to native printer credentials', async () => {
  const fetch = vi.fn(async () => Response.json({}, { status: 404 }));
  vi.stubGlobal('fetch', fetch);
  await expect(listPrinters()).rejects.toThrow();
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith('/api/web/printers', expect.anything());
});

test('picker switches the feed while light support remains independent', async () => {
  const printers = [
    { id: 'P', name: 'P2S', online: true, camera: {
      transport: 'rtsps', playback: 'hls', unavailable: null,
      chamber_light: { supported: true, on: false },
    } },
    { id: 'A', name: 'A1', online: true, camera: {
      transport: 'tcp_jpeg', playback: 'mjpeg', chamber_light: null,
    } },
  ];
  vi.stubGlobal('fetch', vi.fn(async (path: string) => path === '/api/web/printers'
    ? Response.json({ printers }) : Response.json({ state: 'streaming' })));
  render(<MemoryRouter><QueryClientProvider client={new QueryClient()}>
    <PrinterProvider><CameraRoute /></PrinterProvider>
  </QueryClientProvider></MemoryRouter>);
  expect(await screen.findByText('Playing P')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Turn chamber light on' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Turn chamber light off' })).toBeDisabled();
  fireEvent.click(screen.getByRole('tab', { name: 'A1' }));
  expect(screen.queryByText('Playing P')).toBeNull();
  expect(screen.getByRole('img')).toHaveAttribute('src', expect.stringContaining('/A/camera/stream.mjpg'));
  expect(screen.queryByRole('group', { name: 'Chamber light' })).toBeNull();
});
