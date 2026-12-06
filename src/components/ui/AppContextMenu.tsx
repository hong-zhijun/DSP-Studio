import * as ContextMenuPrimitive from '@radix-ui/react-context-menu';
import { ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { AppMenuEntry } from './AppDropdownMenu';

export interface AppContextMenuProps {
  children: ReactNode;
  items?: AppMenuEntry[];
  /** Optional lazy builder invoked only when context menu actually opens (zero idle cost on thousands of nodes) */
  getItems?: () => AppMenuEntry[];
  className?: string;
  onOpenChange?: (open: boolean) => void;
}

function renderContextEntries(entries: AppMenuEntry[]) {
  return entries.map((entry) => {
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
          className="px-2 py-1 text-[11px] font-bold tracking-wider text-fg-muted uppercase"
        >
          {entry.label}
        </ContextMenuPrimitive.Label>
      );
    }
    if (entry.type === 'sub') {
      return (
        <ContextMenuPrimitive.Sub key={entry.id}>
          <ContextMenuPrimitive.SubTrigger
            disabled={entry.disabled}
            className={cn(
              'flex cursor-pointer select-none items-center justify-between gap-3 rounded-[3px] px-2 py-1.5 outline-none',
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
            <span className="flex shrink-0 items-center gap-1 text-[10px] text-fg-muted tabular-nums">
              {entry.shortcut ? <span>{entry.shortcut}</span> : null}
              <ChevronRight className="h-3 w-3" />
            </span>
          </ContextMenuPrimitive.SubTrigger>
          <ContextMenuPrimitive.Portal>
            <ContextMenuPrimitive.SubContent
              sideOffset={4}
              className="z-[60] min-w-[172px] rounded-[4px] border border-strong bg-panel p-1 text-[12.5px] text-fg-primary shadow-panel"
            >
              {renderContextEntries(entry.items)}
            </ContextMenuPrimitive.SubContent>
          </ContextMenuPrimitive.Portal>
        </ContextMenuPrimitive.Sub>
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
  });
}

export function AppContextMenu({
  children,
  items,
  getItems,
  className,
  onOpenChange,
}: AppContextMenuProps) {
  const [open, setOpen] = useState(false);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };

  const resolvedItems = open ? (getItems ? getItems() : (items ?? [])) : null;

  return (
    <ContextMenuPrimitive.Root onOpenChange={handleOpenChange}>
      <ContextMenuPrimitive.Trigger asChild>
        {children}
      </ContextMenuPrimitive.Trigger>
      {open && resolvedItems ? (
        <ContextMenuPrimitive.Portal>
          <ContextMenuPrimitive.Content
            className={cn(
              'z-[60] min-w-[212px] rounded-[4px] border border-strong bg-panel p-1 text-[12.5px] text-fg-primary shadow-panel',
              className,
            )}
          >
            {renderContextEntries(resolvedItems)}
          </ContextMenuPrimitive.Content>
        </ContextMenuPrimitive.Portal>
      ) : null}
    </ContextMenuPrimitive.Root>
  );
}
