import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, test, vi } from 'vitest';
import { AdvancedSection } from './advanced-section';

const certificate = {
  fingerprint: 'abcd'.repeat(16), issuer: 'CN=Test CA', serial: 'TESTP2S',
  valid_from: '2025-01-01T00:00:00Z', expires_at: '2030-03-01T00:00:00Z',
};

function setup(eligible = true) {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const queries = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const printers = [
    { id: 'A', name: 'JPEG printer', camera: { playback: 'mjpeg' } },
    { id: 'B', name: 'Disabled printer', camera: null },
  ];
  if (eligible) printers.push({ id: 'TESTP2S', name: 'Demo P2S', camera: { playback: 'hls' } });
  queries.setQueryData(['printers'], { printers });
  render(<QueryClientProvider client={queries}><AdvancedSection /></QueryClientProvider>);
  return { user: userEvent.setup(), fetch };
}

afterEach(() => vi.unstubAllGlobals());

test('only eligible cameras offer optional, read-only checks under Advanced', async () => {
  const { user, fetch } = setup();
  expect(screen.getByText('Camera certificates')).not.toBeVisible();
  await user.click(screen.getByText('Advanced'));
  expect(screen.getByText('Demo P2S')).toBeVisible();
  expect(screen.queryByText('JPEG printer')).toBeNull();
  expect(screen.queryByText('Disabled printer')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockResolvedValueOnce(Response.json(certificate));
  await user.click(screen.getByRole('button', { name: 'View certificate' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Bambu certificate verified');
  expect(screen.getByText('TESTP2S')).toBeVisible();
  expect(screen.getByText('CN=Test CA')).toBeVisible();
  expect(screen.getByText('Valid until')).toBeVisible();
  expect(screen.getAllByText('ABCD')).toHaveLength(16);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith('/api/printers/TESTP2S/camera/certificate/inspect',
    expect.objectContaining({ method: 'POST', cache: 'no-store' }));
  expect(screen.getAllByRole('button')).toHaveLength(1);
  fetch.mockResolvedValueOnce(Response.json({ detail: 'Serial mismatch' }, { status: 409 }));
  await user.click(screen.getByRole('button', { name: 'Check again' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Serial mismatch');
  expect(screen.queryByText('Bambu certificate verified')).toBeNull();
  expect(screen.queryByText('SHA-256 fingerprint')).toBeNull();
  expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
});

test('no camera settings for unrelated printers', () => {
  const { fetch } = setup(false);
  expect(screen.queryByText('Advanced')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
