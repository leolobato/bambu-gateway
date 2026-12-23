import { fetchJson } from './client';

export type CameraState = 'unsupported' | 'idle' | 'connecting' | 'streaming' | 'failed';

export interface CameraStatus {
  state: CameraState;
  error: string | null;
  last_frame_at: number | null;
  generation?: string | null;
  playback?: 'mjpeg' | 'hls' | null;
}

export async function getCameraStatus(printerId: string, signal?: AbortSignal): Promise<CameraStatus> {
  return fetchJson<CameraStatus>(
    `/api/printers/${encodeURIComponent(printerId)}/camera/status`,
    { signal, cache: 'no-store' },
  );
}

/** Build a cache-busted MJPEG URL. Bump `token` to force the browser to reconnect. */
export function cameraStreamUrl(printerId: string, token: number): string {
  return `/api/printers/${encodeURIComponent(printerId)}/camera/stream.mjpg?t=${token}`;
}

export function startHls(printerId: string, signal: AbortSignal) {
  return fetchJson<CameraStatus>(
    `/api/printers/${encodeURIComponent(printerId)}/camera/hls/start`,
    { method: 'POST', signal },
  );
}

export function playlistUrl(printerId: string, generation: string) {
  return `/api/printers/${encodeURIComponent(printerId)}/camera/hls/${encodeURIComponent(generation)}/index.m3u8`;
}

export interface CameraCertificate {
  serial: string;
  issuer: string;
  fingerprint: string;
  valid_from: string;
  expires_at: string;
}

export function inspectCameraCertificate(printerId: string) {
  return fetchJson<CameraCertificate>(
    `/api/printers/${encodeURIComponent(printerId)}/camera/certificate/inspect`,
    { method: 'POST', cache: 'no-store' },
  );
}
