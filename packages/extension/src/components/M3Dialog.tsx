import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../i18n';

interface M3DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  maxWidthClass?: string;
  children: ReactNode;
}

export function M3Dialog({
  open,
  onOpenChange,
  title,
  description,
  maxWidthClass = 'max-w-[380px]',
  children
}: M3DialogProps) {
  const { t } = useT();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className="fixed inset-0 z-[90]"
          style={{ backgroundColor: 'var(--m3-scrim)' }}
        />
        <Dialog.Content
          className={`fixed left-1/2 top-1/2 z-[95] max-h-[88vh] w-[calc(100%-24px)] ${maxWidthClass} -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl p-4 outline-none`}
          style={{
            backgroundColor: 'var(--m3-bg)',
            color: 'var(--m3-text)',
            border: '1px solid var(--m3-outline)',
            boxShadow: 'var(--m3-shadow-pop)'
          }}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <Dialog.Title className="text-[13.5px] font-semibold">
              {title}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] hover:bg-[var(--m3-surface-high)]"
                aria-label={t('common.action.close')}
              >
                <X size={14} />
              </button>
            </Dialog.Close>
          </div>
          {description ? (
            <Dialog.Description className="mb-3 text-[11.5px] leading-relaxed text-[var(--m3-text-2)]">
              {description}
            </Dialog.Description>
          ) : null}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
