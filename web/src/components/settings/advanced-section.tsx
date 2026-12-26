import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { inspectCameraCertificate } from '@/lib/api/camera';
import { ApiError } from '@/lib/api/client';
import { listPrinters } from '@/lib/api/printers';
import type { PrinterStatus } from '@/lib/api/types';

function CameraIdentity({ printer }: { printer: PrinterStatus }) {
  const check = useMutation({
    mutationFn: () => inspectCameraCertificate(printer.id),
    retry: false,
    gcTime: 0,
  });
  const cert = check.data;

  return (
    <div className="min-w-0 space-y-3 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-semibold text-white">{printer.name}</p>
        <Button type="button" disabled={check.isPending} onClick={() => check.mutate()}
          className="h-11 rounded-full bg-surface-1 px-4 text-accent hover:bg-surface-2">
          {check.isPending ? 'Checking…' : check.isIdle ? 'View certificate' : 'Check again'}
        </Button>
      </div>
      {check.isError && (
        <p role="alert" className="text-sm text-warm">
          {check.error instanceof ApiError ? check.error.detail : 'Unable to check the camera certificate.'}
        </p>
      )}
      {cert && (
        <div className="space-y-3 rounded-xl border border-border bg-bg-0 p-3 text-sm">
          <p role="status" className="flex items-center gap-2 font-medium text-white">
            <ShieldCheck size={18} className="shrink-0 text-accent" aria-hidden />
            Bambu certificate verified
          </p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 break-words text-text-0">
            <dt className="text-text-1">Printer serial</dt><dd className="font-mono">{cert.serial}</dd>
            <dt className="text-text-1">Issuer</dt><dd>{cert.issuer}</dd>
            <dt className="text-text-1">Valid from</dt><dd>{new Date(cert.valid_from).toLocaleString()}</dd>
            <dt className="text-text-1">Valid until</dt><dd>{new Date(cert.expires_at).toLocaleString()}</dd>
            <dt className="col-span-2 mt-1 text-text-1">SHA-256 fingerprint</dt>
            <dd className="col-span-2 grid select-all grid-cols-4 gap-x-1 font-mono text-[13px] sm:grid-cols-8">
              {cert.fingerprint.toUpperCase().match(/.{4}/g)?.map((group, index) => (
                <span key={index}>{group} </span>
              ))}
            </dd>
          </dl>
        </div>
      )}
    </div>
  );
}

export function AdvancedSection() {
  // Share the Settings printer list. Only an explicit check opens TLS sockets.
  const { data } = useQuery({ queryKey: ['printers'], queryFn: listPrinters });
  const cameras = data?.printers.filter((printer) => printer.camera?.playback === 'hls');
  if (!cameras?.length) return null;

  return (
    <Card className="border-border bg-card px-4">
      <details className="group">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between font-semibold text-white">
          Advanced
          <ChevronDown size={18} aria-hidden className="text-text-1 group-open:rotate-180" />
        </summary>
        <div className="flex flex-col gap-3 pb-4">
          <h3 className="text-sm font-semibold text-white">Camera certificates</h3>
          <p className="text-sm text-text-1">
            Gateway verifies each camera automatically when it connects. You can check its certificate here without starting video.
          </p>
          {cameras.map((printer) => <CameraIdentity key={printer.id} printer={printer} />)}
        </div>
      </details>
    </Card>
  );
}
