import * as TabsPrimitive from '@radix-ui/react-tabs';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface AppTabItem {
  value: string;
  label: ReactNode;
  badge?: ReactNode;
  disabled?: boolean;
}

export interface AppTabsProps {
  value: string;
  onValueChange: (value: string) => void;
  items: AppTabItem[];
  children?: ReactNode;
  className?: string;
  listClassName?: string;
}

export function AppTabs({
  value,
  onValueChange,
  items,
  children,
  className,
  listClassName,
}: AppTabsProps) {
  return (
    <TabsPrimitive.Root
      value={value}
      onValueChange={onValueChange}
      className={cn('flex flex-col', className)}
    >
      <TabsPrimitive.List
        className={cn(
          'inline-flex items-center gap-1 rounded-[4px] border border-subtle bg-base p-[3px]',
          listClassName,
        )}
      >
        {items.map((item) => (
          <TabsPrimitive.Trigger
            key={item.value}
            value={item.value}
            disabled={item.disabled}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-[3px] border border-transparent px-2.5 py-1 text-[11.5px] text-fg-secondary transition-colors cursor-pointer',
              'hover:bg-hover hover:text-fg-primary',
              'data-[state=active]:border-strong data-[state=active]:bg-cell data-[state=active]:font-semibold data-[state=active]:text-teal',
              'disabled:pointer-events-none disabled:opacity-40',
            )}
          >
            <span>{item.label}</span>
            {item.badge}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {children}
    </TabsPrimitive.Root>
  );
}

export const AppTabsContent = TabsPrimitive.Content;
