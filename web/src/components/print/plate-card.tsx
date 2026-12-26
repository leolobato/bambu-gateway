import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select';
import { Card } from '@/components/ui/card';
import type { ThreeMFInfo } from '@/lib/api/types';

export function PlateCard({
  filename,
  info,
  selectedPlateId,
  onSelectPlate,
  onClear,
  disabled = false,
}: {
  filename: string;
  info: ThreeMFInfo;
  /** Currently-selected plate id (1-based). */
  selectedPlateId: number;
  onSelectPlate: (plateId: number) => void;
  onClear: () => void;
  disabled?: boolean;
}) {
  const plate = info.plates.find((p) => p.id === selectedPlateId) ?? info.plates[0];
  const multiPlate = info.plates.length > 1;

  return (
    <Card className="p-4 bg-card border-border flex flex-col sm:flex-row gap-3 sm:items-start">
      {plate?.thumbnail && (
        <img
          src={plate.thumbnail}
          alt={`Plate ${plate.id} preview`}
          className="self-center shrink-0 size-24 sm:size-32 rounded-xl bg-bg-0 object-contain"
          draggable={false}
        />
      )}
      <div className="flex flex-col gap-1 min-w-0 sm:flex-1">
        <div className="text-[15px] font-semibold text-white break-words">{filename}</div>
        {multiPlate ? (
          <Select
            value={String(plate?.id ?? info.plates[0]?.id ?? 1)}
            onValueChange={(v) => onSelectPlate(Number(v))}
            disabled={disabled}
          >
            <SelectTrigger
              aria-label="Select plate"
              className="h-auto min-h-11 gap-2 whitespace-normal text-left [&>svg]:shrink-0"
            >
              <div>
                Plate {plate?.id ?? '—'} of {info.plates.length}
                {plate?.name ? ` · ${plate.name}` : ''}
              </div>
            </SelectTrigger>
            <SelectContent className="max-w-[calc(100vw-2rem)]">
              {info.plates.map((p) => (
                <SelectItem className="min-h-11 [overflow-wrap:anywhere]" key={p.id} value={String(p.id)}>
                  Plate {p.id}
                  {p.name ? ` · ${p.name}` : ''}
                  {p.objects.length > 0 ? ` · ${p.objects.length} object${p.objects.length === 1 ? '' : 's'}` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <div className="text-xs text-text-1">
            Plate {plate?.id ?? '—'} of {info.plates.length}
          </div>
        )}
        <div className="text-xs text-text-1">
          {info.filaments.length} filament{info.filaments.length === 1 ? '' : 's'}
        </div>
        <button
          type="button"
          onClick={onClear}
          disabled={disabled}
          className="self-start min-h-11 min-w-11 disabled:opacity-50 text-sm font-semibold text-danger hover:underline"
        >
          Clear
        </button>
      </div>
    </Card>
  );
}
