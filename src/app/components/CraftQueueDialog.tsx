import { CheckCircle2, Hammer, Plus, X } from 'lucide-react';
import {
  AppButton,
  AppDialog,
  GameIcon,
  StateTag,
} from '@/components/ui';
import { ITEMS_BY_ID } from '@/data/items';
import { RECIPES_BY_ID } from '@/data/recipes';
import {
  cancelManualCraft,
  enqueueManualCraft,
} from '@/services/factoryActions';
import { useAuthStore, useRuntimeStore } from '@/stores';

export interface CraftQueueDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CraftQueueDialog({ open, onOpenChange }: CraftQueueDialogProps) {
  const craftQueue = useRuntimeStore((s) => s.global.craftQueue);
  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const headJob = craftQueue[0];
  const headRecipe = headJob ? RECIPES_BY_ID[headJob.recipeId] : undefined;
  const headOutSlot = headRecipe?.outputs[0];
  const headOutItem = headOutSlot ? ITEMS_BY_ID[headOutSlot.itemId] : undefined;

  const totalPendingUnits = craftQueue.reduce(
    (sum, j) => sum + Math.max(0, j.totalCount - j.completedCount),
    0,
  );

  const headProgressPct = headJob
    ? Math.min(
        100,
        Math.round(
          (headJob.progressSec / Math.max(0.1, headJob.durationSec)) * 100,
        ),
      )
    : 0;

  const headRemainingUnits = headJob
    ? Math.max(0, headJob.totalCount - headJob.completedCount)
    : 0;

  const headRemainingSec = headJob
    ? Math.max(
        0,
        headJob.durationSec -
          headJob.progressSec +
          Math.max(0, headRemainingUnits - 1) * headJob.durationSec,
      )
    : 0;

  const headMaxMore = headRecipe
    ? headRecipe.inputs.reduce((minC, slot) => {
        const have = Math.floor(warehouse[slot.itemId] ?? 0);
        return Math.min(minC, Math.floor(have / slot.amount));
      }, Infinity)
    : 0;

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="REPLICATOR"
      subtitle="手动合成进度"
      size="md"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[12px] text-fg-muted">
            关闭本弹窗后，合成任务仍会在后台继续运行
          </span>
          <AppButton size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </AppButton>
        </div>
      }
    >
      {headJob && headRecipe && headOutSlot && headOutItem ? (
        <div className="space-y-3.5">
          {/* Active Head Job Card */}
          <div className="space-y-3 rounded-[4px] border border-teal/50 border-l-2 border-l-teal bg-header p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Hammer className="h-4 w-4 text-teal" />
                <span className="text-[12px] font-bold tracking-wider text-teal uppercase">
                  正在合成
                </span>
                <StateTag tone="teal">队列剩余 {totalPendingUnits} 次</StateTag>
              </div>
              {!isVisitor ? (
                <AppButton
                  size="xs"
                  variant="danger"
                  onClick={() => cancelManualCraft(headJob.id)}
                >
                  <X className="h-3.5 w-3.5" />
                  <span>取消并退料</span>
                </AppButton>
              ) : null}
            </div>

            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[4px] border border-teal/40 bg-cell">
                <GameIcon
                  kind="item"
                  id={headOutItem.id}
                  size={34}
                  alt={headOutItem.name}
                  fallbackCode={headOutItem.shortCode}
                  fallbackTone={headOutItem.tone}
                />
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-baseline justify-between gap-2 tabular-nums">
                  <span className="truncate text-[14px] font-bold text-fg-primary">
                    {headRecipe.name}（{headOutItem.name} ×{headOutSlot.amount}）
                  </span>
                  <span className="shrink-0 text-[13px] font-bold text-teal">
                    {headJob.completedCount + 1} / {headJob.totalCount}
                  </span>
                </div>

                {/* Live Progress Bar */}
                <div className="h-2.5 w-full overflow-hidden rounded-[2px] border border-subtle bg-base">
                  <div
                    className="h-full bg-teal transition-all duration-75"
                    style={{ width: `${headProgressPct}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11.5px] text-fg-secondary tabular-nums">
                  <span>
                    当前进度 <strong className="text-teal">{headProgressPct}%</strong>
                    （单次 {headJob.durationSec.toFixed(1)}s）
                  </span>
                  <span>预计剩余 {headRemainingSec.toFixed(1)}s</span>
                </div>
              </div>
            </div>

            {/* Quick Append Buttons */}
            {!isVisitor ? (
              <div className="flex items-center justify-between gap-2 border-t border-subtle pt-2">
                <span className="text-[11.5px] text-fg-muted">
                  追加同类合成（当前库存可追加 {headMaxMore} 次）
                </span>
                <div className="flex items-center gap-1.5">
                  <AppButton
                    size="xs"
                    disabled={headMaxMore < 1}
                    onClick={() => enqueueManualCraft(headRecipe.id, 1)}
                  >
                    <Plus className="h-3 w-3" />
                    <span>+1</span>
                  </AppButton>
                  <AppButton
                    size="xs"
                    disabled={headMaxMore < 5}
                    onClick={() => enqueueManualCraft(headRecipe.id, 5)}
                  >
                    <Plus className="h-3 w-3" />
                    <span>+5</span>
                  </AppButton>
                </div>
              </div>
            ) : null}
          </div>

          {/* Subsequent Queued Jobs */}
          {craftQueue.length > 1 ? (
            <div className="space-y-1.5">
              <div className="text-[12px] font-bold tracking-wider text-fg-muted">
                PENDING // 等待队列 ({craftQueue.length - 1})
              </div>
              <div className="space-y-1.5">
                {craftQueue.slice(1).map((job) => {
                  const rec = RECIPES_BY_ID[job.recipeId];
                  const outSlot = rec?.outputs[0];
                  const outItem = outSlot
                    ? ITEMS_BY_ID[outSlot.itemId]
                    : undefined;
                  if (!rec || !outSlot || !outItem) return null;
                  const rem = Math.max(0, job.totalCount - job.completedCount);
                  return (
                    <div
                      key={job.id}
                      className="flex items-center justify-between gap-2 rounded-[3px] border border-subtle bg-header px-2.5 py-2 text-[12.5px] tabular-nums"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <GameIcon
                          kind="item"
                          id={outItem.id}
                          size={22}
                          alt={outItem.name}
                          fallbackCode={outItem.shortCode}
                          fallbackTone={outItem.tone}
                        />
                        <span className="truncate font-semibold text-fg-primary">
                          {rec.name}
                        </span>
                        <span className="shrink-0 font-bold text-teal">
                          ×{rem}
                        </span>
                      </div>
                      {!isVisitor ? (
                        <button
                          type="button"
                          aria-label={`取消队列任务 ${rec.name}`}
                          onClick={() => cancelManualCraft(job.id)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] border border-subtle bg-cell px-1.5 py-0.5 text-[11px] text-fg-secondary hover:border-danger hover:bg-danger-soft hover:text-danger"
                        >
                          <X className="h-3 w-3" />
                          <span>取消</span>
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center gap-2.5 rounded-[4px] border border-teal/40 bg-teal-soft px-4 py-8 text-center">
          <CheckCircle2 className="h-8 w-8 text-teal" />
          <div className="text-[14px] font-bold text-fg-primary">
            所有手动合成任务已完成
          </div>
          <p className="text-[12.5px] text-fg-secondary">
            合成产物已自动入库至全局材料仓库，可随时用于建造设施或继续合成。
          </p>
        </div>
      )}
    </AppDialog>
  );
}
