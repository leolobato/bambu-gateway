import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

export interface SettingOption {
  value: string;
  label: string;
  /** Italicized / dimmed when the option came from the 3MF but isn't in the catalog. */
  fromFileMismatch?: boolean;
}

export function SettingRow({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  options: SettingOption[];
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <span className="text-sm text-text-0">{label}</span>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger
          aria-label={label}
          className="h-auto min-h-11 gap-2 whitespace-normal text-left sm:w-[60%] [&>svg]:shrink-0"
        >
          <div>{labelFor(value, options)}</div>
        </SelectTrigger>
        <SelectContent className="max-w-[calc(100vw-2rem)]">
          {options.map((opt) => (
            <SelectItem className="min-h-11 [overflow-wrap:anywhere]" key={opt.value} value={opt.value}>
              <span className={cn(opt.fromFileMismatch && 'italic text-text-2')}>
                {opt.label}
                {opt.fromFileMismatch && ' (from file — different printer)'}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function labelFor(value: string, options: SettingOption[]): string {
  const opt = options.find((o) => o.value === value);
  return opt?.label ?? '—';
}
