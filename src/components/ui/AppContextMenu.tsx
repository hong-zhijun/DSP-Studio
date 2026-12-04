import * as ContextMenuPrimitive from '@radix-ui/react-context-menu';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { AppMenuEntry } from './AppDropdownMenu';

export interface AppContextMenuProps {
  children: ReactNode;
  items: AppMenuEntry[];
  className?: string;
  onOpenChange?: (open: boolean) => void;
}

export function AppContextMenu({
  children,
  items,
  className,
  onOpenChange,
}: AppContextMenuProps) {
  return (
    <ContextMenuPrimitive.Root onOpenChange={onOpenChange}>
      <ContextMenuPrimitive.Trigger asChild>
        {children}
      </ContextMenuPrimitive.Trigger>
      <ContextMenuPrimitive.Portal>
        <ContextMenuPrimitive.Content
          className={cn(
            'z-50 min-w-[208px] rounded-[4px] border border-strong bg-panel p-1 text-[11.5px] text-fg-primary shadow-panel',
            className,
          )}
        >
          {items.map((entry) => {
            if (entry.type === 'separator') {
              return (
                <ContextMenuPrimitive.Separator
                  key={entry.id}
                  className="my-1 h-px bg-subtle"
                />
              );
            }
            if (entry.type === 'label') {
              return (
                <ContextMenuPrimitive.Label
                  key={entry.id}
                  className="px-2 py-1 text-[10px] font-bold tracking-wider text-fg-muted uppercase"
                >
                  {entry.label}
                </ContextMenuPrimitive.Label>
              );
            }
            return (
              <ContextMenuPrimitive.Item
                key={entry.id}
                disabled={entry.disabled}
                onSelect={entry.onSelect}
                className={cn(
                  'flex cursor-pointer select-none items-center justify-between gap-4 rounded-[3px] px-2 py-1.5 outline-none',
                  entry.danger
                    ? 'text-danger data-[highlighted]:bg-danger-soft'
                    : 'text-fg-primary data-[highlighted]:bg-hover data-[highlighted]:text-teal',
                  'data-[disabled]:pointer-events-none data-[disabled]:opacity-40',
                )}
              >
                <span className="flex items-center gap-2 truncate">
                  {entry.icon ? (
                    <span className="shrink-0 opacity-85">{entry.icon}</span>
                  ) : null}
                  <span className="truncate">{entry.label}</span>
                </span>
                {entry.shortcut ? (
                  <span className="shrink-0 text-[10px] text-fg-muted tabular-nums">
                    {entry.shortcut}
                  </span>
                ) : null}
              </ContextMenuPrimitive.Item>
            );
          })}
        </ContextMenuPrimitive.Content>
      </ContextMenuPrimitive.Portal>
    </ContextMenuPrimitive.Root>
  );
}
