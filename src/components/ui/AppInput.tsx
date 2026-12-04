import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface AppInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> {
  prefix?: ReactNode;
  suffix?: ReactNode;
  containerClassName?: string;
}

export const AppInput = forwardRef<HTMLInputElement, AppInputProps>(
  function AppInput(
    { prefix, suffix, className, containerClassName, ...props },
    ref,
  ) {
    return (
      <div
        className={cn(
          'flex h-7 items-center gap-1.5 rounded-[3px] border border-subtle bg-base px-2 text-[11.5px] text-fg-primary transition-colors',
          'focus-within:border-teal',
          containerClassName,
        )}
      >
        {prefix ? (
          <span className="shrink-0 text-[10.5px] font-semibold tracking-wider text-fg-muted select-none">
            {prefix}
          </span>
        ) : null}
        <input
          ref={ref}
          className={cn(
            'min-w-0 flex-1 bg-transparent text-[11.5px] text-fg-primary placeholder:text-fg-muted focus:outline-none tabular-nums',
            className,
          )}
          {...props}
        />
        {suffix ? (
          <span className="shrink-0 text-[10.5px] text-fg-muted">{suffix}</span>
        ) : null}
      </div>
    );
  },
);

export interface SearchFilterInputProps
  extends Omit<AppInputProps, 'prefix' | 'suffix'> {
  prefixLabel?: string;
  onClear?: () => void;
}

export const SearchFilterInput = forwardRef<
  HTMLInputElement,
  SearchFilterInputProps
>(function SearchFilterInput(
  {
    prefixLabel = 'FILTER //',
    placeholder = '搜索模块或节点...',
    value,
    onClear,
    ...props
  },
  ref,
) {
  const hasValue = typeof value === 'string' && value.length > 0;

  return (
    <AppInput
      ref={ref}
      value={value}
      prefix={prefixLabel}
      placeholder={placeholder}
      suffix={
        hasValue && onClear ? (
          <button
            type="button"
            onClick={onClear}
            aria-label="清空搜索"
            className="flex h-4 w-4 items-center justify-center rounded-[2px] text-fg-muted hover:bg-hover hover:text-fg-primary cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        ) : null
      }
      {...props}
    />
  );
});
