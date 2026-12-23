import { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { HlsFeed } from './hls-feed';

const mocks = vi.hoisted(() => ({
  destroy: vi.fn(), loadSource: vi.fn(), supported: vi.fn(() => true),
}));
vi.mock('hls.js', () => ({
  default: class {
    static isSupported = mocks.supported;
    static Events = { MANIFEST_PARSED: 'parsed', ERROR: 'error' };
    destroy = mocks.destroy;
    loadSource = mocks.loadSource;
    attachMedia() {}
    on() {}
  },
}));

const fetchMock = vi.fn();
const ready = (generation = 'first') => Response.json({ state: 'streaming', generation });
const tick = async (ms = 1) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock.mockImplementation(async () => ready()));
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.spyOn(window.navigator, 'vendor', 'get').mockReturnValue('Apple Computer, Inc.');
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe');
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('native HLS starts once, handles autoplay denial, playback, stalls and generation changes', async () => {
  vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(new DOMException('', 'NotAllowedError'));
  const { unmount } = render(<StrictMode><HlsFeed printerId="P" /></StrictMode>);
  await tick();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith('/api/printers/P/camera/hls/start',
    expect.objectContaining({ method: 'POST' }));
  const video = screen.getByLabelText('Printer camera') as HTMLVideoElement;
  expect(video.src).toContain('/first/index.m3u8');
  expect(screen.queryByText(/Buffered video may lag/i)).toBeNull();
  expect(video.playsInline && video.muted).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Tap to play' }));
  expect(video.play).toHaveBeenCalledTimes(2);
  video.currentTime = 1;
  fireEvent.timeUpdate(video);
  expect(screen.getByRole('status')).toHaveTextContent('Playing');
  await tick(4000);
  expect(screen.getByRole('status')).toHaveTextContent('Buffering');
  fetchMock.mockResolvedValueOnce(ready('second'));
  await tick(2000);
  expect(video.src).toContain('/second/index.m3u8');
  const native = vi.fn();
  Object.assign(video, { webkitEnterFullscreen: native });
  fireEvent.click(screen.getByLabelText('Enter fullscreen'));
  expect(native).toHaveBeenCalledOnce();
  unmount();
  expect(video.hasAttribute('src')).toBe(false);
  expect(mocks.supported).not.toHaveBeenCalled();
});

test('MSE fallback is released on hide, with one start on return', async () => {
  render(<HlsFeed printerId="P" />);
  await tick();
  fireEvent.error(screen.getByLabelText('Printer camera'));
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(mocks.loadSource).toHaveBeenCalledWith('/api/printers/P/camera/hls/first/index.m3u8');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(mocks.destroy).toHaveBeenCalledOnce();
  await tick(30000);
  expect(fetchMock).toHaveBeenCalledOnce();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  await tick();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test('failed session stops requests until manual retry', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ state: 'failed', error: 'Disconnected' }));
  render(<HlsFeed printerId="P" />);
  await tick(5000);
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(screen.getByRole('status')).toHaveTextContent('Disconnected');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await tick();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test('frozen playback times out and clears the media source', async () => {
  render(<HlsFeed printerId="P" />);
  await tick(14000);
  expect(screen.getByRole('status')).toHaveTextContent('timed out');
  expect(screen.queryByLabelText('Printer camera')).toBeNull();
});
