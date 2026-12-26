import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  createPrinterConfig,
  updatePrinterConfig,
} from '@/lib/api/printer-configs';
import { getSlicerMachines, getSlicerPlateTypes } from '@/lib/api/slicer-profiles';
import type { PrinterConfigInput, PrinterConfigResponse } from '@/lib/api/types';
import { cn } from '@/lib/utils';

export type PrinterFormMode =
  | { kind: 'add' }
  | { kind: 'edit'; printer: PrinterConfigResponse };

interface FormState {
  name: string;
  serial: string;
  ip: string;
  access_code: string;
  machine_model: string;
  default_plate_type: string;
}

// Sentinel for the "use the file's plate" option — Radix Select rejects an
// empty-string item value, so map it to "" on the way in/out of the payload.
const NO_PLATE = '__none__';

interface FieldErrors {
  serial?: string;
  ip?: string;
  access_code?: string;
}

function validate(state: FormState, isEdit: boolean): FieldErrors {
  const errors: FieldErrors = {};
  if (!state.serial.trim()) errors.serial = 'Required';
  if (!state.ip.trim()) errors.ip = 'Required';
  // Access code is required only when adding; empty on edit means "keep existing".
  if (!isEdit && !state.access_code.trim()) errors.access_code = 'Required';
  return errors;
}

export function PrinterFormDialog({
  mode,
  open,
  onClose,
  returnFocusRef,
}: {
  mode: PrinterFormMode | null;
  open: boolean;
  onClose: () => void;
  returnFocusRef?: React.RefObject<HTMLButtonElement>;
}) {
  const queryClient = useQueryClient();
  const isEdit = mode?.kind === 'edit';

  const [dialog, setDialog] = useState<HTMLDivElement | null>(null);

  // On mobile the keyboard can shrink only the visual viewport, leaving dvh
  // and the layout viewport unchanged. Follow it while the form is open.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !dialog) return;

    const reposition = () => {
      dialog.style.setProperty('--visible-height', `${viewport.height}px`);
      dialog.style.setProperty('--dialog-center', `${viewport.offsetTop + viewport.height / 2}px`);
      const field = document.activeElement;
      if (field instanceof HTMLInputElement && dialog.contains(field)) {
        field.scrollIntoView({ block: 'nearest' });
      }
    };

    reposition();
    viewport.addEventListener('resize', reposition);
    viewport.addEventListener('scroll', reposition);
    return () => {
      viewport.removeEventListener('resize', reposition);
      viewport.removeEventListener('scroll', reposition);
    };
  }, [dialog]);

  const [state, setState] = useState<FormState>({
    name: '',
    serial: '',
    ip: '',
    access_code: '',
    machine_model: '',
    default_plate_type: '',
  });
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  // Reset form whenever the mode changes (open/close cycle).
  useEffect(() => {
    if (mode?.kind === 'edit') {
      setState({
        name: mode.printer.name,
        serial: mode.printer.serial,
        ip: mode.printer.ip,
        access_code: '',
        machine_model: mode.printer.machine_model,
        default_plate_type: mode.printer.default_plate_type ?? '',
      });
    } else if (mode?.kind === 'add') {
      setState({ name: '', serial: '', ip: '', access_code: '', machine_model: '', default_plate_type: '' });
    }
    setTouched({});
  }, [mode]);

  const machinesQuery = useQuery({
    queryKey: ['slicer', 'machines'],
    queryFn: getSlicerMachines,
    staleTime: Infinity,
    enabled: open,
  });

  const plateTypesQuery = useQuery({
    queryKey: ['slicer', 'plate-types'],
    queryFn: getSlicerPlateTypes,
    staleTime: Infinity,
    enabled: open,
  });
  const plateTypeOptions = useMemo(
    () => (plateTypesQuery.data ?? []).filter((p) => p.value),
    [plateTypesQuery.data],
  );

  const machineOptions = useMemo(
    () =>
      (machinesQuery.data ?? [])
        .filter((m) => m.setting_id)
        .map((m) => ({ value: m.setting_id, label: m.name })),
    [machinesQuery.data],
  );

  const errors = validate(state, isEdit);
  const hasErrors = Object.keys(errors).length > 0;

  const submit = useMutation({
    mutationFn: async () => {
      const input: PrinterConfigInput = {
        serial: state.serial.trim(),
        ip: state.ip.trim(),
        access_code: state.access_code.trim(),
        name: state.name.trim(),
        machine_model: state.machine_model,
        default_plate_type: state.default_plate_type,
      };
      if (mode?.kind === 'edit') {
        return updatePrinterConfig(mode.printer.serial, input);
      }
      return createPrinterConfig(input);
    },
    onSuccess: () => {
      toast.success(isEdit ? 'Printer updated' : 'Printer added');
      queryClient.invalidateQueries({ queryKey: ['printer-configs'] });
      queryClient.invalidateQueries({ queryKey: ['printers'] });
      onClose();
    },
    onError: (err: Error) => {
      toast.error(`${isEdit ? 'Update' : 'Add'} failed: ${err.message}`);
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTouched({ serial: true, ip: true, access_code: true });
    if (hasErrors) return;
    submit.mutate();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent
        ref={setDialog}
        className="grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-lg bg-bg-1 border-border text-text-0 p-0"
        onCloseAutoFocus={(event) => {
          if (returnFocusRef?.current) {
            event.preventDefault();
            returnFocusRef.current.focus();
          }
        }}
      >
        <DialogHeader className="p-4 pr-14 text-left">
          <DialogTitle className="text-white">
            {isEdit ? 'Edit Printer' : 'Add Printer'}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={handleSubmit}
          className="flex min-w-0 flex-col gap-3 overflow-y-auto overscroll-contain scroll-pt-6 scroll-pb-10 px-4 pb-4 sm:px-6 sm:pb-6"
        >
          <DialogDescription className="text-text-1">
            {isEdit
              ? 'Update connection details. Leave Access Code blank to keep the current value.'
              : 'Enter the printer connection details from Bambu Studio or the printer LCD.'}
          </DialogDescription>
          <Field
            label="Name"
            value={state.name}
            onChange={(name) => setState((s) => ({ ...s, name }))}
            placeholder="Living Room A1 Mini"
          />
          <Field
            label="Serial"
            value={state.serial}
            onChange={(serial) => setState((s) => ({ ...s, serial }))}
            onBlur={() => setTouched((prev) => ({ ...prev, serial: true }))}
            error={touched.serial ? errors.serial : undefined}
            disabled={isEdit}
            required
          />
          <Field
            label="IP Address"
            value={state.ip}
            onChange={(ip) => setState((s) => ({ ...s, ip }))}
            onBlur={() => setTouched((prev) => ({ ...prev, ip: true }))}
            error={touched.ip ? errors.ip : undefined}
            placeholder="192.168.1.42"
            required
          />
          <Field
            label="Access Code"
            value={state.access_code}
            onChange={(access_code) => setState((s) => ({ ...s, access_code }))}
            onBlur={() => setTouched((prev) => ({ ...prev, access_code: true }))}
            error={touched.access_code ? errors.access_code : undefined}
            type="password"
            placeholder={isEdit ? 'Leave blank to keep current' : '8 digits'}
            required={!isEdit}
          />
          <div className="flex flex-col gap-1">
            <Label htmlFor="machine_model" className="text-xs text-text-1">
              Machine Model
            </Label>
            <MachineModelCombobox
              value={state.machine_model}
              options={machineOptions}
              onChange={(machine_model) => setState((s) => ({ ...s, machine_model }))}
            />
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="default_plate_type" className="text-xs text-text-1">
              Default plate
            </Label>
            <Select
              value={state.default_plate_type || NO_PLATE}
              onValueChange={(v) =>
                setState((s) => ({ ...s, default_plate_type: v === NO_PLATE ? '' : v }))
              }
            >
              <SelectTrigger
                id="default_plate_type"
                aria-label="Default plate"
                className="h-11 md:h-9 bg-bg-0 border-border text-text-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-w-[var(--radix-select-trigger-width)]">
                <SelectItem value={NO_PLATE} className="min-h-11 md:min-h-0">
                  <span className="text-text-1">Use file's plate</span>
                </SelectItem>
                {plateTypeOptions.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value} className="min-h-11 md:min-h-0">
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <DialogFooter className="mt-2 gap-2">
            <Button
              type="button"
              className="min-h-11 md:min-h-0"
              variant="ghost"
              onClick={onClose}
              disabled={submit.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submit.isPending || hasErrors}
              className="min-h-11 md:min-h-0 bg-gradient-to-r from-accent-strong to-accent text-white border-0"
            >
              {submit.isPending ? 'Saving…' : isEdit ? 'Save changes' : 'Add Printer'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  value,
  onChange,
  onBlur,
  error,
  type = 'text',
  placeholder,
  disabled = false,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  onBlur?: () => void;
  error?: string;
  type?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
}) {
  const id = `field-${label.toLowerCase().replace(/\s+/g, '-')}`;
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs text-text-1">
        {label}
        {required && <span className="text-danger ml-0.5">*</span>}
      </Label>
      <Input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        aria-required={required}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
        placeholder={placeholder}
        disabled={disabled}
        className="h-11 md:h-9 bg-bg-0 border-border text-text-0"
      />
      {error && (
        <span id={`${id}-error`} role="alert" className="text-xs text-danger">
          {error}
        </span>
      )}
    </div>
  );
}

const NONE_LABEL = 'None (no filament filtering)';

/**
 * Searchable combobox for the slicer's machine catalog. The catalog has
 * hundreds of vendor entries — a plain `<Select>` requires the user to
 * scroll for the right machine, so we use Popover + Command + CommandInput
 * filter instead.
 */
function MachineModelCombobox({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const currentLabel = value
    ? options.find((o) => o.value === value)?.label ?? value
    : NONE_LABEL;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id="machine_model"
          type="button"
          className={cn(
            'flex items-center justify-between gap-2 h-11 md:h-9 px-3 rounded-md',
            'bg-bg-0 border border-border text-text-0 text-sm text-left',
            'hover:bg-surface-2 transition-colors duration-fast',
            'focus:outline-none focus:ring-2 focus:ring-ring',
          )}
        >
          <span className="truncate">{currentLabel}</span>
          <ChevronDown className="w-4 h-4 shrink-0 opacity-50" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[--radix-popover-trigger-width] p-0 bg-bg-1 border-border"
      >
        <Command className="max-h-[var(--radix-popover-content-available-height)] bg-transparent">
          <CommandInput className="h-11 text-base md:text-sm" placeholder="Search machines…" />
          <CommandList>
            <CommandEmpty>No machines match.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value={NONE_LABEL}
                onSelect={() => {
                  onChange('');
                  setOpen(false);
                }}
                className="flex items-center gap-2 min-h-11 md:min-h-0"
              >
                <span className="flex-1 text-text-1">{NONE_LABEL}</span>
                {!value && <Check className="w-4 h-4 text-accent shrink-0" aria-hidden />}
              </CommandItem>
              {options.map((opt) => (
                <CommandItem
                  key={opt.value}
                  value={opt.label}
                  onSelect={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className="flex items-center gap-2 min-h-11 md:min-h-0"
                >
                  <span className="flex-1 truncate">{opt.label}</span>
                  {opt.value === value && (
                    <Check className="w-4 h-4 text-accent shrink-0" aria-hidden />
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
