import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { CameraFeed } from './camera-feed';
import type { CameraInfo, PrinterStatus } from '@/lib/api/types';

function renderCamera(camera: CameraInfo | null, online = true) {
  const printer = { id: 'A1', online, state: 'printing', camera } as PrinterStatus;
  const fetch = vi.fn(async () => Response.json({ state: 'idle' }));
  vi.stubGlobal('fetch', fetch);
  render(<MemoryRouter><QueryClientProvider client={new QueryClient()}>
    <CameraFeed printer={printer} />
  </QueryClientProvider></MemoryRouter>);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

test('missing camera retains printer state and dashboard link', () => {
  expect(renderCamera(null)).not.toHaveBeenCalled();
  expect(screen.getByText('printing')).toBeVisible();
  expect(screen.getByRole('link', { name: 'View dashboard' })).toHaveAttribute('href', '/');
  expect(screen.queryByText('Retry')).toBeNull();
});

test('disabled and unsupported feeds have no retry loop', () => {
  expect(renderCamera({ transport: 'rtsps', playback: null, unavailable: 'disabled',
    chamber_light: null })).not.toHaveBeenCalled();
  expect(screen.getByText(/disabled/)).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
});

test('offline P2S cannot start HLS', () => {
  expect(renderCamera({ transport: 'rtsps', playback: 'hls', chamber_light: null }, false))
    .not.toHaveBeenCalled();
  expect(screen.getByText('Printer offline.')).toBeVisible();
});

test('JPEG cameras continue to use only the image and camera status', () => {
  const fetch = renderCamera({ transport: 'tcp_jpeg', playback: 'mjpeg', chamber_light: null });
  expect(screen.getByRole('img')).toHaveAttribute('src', expect.stringContaining('/stream.mjpg?'));
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith('/api/printers/A1/camera/status', expect.anything());
});
