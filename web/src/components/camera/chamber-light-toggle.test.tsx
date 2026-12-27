import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { PrinterStatus } from '@/lib/api/types';
import { ChamberLightToggle } from './chamber-light-toggle';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(on: boolean | null) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ status: 'ok', confirmed: null }));
  vi.stubGlobal('fetch', fetch);
  const client = new QueryClient();
  function view(value: boolean | null, online = true) {
    const printer = {
      id: 'fixture', online, camera: { chamber_light: { supported: true, on: value } },
    } as PrinterStatus;
    return <QueryClientProvider client={client}>
      <ChamberLightToggle printer={printer} />
    </QueryClientProvider>;
  }
  const { rerender } = render(view(on));
  return {
    fetch,
    report: (value: boolean | null, online = true) => rerender(view(value, online)),
    on: screen.getByRole('button', { name: 'Turn chamber light on' }),
    off: screen.getByRole('button', { name: 'Turn chamber light off' }),
    status: screen.getByRole('status'),
  };
}

test('dispatch does not change the reported state or permit duplicate taps', async () => {
  const light = setup(false);
  expect(light.off).toBeDisabled();
  expect(light.off).toHaveAttribute('aria-pressed', 'true');
  expect(light.status).toHaveClass('sr-only');
  let complete!: (response: Response) => void;
  light.fetch.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  fireEvent.click(light.on);
  fireEvent.click(light.on);
  expect(light.status).toHaveTextContent('Sending on');
  expect(light.status).toHaveClass('sr-only');
  expect(light.on).toHaveAttribute('aria-busy', 'true');
  expect(light.on.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  expect(light.fetch).toHaveBeenCalledOnce();
  await act(async () => complete(Response.json({ confirmed: null })));
  light.report(false);
  fireEvent.click(light.on);
  expect(light.fetch).toHaveBeenCalledOnce();
  expect(light.status).toHaveTextContent('Waiting for printer');
  expect(light.status).toHaveClass('sr-only');
  expect(light.on).toHaveAttribute('aria-busy', 'true');
  expect(light.on.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  expect(light.off).toBeDisabled();
  light.report(true);
  expect(light.status).toHaveTextContent(/^On$/);
  expect(light.status).toHaveClass('sr-only');
  expect(light.on).toHaveAttribute('aria-pressed', 'true');
  expect(light.on).toHaveTextContent(/^On$/);
  expect(light.on.querySelector('svg')).toBeNull();
  expect(light.off).toBeEnabled();
  await act(async () => { fireEvent.click(light.off); });
  light.report(false);
  expect(light.status).toHaveTextContent(/^Off$/);
  expect(light.fetch.mock.calls.map(([url, init]) => [url, JSON.parse(String(init.body))]))
    .toEqual([
      ['/api/printers/fixture/light', { node: 'chamber_light', on: true }],
      ['/api/printers/fixture/light', { node: 'chamber_light', on: false }],
    ]);
});

test('a retained last reading stays selected without confirming the requested change', async () => {
  vi.useFakeTimers();
  const light = setup(true);
  await act(async () => { fireEvent.click(light.off); });
  await act(() => vi.advanceTimersByTimeAsync(6_000));
  light.report(true);
  expect(light.on).toHaveAttribute('aria-pressed', 'true');
  expect(light.off).toHaveAttribute('aria-busy', 'true');
  await act(() => vi.advanceTimersByTimeAsync(4_000));
  expect(light.status).toHaveTextContent('No confirmation');
  expect(light.on).toHaveAttribute('aria-pressed', 'true');
  expect(light.off).toBeEnabled();
  light.report(false);
  expect(light.status).toHaveTextContent(/^Off$/);
  expect(light.off).toHaveAttribute('aria-pressed', 'true');
  expect(light.fetch).toHaveBeenCalledOnce();
});

test('missing reports allow explicit commands, bounded waiting and late confirmation', async () => {
  vi.useFakeTimers();
  const light = setup(null);
  expect(light.status).toHaveTextContent('State unknown');
  expect(light.status).not.toHaveClass('sr-only');
  expect(light.on).toBeEnabled();
  expect(light.off).toBeEnabled();
  await act(async () => { fireEvent.click(light.off); });
  expect(light.status).toHaveTextContent('Sent off');
  expect(light.status).toHaveClass('sr-only');
  expect(light.off).toHaveAttribute('aria-busy', 'true');
  expect(light.off.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  await act(() => vi.advanceTimersByTimeAsync(6_000));
  // Mismatched or missing telemetry must not restart the timeout.
  light.report(true);
  light.report(null);
  await act(() => vi.advanceTimersByTimeAsync(4_000));
  expect(light.status).toHaveTextContent('No confirmation');
  expect(light.status).not.toHaveClass('sr-only');
  expect(light.on).toBeEnabled();
  expect(light.off).toBeEnabled();
  expect(light.fetch).toHaveBeenCalledOnce();
  light.report(false);
  expect(light.status).toHaveTextContent(/^Off$/);
});

test('failed requests show a safe error without retrying or inventing a new state', async () => {
  const light = setup(true);
  light.fetch.mockResolvedValueOnce(Response.json({ detail: 'private detail' }, { status: 502 }));
  await act(async () => { fireEvent.click(light.off); });
  expect(light.status).toHaveTextContent('Request failed');
  expect(light.status).not.toHaveClass('sr-only');
  expect(light.status).not.toHaveTextContent('private detail');
  expect(light.off).toBeEnabled();
  expect(light.fetch).toHaveBeenCalledOnce();
  light.report(true, false);
  expect(light.status).toHaveTextContent('Printer offline');
  expect(light.status).not.toHaveClass('sr-only');
  expect(light.on).toBeDisabled();
  expect(light.off).toBeDisabled();
});

test('a stalled request is aborted once and never replayed', async () => {
  vi.useFakeTimers();
  const light = setup(null);
  light.fetch.mockImplementationOnce((_, init) => new Promise((_, reject) => {
    init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  fireEvent.click(light.on);
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(light.status).toHaveTextContent('Request timed out');
  expect(light.status).not.toHaveClass('sr-only');
  expect(light.fetch).toHaveBeenCalledOnce();
  expect(light.off).toBeEnabled();
});
