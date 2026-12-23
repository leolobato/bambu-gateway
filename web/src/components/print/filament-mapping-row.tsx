import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select';
import type { AMSTray, FilamentInfo } from '@/lib/api/types';
import { normalizeTrayColor } from '@/lib/filament-color';
import { cn } from '@/lib/utils';

export function FilamentMappingRow({
  filament,
  trays,
  selectedTraySlot,
  onChange,
  disabled = false,
}: {
  filament: FilamentInfo;
  trays: AMSTray[];
  /** -1 = unmapped (slicer will keep the file's filament profile). */
  selectedTraySlot: number;
  onChange: (slot: number) => void;
  disabled?: boolean;
}) {
  // FilamentInfo.color is "RRGGBB" without alpha — wrap to "RRGGBBFF" so
  // normalizeTrayColor's validation accepts it.
  const projectColor = normalizeTrayColor(filament.color ? `${filament.color}FF` : '');
  const selectedTray = trays.find((t) => t.slot === selectedTraySlot);
  const selectedTrayColor = selectedTray ? normalizeTrayColor(selectedTray.tray_color) : null;
  const selectedTrayDetail = selectedTray
    ? [selectedTray.tray_type, selectedTray.matched_filament?.name].filter(Boolean).join(' · ')
    : '';
  const projectName = filament.setting_id || `Filament ${filament.index + 1}`;

  const trayLabel = selectedTray
    ? `Tray ${selectedTray.slot + 1}${selectedTrayDetail ? ` · ${selectedTrayDetail}` : ''}`
    : selectedTraySlot >= 0 ? `Tray ${selectedTraySlot + 1} (unavailable)` : 'No tray selected';

  if (disabled) {
    return (
      <div className="py-2 text-sm">
        <div className="flex items-center gap-2 text-text-1">
          {projectColor && <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: projectColor }} />}
          <span>{projectName}</span>
        </div>
        <div className="flex items-center gap-2">
          <span aria-hidden>→</span>
          {selectedTrayColor && <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: selectedTrayColor }} />}
          <span>{trayLabel}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className={cn(
            'shrink-0 w-6 h-6 rounded-full',
            projectColor == null && 'border border-dashed border-text-2',
          )}
          style={projectColor ? { backgroundColor: projectColor } : undefined}
          aria-hidden
        />
        <div className="flex flex-col gap-0.5 min-w-0">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-text-2">
            {filament.type || '—'}
          </span>
          <span className="text-sm text-text-0">{projectName}</span>
        </div>
      </div>
      <Select
        value={String(selectedTraySlot)}
        onValueChange={(v) => onChange(Number(v))}
      >
        <SelectTrigger
          aria-label={`Map ${projectName} to AMS tray`}
          className="h-auto min-h-11 gap-1 px-2 whitespace-normal text-left sm:max-w-[55%] [&>svg]:shrink-0"
        >
          {/*
            Wrapper is a <div> (not <span>) on purpose: SelectTrigger's base
            class applies `[&>span]:line-clamp-1` (display: -webkit-box) which
            clobbers flex layout and collapses the empty color dot to zero
            width. A div doesn't match that selector, so flex + the dot work.
          */}
          <div className="flex items-center gap-1.5 min-w-0">
            {selectedTrayColor && (
              <span
                className="shrink-0 w-3 h-3 rounded-full"
                style={{ backgroundColor: selectedTrayColor }}
                aria-hidden
              />
            )}
            <span>{selectedTraySlot < 0 ? 'Skip' : trayLabel}</span>
          </div>
        </SelectTrigger>
        <SelectContent className="max-w-[calc(100vw-2rem)]">
          <SelectItem className="min-h-11" value="-1">Skip (use file's profile)</SelectItem>
          {trays.map((tray) => {
            const trayColor = normalizeTrayColor(tray.tray_color);
            const detail = [tray.tray_type, tray.matched_filament?.name].filter(Boolean).join(' · ');
            return (
              <SelectItem className="min-h-11 [overflow-wrap:anywhere]" key={`${tray.ams_id}-${tray.slot}`} value={String(tray.slot)}>
                <span className="flex items-center gap-2">
                  <span
                    className={cn(
                      'shrink-0 w-3 h-3 rounded-full',
                      trayColor == null && 'border border-dashed border-text-2',
                    )}
                    style={trayColor ? { backgroundColor: trayColor } : undefined}
                    aria-hidden
                  />
                  <span>
                    Tray {tray.slot + 1}
                    {detail && ` · ${detail}`}
                  </span>
                </span>
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
    </div>
  );
}
