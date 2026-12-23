import { useEffect, useRef, useState } from 'react';
import type Hls from 'hls.js';
import { Maximize2 } from 'lucide-react';
import { getCameraStatus, playlistUrl, startHls } from '@/lib/api/camera';
import { ApiError } from '@/lib/api/client';

type Player = typeof Hls | 'native';
type Failure = { message: string; retry: boolean };

async function choosePlayer(video: HTMLVideoElement, fallback = false): Promise<Player | null> {
  const native = video.canPlayType('application/vnd.apple.mpegurl');
  if (!fallback && native && (/Apple/.test(navigator.vendor) || !window.MediaSource)) {
    return 'native';
  }
  const { default: Hls } = await import('hls.js');
  if (Hls.isSupported()) return Hls;
  return !fallback && native ? 'native' : null;
}

export function HlsFeed({ printerId }: { printerId: string }) {
  const [visible, setVisible] = useState(!document.hidden);
  const [attempt, retry] = useState(0);

  useEffect(() => {
    const changed = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);

  if (!visible) return null;
  return <Viewer key={attempt} printerId={printerId} onRetry={() => retry((n) => n + 1)} />;
}

function Viewer({ printerId, onRetry }: { printerId: string; onRetry: () => void }) {
  const wrapper = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [label, setLabel] = useState('Connecting…');
  const [blocked, setBlocked] = useState(false);
  const play = useRef<() => void>(() => {});

  useEffect(() => {
    const element = video.current!;
    const controller = new AbortController();
    const { signal } = controller;
    let player: Player | null = null;
    let generation: string | null = null;
    let poll: number;
    let watchdog: number;
    let release = () => {};
    let progress = performance.now();
    let paused = false;

    function dispose() {
      controller.abort();
      window.clearTimeout(poll);
      window.clearInterval(watchdog);
      release();
    }

    function fail(message: string, retry = true) {
      if (signal.aborted) return;
      dispose();
      setFailure({ message, retry });
    }

    function attach(id: string, selected: Player) {
      release();
      generation = id;
      const url = playlistUrl(printerId, id);
      setLabel('Buffering…');
      paused = false;
      setBlocked(false);
      progress = performance.now();
      let current = true;
      let hls: Hls | undefined;
      let position = element.currentTime;
      let returnCheck: number | undefined;
      let resumeUntil = 0;
      let inFullscreen = false;
      let lastAdvance = 0;
      const playing = () => {
        if (!element.paused && element.currentTime !== position) {
          position = element.currentTime;
          lastAdvance = performance.now();
          progress = lastAdvance;
          setLabel('Playing');
        }
      };
      const waiting = () => setLabel('Buffering…');
      const error = async () => {
        if (!current) return;
        if (selected !== 'native') {
          // A reconnect can expire the old manifest before the next status poll.
          waiting();
          return;
        }
        element.removeEventListener('error', error);
        try {
          const alternative = await choosePlayer(element, true);
          if (!current) return;
          if (!alternative) return fail('This browser could not play the camera stream.');
          player = alternative;
          attach(id, alternative);
        } catch {
          if (current) fail('Could not load the video player.');
        }
      };
      play.current = () => {
        paused = false;
        setBlocked(false);
        progress = performance.now();
        element.play().catch((err) => {
          if (!current || err.name === 'AbortError') return;
          if (err.name !== 'NotAllowedError') return void error();
          paused = true;
          setBlocked(true);
        });
      };
      // Safari can pause the video on either side of webkitendfullscreen.
      // Only resume during that transition, never after a denied autoplay.
      const resumeInline = () => {
        if (current && !document.hidden && !paused && element.paused &&
            performance.now() < resumeUntil) {
          play.current();
        }
      };
      const enteredFullscreen = () => {
        inFullscreen = true;
        resumeUntil = 0;
        window.clearTimeout(returnCheck);
      };
      const returnedInline = () => {
        inFullscreen = false;
        if (document.hidden || paused) return;
        const returned = performance.now();
        resumeUntil = returned + 1200;
        progress = returned;
        resumeInline();
        window.clearTimeout(returnCheck);
        // Some WebKit versions keep a stalled decoder even after play().
        // Reattach the same live playlist once if no frames advance.
        returnCheck = window.setTimeout(() => {
          if (current && !document.hidden && !paused && !inFullscreen &&
              (element.paused || lastAdvance <= returned)) {
            attach(id, selected);
          }
        }, 3500);
      };
      const fullscreenChanged = () => {
        if (document.fullscreenElement === wrapper.current) enteredFullscreen();
        else if (inFullscreen) returnedInline();
      };
      element.addEventListener('webkitbeginfullscreen', enteredFullscreen);
      element.addEventListener('webkitendfullscreen', returnedInline);
      element.addEventListener('pause', resumeInline);
      document.addEventListener('fullscreenchange', fullscreenChanged);
      element.addEventListener('playing', playing);
      element.addEventListener('timeupdate', playing);
      element.addEventListener('waiting', waiting);
      element.addEventListener('error', error);
      release = () => {
        current = false;
        window.clearTimeout(returnCheck);
        element.removeEventListener('webkitbeginfullscreen', enteredFullscreen);
        element.removeEventListener('webkitendfullscreen', returnedInline);
        element.removeEventListener('pause', resumeInline);
        document.removeEventListener('fullscreenchange', fullscreenChanged);
        element.removeEventListener('playing', playing);
        element.removeEventListener('timeupdate', playing);
        element.removeEventListener('waiting', waiting);
        element.removeEventListener('error', error);
        hls?.destroy();
        element.pause();
        element.removeAttribute('src');
        element.load();
        release = () => {};
      };
      if (selected === 'native') {
        element.src = url;
        play.current();
      } else {
        hls = new selected({
          maxBufferLength: 12, maxMaxBufferLength: 16, backBufferLength: 4,
          liveSyncDurationCount: 3, liveMaxLatencyDurationCount: 5,
          manifestLoadingMaxRetry: 1, levelLoadingMaxRetry: 1, fragLoadingMaxRetry: 1,
        });
        hls.on(selected.Events.MANIFEST_PARSED, play.current);
        hls.on(selected.Events.ERROR, (_, data) => { if (data.fatal) void error(); });
        hls.loadSource(url);
        hls.attachMedia(element);
      }
    }

    async function check(start = false) {
      try {
        if (start) player = await choosePlayer(element);
        if (signal.aborted) return;
        if (!player) return fail('This browser does not support HLS video.', false);
        const state = await (start ? startHls(printerId, signal) : getCameraStatus(printerId, signal));
        if (signal.aborted) return;
        if (state.state === 'failed') return fail(state.error ?? 'Camera disconnected.');
        if (state.state === 'unsupported') return fail('Camera unavailable.', false);
        if (state.state === 'idle') return fail('Camera session expired.');
        if (state.state === 'streaming' && state.generation) {
          if (state.generation !== generation) attach(state.generation, player);
        } else if (generation) {
          release();
          generation = null;
          paused = false;
          setBlocked(false);
          setLabel('Reconnecting…');
          progress = performance.now();
        }
        poll = window.setTimeout(check, 2000);
      } catch (error) {
        fail(error instanceof ApiError && error.status === 503
          ? 'Camera busy. Try again in a few seconds.' : 'Could not connect to the camera.');
      }
    }

    // Let StrictMode's probe mount clean up before issuing the single POST.
    poll = window.setTimeout(() => void check(true), 0);
    watchdog = window.setInterval(() => {
      const age = performance.now() - progress;
      if (paused) return;
      if (generation && age > 3000) setLabel('Buffering…');
      if (age > (generation ? 12000 : 46000)) fail('Camera timed out.');
    }, 1000);
    return dispose;
  }, [printerId]);

  const fullscreen = () => {
    const native = () => (video.current as (HTMLVideoElement & {
      webkitEnterFullscreen?: () => void;
    }) | null)?.webkitEnterFullscreen?.();
    if (wrapper.current?.requestFullscreen) void wrapper.current.requestFullscreen().catch(native);
    else native();
  };

  const button = 'inline-flex items-center justify-center min-h-11 min-w-11 rounded-full bg-accent-strong px-4 text-white';
  return (
    <div className="flex flex-col gap-2 text-sm text-text-1">
      <p role="status">{failure?.message ?? (blocked ? 'Playback paused' : label)}</p>
      {failure ? (
        failure.retry && <button className={button} onClick={onRetry}>Retry</button>
      ) : (
        <div ref={wrapper} className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
          <video ref={video} muted playsInline aria-label="Printer camera" className="h-full w-full object-contain" />
          <button className="absolute right-1 top-1 flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white"
            aria-label="Enter fullscreen" onClick={fullscreen}>
            <Maximize2 aria-hidden className="h-5 w-5" />
          </button>
          {blocked && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/50">
              <button className={button} onClick={() => play.current()}>Tap to play</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
