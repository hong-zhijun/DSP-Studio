import { ArrowRight, Check, ChevronDown, Lock } from 'lucide-react';
import { useMemo, useState } from 'react';
import { AppButton, AppPopover, GameIcon, SearchFilterInput } from '@/components/ui';
import { ITEMS_BY_ID } from '@/data/items';
import {
  isBuildingRecipe,
  isLogisticsCarrierRecipe,
  type RecipeDef,
  type RecipeId,
} from '@/data/recipes';
import { getRequiredTechForRecipe } from '@/data/techTree';
import { cn } from '@/lib/cn';

type RecipeCategoryTab = 'all' | 'component' | 'carrier' | 'building';

export interface RecipePickerPopoverProps {
  recipes: RecipeDef[];
  activeRecipeId?: RecipeId;
  unlockedRecipeIds: Set<RecipeId>;
  speedMultiplier?: number;
  disabled?: boolean;
  /** Compact mode for inline canvas nodes, default mode for sidebar inspector */
  variant?: 'node' | 'inspector';
  /** Controlled open state (optional) */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSelect: (recipe: RecipeDef) => void;
}

export function RecipePickerPopover({
  recipes,
  activeRecipeId,
  unlockedRecipeIds,
  speedMultiplier = 1,
  disabled = false,
  variant = 'node',
  open: controlledOpen,
  onOpenChange,
  onSelect,
}: RecipePickerPopoverProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryTab, setCategoryTab] = useState<RecipeCategoryTab>('all');
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;

  const setOpen = (next: boolean) => {
    if (!isControlled) setInternalOpen(next);
    if (!next) {
      setSearchQuery('');
    }
    onOpenChange?.(next);
  };

  const hasBuildingRecipes = useMemo(
    () => recipes.some((r) => isBuildingRecipe(r)),
    [recipes],
  );
  const hasCarrierRecipes = useMemo(
    () => recipes.some((r) => isLogisticsCarrierRecipe(r)),
    [recipes],
  );
  const showCategoryTabs = hasBuildingRecipes || hasCarrierRecipes;
  const showSearch = recipes.length > 10;

  const filteredRecipes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recipes.filter((r) => {
      if (showCategoryTabs && categoryTab !== 'all' && !q) {
        if (categoryTab === 'building' && !isBuildingRecipe(r)) return false;
        if (categoryTab === 'carrier' && !isLogisticsCarrierRecipe(r)) return false;
        if (
          categoryTab === 'component' &&
          (isBuildingRecipe(r) || isLogisticsCarrierRecipe(r))
        ) {
          return false;
        }
      }
      if (!q) return true;
      if (r.name.toLowerCase().includes(q) || r.id.toLowerCase().includes(q)) {
        return true;
      }
      return r.outputs.some((o) => {
        const item = ITEMS_BY_ID[o.itemId];
        return (
          item &&
          (item.name.toLowerCase().includes(q) ||
            item.shortCode.toLowerCase().includes(q))
        );
      });
    });
  }, [recipes, searchQuery, categoryTab, showCategoryTabs]);

  const activeRecipe = activeRecipeId
    ? recipes.find((r) => r.id === activeRecipeId)
    : undefined;
  const activePrimaryOut = activeRecipe?.outputs[0]
    ? ITEMS_BY_ID[activeRecipe.outputs[0].itemId]
    : null;

  const trigger =
    variant === 'node' ? (
      <button
        type="button"
        disabled={disabled}
        className={cn(
          'nodrag nopan flex w-full cursor-pointer items-center justify-between gap-1 rounded-[2px] border border-subtle bg-cell px-1.5 py-[3px] text-[12px] font-semibold leading-tight text-fg-primary transition-colors hover:border-teal hover:bg-hover',
          disabled && 'cursor-not-allowed opacity-55',
        )}
      >
        <span className="truncate">{activeRecipe?.name ?? '选择配方'}</span>
        <ChevronDown className="h-3 w-3 shrink-0 text-fg-muted" />
      </button>
    ) : (
      <button
        type="button"
        disabled={disabled}
        aria-label="选择生产配方"
        className={cn(
          'inline-flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-[3px] border border-strong bg-cell px-2.5 text-[13px] font-semibold text-fg-primary transition-colors hover:border-teal hover:bg-hover focus:outline-none focus:ring-1 focus:ring-teal',
          disabled && 'cursor-not-allowed opacity-50',
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {activePrimaryOut ? (
            <GameIcon
              kind="item"
              id={activePrimaryOut.id}
              size={16}
              alt={activePrimaryOut.name}
              fallbackCode={activePrimaryOut.shortCode}
              fallbackTone={activePrimaryOut.tone}
            />
          ) : null}
          <span className="truncate tabular-nums">
            {activeRecipe
              ? `${activeRecipe.name} (${activeRecipe.durationSec}s)`
              : '选择生产配方...'}
          </span>
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
      </button>
    );

  return (
    <AppPopover
      open={open}
      onOpenChange={setOpen}
      side={variant === 'node' ? 'bottom' : 'left'}
      align={variant === 'node' ? 'start' : 'start'}
      title="RECIPE // 选择生产配方"
      className="nodrag nopan w-[328px] max-w-[92vw] p-2"
      trigger={trigger}
    >
      {showSearch || showCategoryTabs ? (
        <div className="mb-2 space-y-1.5 border-b border-subtle pb-2">
          {showSearch ? (
            <SearchFilterInput
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onClear={() => setSearchQuery('')}
              placeholder="搜索配方 / 建筑 / 运输机..."
            />
          ) : null}
          {showCategoryTabs ? (
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { key: 'all', label: '全部' },
                  { key: 'component', label: '工业零件' },
                  ...(hasCarrierRecipes
                    ? [{ key: 'carrier', label: '物流载具' }]
                    : []),
                  ...(hasBuildingRecipes
                    ? [{ key: 'building', label: '建筑设施' }]
                    : []),
                ] as Array<{ key: RecipeCategoryTab; label: string }>
              ).map((tab) => (
                <AppButton
                  key={tab.key}
                  size="xs"
                  active={categoryTab === tab.key}
                  onClick={() => setCategoryTab(tab.key)}
                >
                  {tab.label}
                </AppButton>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="max-h-[340px] space-y-1.5 overflow-y-auto pr-0.5">
        {open ? (
          filteredRecipes.length > 0 ? (
            filteredRecipes.map((recipe) => {
          const locked = !unlockedRecipeIds.has(recipe.id);
          const isSelected = activeRecipeId === recipe.id;
          const reqTech = locked ? getRequiredTechForRecipe(recipe.id) : undefined;
          const primaryOut = recipe.outputs[0];
          const primaryRatePerMin = primaryOut
            ? ((primaryOut.amount * 60) / recipe.durationSec) * speedMultiplier
            : 0;

          return (
            <button
              key={recipe.id}
              type="button"
              disabled={locked || disabled}
              onClick={() => {
                if (locked || disabled) return;
                onSelect(recipe);
                setOpen(false);
              }}
              className={cn(
                'w-full rounded-[3px] border border-l-2 p-2 text-left transition-colors',
                locked
                  ? 'cursor-not-allowed border-subtle border-l-subtle bg-base/60 opacity-55'
                  : isSelected
                    ? 'cursor-pointer border-teal border-l-teal bg-teal-soft'
                    : 'cursor-pointer border-subtle border-l-strong bg-header hover:border-teal hover:border-l-teal hover:bg-cell',
              )}
            >
              {/* Card Row 1: Output name + check/lock + duration/rate */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <div className="flex shrink-0 items-center gap-0.5">
                    {recipe.outputs.map((outSlot) => {
                      const outItem = ITEMS_BY_ID[outSlot.itemId];
                      return (
                        <GameIcon
                          key={outSlot.itemId}
                          kind="item"
                          id={outItem.id}
                          size={18}
                          alt={outItem.name}
                          fallbackCode={outItem.shortCode}
                          fallbackTone={outItem.tone}
                        />
                      );
                    })}
                  </div>
                  <span
                    className={cn(
                      'truncate text-[13px] font-bold',
                      isSelected ? 'text-teal' : 'text-fg-primary',
                    )}
                  >
                    {recipe.name}
                  </span>
                  {isSelected ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-teal" />
                  ) : null}
                </div>

                {locked ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-[2px] border border-amber/40 bg-amber-soft px-1.5 py-[1px] text-[10px] font-semibold text-amber">
                    <Lock className="h-2.5 w-2.5" />
                    <span>{reqTech?.code ?? 'LOCKED'}</span>
                  </span>
                ) : (
                  <span className="shrink-0 text-[10.5px] font-semibold text-fg-secondary tabular-nums">
                    {recipe.durationSec}s · {primaryRatePerMin.toFixed(0)}/m
                  </span>
                )}
              </div>

              {/* Card Row 2: Materials (Inputs) -> Results (Outputs) */}
              <div className="mt-1.5 flex flex-wrap items-center gap-1 rounded-[2px] border border-subtle bg-base px-1.5 py-1 text-[12px] tabular-nums">
                <div className="flex flex-wrap items-center gap-1">
                  {recipe.inputs.map((slot, idx) => {
                    const inp = ITEMS_BY_ID[slot.itemId];
                    return (
                      <span
                        key={slot.itemId}
                        className="inline-flex items-center gap-1"
                      >
                        {idx > 0 ? (
                          <span className="text-[10px] text-fg-muted">+</span>
                        ) : null}
                        <span className="inline-flex items-center gap-1 rounded-[2px] bg-cell px-1 py-[1px] text-fg-primary">
                          <GameIcon
                            kind="item"
                            id={inp.id}
                            size={15}
                            alt={inp.name}
                            fallbackCode={inp.shortCode}
                            fallbackTone={inp.tone}
                          />
                          <span>{inp.name}</span>
                          <span className="font-bold text-sky">×{slot.amount}</span>
                        </span>
                      </span>
                    );
                  })}
                </div>

                <ArrowRight className="mx-0.5 h-3 w-3 shrink-0 text-teal" />

                <div className="flex flex-wrap items-center gap-1">
                  {recipe.outputs.map((slot, idx) => {
                    const out = ITEMS_BY_ID[slot.itemId];
                    return (
                      <span
                        key={slot.itemId}
                        className="inline-flex items-center gap-1"
                      >
                        {idx > 0 ? (
                          <span className="text-[10px] text-fg-muted">+</span>
                        ) : null}
                        <span className="inline-flex items-center gap-1 rounded-[2px] bg-cell px-1 py-[1px] text-fg-primary">
                          <GameIcon
                            kind="item"
                            id={out.id}
                            size={15}
                            alt={out.name}
                            fallbackCode={out.shortCode}
                            fallbackTone={out.tone}
                          />
                          <span>{out.name}</span>
                          <span className="font-bold text-teal">×{slot.amount}</span>
                        </span>
                      </span>
                    );
                  })}
                </div>
              </div>

              {locked && reqTech ? (
                <div className="mt-1 text-[10px] text-amber">
                  需先研究科技：{reqTech.name}
                </div>
              ) : null}
            </button>
          );
            })
          ) : (
            <div className="rounded-[3px] border border-subtle bg-base px-2.5 py-4 text-center text-[11.5px] text-fg-muted">
              未匹配到相关配方，可清空搜索词重试
            </div>
          )
        ) : null}
      </div>
    </AppPopover>
  );
}
