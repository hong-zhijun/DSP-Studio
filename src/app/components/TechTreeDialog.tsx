import { Check, FlaskConical, Lock, Play } from 'lucide-react';
import {
  AppButton,
  AppDialog,
  GameIcon,
  SegmentedBar,
  StateTag,
  toast,
} from '@/components/ui';
import { BELT_SPECS } from '@/data/belts';
import { BUILDINGS_BY_ID } from '@/data/buildings';
import { ITEMS_BY_ID } from '@/data/items';
import { RECIPES_BY_ID } from '@/data/recipes';
import {
  TECH_BY_ID,
  TECH_TREE_LIST,
  canResearchTech,
  type TechDef,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import { selectActiveTech } from '@/services/factoryActions';
import { useAuthStore, useRuntimeStore } from '@/stores';

export interface TechTreeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const TIER_TITLES: Record<1 | 2 | 3 | 4, string> = {
  1: 'TIER 01 // 基础工业与热电起步',
  2: 'TIER 02 // 石油精炼与能量矩阵',
  3: 'TIER 03 // 化工材料与高速垂直物流',
  4: 'TIER 04 // 戴森云太阳帆与无线输电终局',
};

function computeTechProgressRatio(
  tech: TechDef,
  unlocked: boolean,
  progress?: { em_matrix: number; energy_matrix: number },
): number {
  if (unlocked) return 1;
  const totalCost = tech.cost.em_matrix + tech.cost.energy_matrix;
  if (totalCost <= 0) return 1;
  const done =
    Math.min(tech.cost.em_matrix, progress?.em_matrix ?? 0) +
    Math.min(tech.cost.energy_matrix, progress?.energy_matrix ?? 0);
  return Math.max(0, Math.min(1, done / totalCost));
}

export function TechTreeDialog({ open, onOpenChange }: TechTreeDialogProps) {
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const activeTechId = useRuntimeStore((s) => s.global.activeTechId);
  const techProgress = useRuntimeStore((s) => s.global.techProgress);
  const blueRate = useRuntimeStore((s) => s.global.blueRatePerMin);
  const redRate = useRuntimeStore((s) => s.global.redRatePerMin);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const unlockedSet = new Set(unlockedTechIds);

  const handleSelectTech = (tech: TechDef) => {
    if (isVisitor) {
      toast.warning('只读观摩模式不可更改研究目标');
      return;
    }
    selectActiveTech(tech.id);
    toast.success(`已切换当前研究：${tech.name}`, {
      description: '矩阵研究站（科研模式）将自动消耗对应矩阵推进进度。',
    });
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="TECH TREE"
      subtitle={`星际科技树 (${unlockedTechIds.length}/${TECH_TREE_LIST.length})`}
      description="在画布中建造矩阵研究站并切换至「科研模式」，输入蓝糖 / 红糖即可推进当前选定科技。"
      size="xl"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <div className="flex items-center gap-3 text-[11px] text-fg-secondary tabular-nums">
            <span className="inline-flex items-center gap-1">
              <GameIcon
                kind="item"
                id="em_matrix"
                size={14}
                fallbackCode="BLU"
                fallbackTone="blue"
              />
              <span>蓝糖 {blueRate.toFixed(1)}/m</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <GameIcon
                kind="item"
                id="energy_matrix"
                size={14}
                fallbackCode="RED"
                fallbackTone="red"
              />
              <span>红糖 {redRate.toFixed(1)}/m</span>
            </span>
          </div>
          <AppButton size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </AppButton>
        </div>
      }
    >
      <div className="space-y-4">
        {([1, 2, 3, 4] as const).map((tier) => {
          const techs = TECH_TREE_LIST.filter((t) => t.tier === tier);
          return (
            <section key={tier} className="space-y-2">
              <div className="flex items-center justify-between border-b border-subtle pb-1 text-[10.5px] font-semibold tracking-wider text-fg-muted">
                <span>{TIER_TITLES[tier]}</span>
                <span className="tabular-nums">
                  {techs.filter((t) => unlockedSet.has(t.id)).length}/
                  {techs.length}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {techs.map((tech) => {
                  const isUnlocked = unlockedSet.has(tech.id);
                  const isActive = activeTechId === tech.id;
                  const canStart = canResearchTech(tech.id, unlockedTechIds);
                  const prog = techProgress[tech.id];
                  const ratio = computeTechProgressRatio(tech, isUnlocked, prog);

                  return (
                    <div
                      key={tech.id}
                      className={cn(
                        'flex flex-col justify-between gap-2 rounded-[4px] border border-l-2 bg-header p-2.5 transition-colors',
                        isActive
                          ? 'border-teal border-l-teal bg-cell'
                          : isUnlocked
                            ? 'border-subtle border-l-teal/70'
                            : canStart
                              ? 'border-strong border-l-sky'
                              : 'border-subtle border-l-subtle opacity-65',
                      )}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="rounded-[2px] border border-subtle bg-base px-1 py-[1px] text-[9.5px] font-bold text-fg-muted">
                                {tech.code}
                              </span>
                              <span className="truncate text-[12px] font-bold text-fg-primary">
                                {tech.name}
                              </span>
                            </div>
                          </div>
                          {isUnlocked ? (
                            <StateTag tone="teal">DONE</StateTag>
                          ) : isActive ? (
                            <StateTag tone="blue">ACTIVE</StateTag>
                          ) : canStart ? (
                            <StateTag tone="orange">READY</StateTag>
                          ) : (
                            <StateTag tone="muted">LOCKED</StateTag>
                          )}
                        </div>

                        <p className="text-[11px] leading-relaxed text-fg-secondary">
                          {tech.description}
                        </p>

                        {/* Prerequisites */}
                        {tech.prerequisites.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1 text-[10px] text-fg-muted">
                            <span>前置:</span>
                            {tech.prerequisites.map((reqId) => {
                              const req = TECH_BY_ID[reqId];
                              const met = unlockedSet.has(reqId);
                              return (
                                <span
                                  key={reqId}
                                  className={cn(
                                    'rounded-[2px] border px-1 py-[0.5px]',
                                    met
                                      ? 'border-teal/40 text-teal'
                                      : 'border-subtle text-fg-muted',
                                  )}
                                >
                                  {req?.name ?? reqId}
                                </span>
                              );
                            })}
                          </div>
                        ) : null}

                        {/* Unlocked items/buildings preview */}
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {tech.unlockBuildings.map((bId) => {
                            const b = BUILDINGS_BY_ID[bId];
                            return (
                              <span
                                key={bId}
                                className="inline-flex items-center gap-1 rounded-[2px] border border-subtle bg-panel px-1.5 py-[1px] text-[10px] text-fg-primary"
                              >
                                <GameIcon
                                  kind="building"
                                  id={bId}
                                  size={13}
                                  fallbackCode={b.code}
                                  fallbackTone={b.accent}
                                />
                                <span>{b.name}</span>
                              </span>
                            );
                          })}
                          {tech.unlockRecipes.map((rId) => {
                            const r = RECIPES_BY_ID[rId];
                            const out = ITEMS_BY_ID[r.outputs[0].itemId];
                            return (
                              <span
                                key={rId}
                                className="inline-flex items-center gap-1 rounded-[2px] border border-subtle bg-panel px-1.5 py-[1px] text-[10px] text-fg-secondary"
                              >
                                <GameIcon
                                  kind="item"
                                  id={out.id}
                                  size={13}
                                  fallbackCode={out.shortCode}
                                  fallbackTone={out.tone}
                                />
                                <span>{r.name}</span>
                              </span>
                            );
                          })}
                          {tech.unlockBeltTier && tech.unlockBeltTier > 1 ? (
                            <span className="inline-flex items-center rounded-[2px] border border-teal/40 bg-teal-soft px-1.5 py-[1px] text-[10px] font-semibold text-teal">
                              {BELT_SPECS[tech.unlockBeltTier].name} (
                              {BELT_SPECS[tech.unlockBeltTier].ratePerMin}/m)
                            </span>
                          ) : null}
                          {tech.miningBonusMultiplier ? (
                            <span className="inline-flex items-center rounded-[2px] border border-sky/40 bg-sky-soft px-1.5 py-[1px] text-[10px] font-semibold text-sky">
                              矿机采集 +25%
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {/* Footer: Cost, progress & action */}
                      <div className="space-y-1.5 border-t border-subtle pt-2">
                        <div className="flex items-center justify-between gap-2 text-[10.5px] tabular-nums">
                          <div className="flex items-center gap-2">
                            {tech.cost.em_matrix > 0 ? (
                              <span className="inline-flex items-center gap-1 text-sky">
                                <GameIcon
                                  kind="item"
                                  id="em_matrix"
                                  size={13}
                                  fallbackCode="BLU"
                                  fallbackTone="blue"
                                />
                                <span>
                                  {Math.floor(
                                    isUnlocked
                                      ? tech.cost.em_matrix
                                      : (prog?.em_matrix ?? 0),
                                  )}
                                  /{tech.cost.em_matrix}
                                </span>
                              </span>
                            ) : null}
                            {tech.cost.energy_matrix > 0 ? (
                              <span className="inline-flex items-center gap-1 text-danger">
                                <GameIcon
                                  kind="item"
                                  id="energy_matrix"
                                  size={13}
                                  fallbackCode="RED"
                                  fallbackTone="red"
                                />
                                <span>
                                  {Math.floor(
                                    isUnlocked
                                      ? tech.cost.energy_matrix
                                      : (prog?.energy_matrix ?? 0),
                                  )}
                                  /{tech.cost.energy_matrix}
                                </span>
                              </span>
                            ) : null}
                            {tech.cost.em_matrix === 0 &&
                            tech.cost.energy_matrix === 0 ? (
                              <span className="text-teal">初始自动解锁</span>
                            ) : null}
                          </div>

                          {isUnlocked ? (
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-teal">
                              <Check className="h-3 w-3" />
                              已解锁
                            </span>
                          ) : isActive ? (
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-sky">
                              <FlaskConical className="h-3 w-3" />
                              研究中 {Math.round(ratio * 100)}%
                            </span>
                          ) : canStart ? (
                            <AppButton
                              size="xs"
                              variant="primary"
                              disabled={isVisitor}
                              onClick={() => handleSelectTech(tech)}
                            >
                              <Play className="h-3 w-3" />
                              <span>设为研究</span>
                            </AppButton>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] text-fg-muted">
                              <Lock className="h-3 w-3" />
                              需前置科技
                            </span>
                          )}
                        </div>

                        <SegmentedBar
                          value={ratio}
                          segments={10}
                          tone={
                            isUnlocked
                              ? 'teal'
                              : isActive
                                ? 'blue'
                                : canStart
                                  ? 'orange'
                                  : 'muted'
                          }
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </AppDialog>
  );
}
