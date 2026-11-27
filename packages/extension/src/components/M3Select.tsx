import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { useT } from '../i18n';

export interface M3SelectOption {
  value: string;
  label: string;
}

interface M3SelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: M3SelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

export function M3Select({
  value,
  onValueChange,
  options,
  placeholder,
  ariaLabel,
  disabled = false
}: M3SelectProps) {
  const { t } = useT();
  const validOptions = options.filter((opt) => opt.value.length > 0);
  const safeValue = validOptions.some((opt) => opt.value === value) ? value : undefined;

  return (
    <Select.Root value={safeValue} onValueChange={onValueChange} disabled={disabled || validOptions.length === 0}>
      <Select.Trigger
        aria-label={ariaLabel}
        className="flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none transition-colors focus:border-[var(--m3-primary)] disabled:cursor-not-allowed disabled:opacity-60"
        style={{
          backgroundColor: 'var(--m3-bg)',
          color: 'var(--m3-text)'
        }}
      >
        <span className="truncate text-left">
          <Select.Value placeholder={placeholder ?? t('common.select.placeholder')} />
        </span>
        <Select.Icon className="shrink-0 opacity-70">
          <ChevronDown size={14} />
        </Select.Icon>
      </Select.Trigger>

      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          className="z-[100] max-h-60 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl p-1"
          style={{
            backgroundColor: 'var(--m3-bg)',
            color: 'var(--m3-text)',
            border: '1px solid var(--m3-outline)',
            boxShadow: 'var(--m3-shadow-pop)'
          }}
        >
          <Select.Viewport className="flex flex-col gap-0.5">
            {validOptions.map((opt) => (
              <Select.Item
                key={opt.value}
                value={opt.value}
                className="relative flex cursor-pointer select-none items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[11.5px] outline-none data-[highlighted]:bg-[var(--m3-surface)] data-[state=checked]:bg-[var(--m3-primary-container)] data-[state=checked]:font-medium data-[state=checked]:text-[var(--m3-on-primary-container)]"
              >
                <Select.ItemText>{opt.label}</Select.ItemText>
                <Select.ItemIndicator>
                  <Check size={13} />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
