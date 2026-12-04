import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface MenuEntryItem {
  type?: 'item';
  id: string;
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface MenuEntrySeparator {
  type: 'separator';
  id: string;
}

export interface MenuEntryLabel {
  type: 'label';
  id: string;
  label: string;
}

export type AppMenuEntry = MenuEntryItem | MenuEntrySeparator | MenuEntryLabel;

export interface AppDropdownMenuProps {
  trigger: ReactNode;
  items: AppMenuEntry[];
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
}

export function AppDropdownMenu({
  trigger,
  items,
  align = 'end',
  side = 'bottom',
  className,
}: AppDropdownMenuProps) {
  return (
    <DropdownMenuPrimitive.Root>
      <DropdownMenuPrimitive.Trigger asChild>
        {trigger}
      </DropdownMenuPrimitive.Trigger>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          align={align}
          side={side}
          sideOffset={5}
          className={cn(
            'z-50 min-w-[196px] rounded-[4px] border border-strong bg-panel p-1 text-[11.5px] text-fg-primary shadow-panel',
            className,
          )}
        >
          {items.map((entry) => {
            if (entry.type === 'separator') {
              return (
                <DropdownMenuPrimitive.Separator
                  key={entry.id}
                  className="my-1 h-px bg-subtle"
                />
              );
            }
            if (entry.type === 'label') {
              return (
                <DropdownMenuPrimitive.Label
                  key={entry.id}
                  className="px-2 py-1 text-[10px] font-bold tracking-wider text-fg-muted uppercase"
                >
                  {entry.label}
                </DropdownMenuPrimitive.Label>
              );
            }
            return (
              <DropdownMenuPrimitive.Item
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
              </DropdownMenuPrimitive.Item>
            );
          })}
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  );
}
