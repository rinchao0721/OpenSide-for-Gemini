import * as Tooltip from '@radix-ui/react-tooltip';
import type { ReactNode } from 'react';

export function M3TooltipProvider({ children }: { children: ReactNode }) {
  return <Tooltip.Provider delayDuration={300}>{children}</Tooltip.Provider>;
}

export function M3Tooltip({
  label,
  children
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={5}
          className="z-[110] rounded-lg px-2 py-1 text-[10.5px] font-medium"
          style={{
            backgroundColor: 'var(--m3-text)',
            color: 'var(--m3-bg)',
            boxShadow: 'var(--m3-shadow-pop)'
          }}
        >
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
