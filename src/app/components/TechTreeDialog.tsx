import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Backpack,
  Check,
  FlaskConical,
  Globe,
  Infinity as InfinityIcon,
  Layers,
  ListOrdered,
  Plane,
  Play,
  Plus,
  Sun,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import {
  AppButton,
  AppDialog,
  AppTooltip,
  GameIcon,
  IconButton,
  SegmentedBar,
  StateTag,
} from '@/components/ui';
import { BELT_SPECS } from '@/data/belts';
import { BUILDINGS_BY_ID } from '@/data/buildings';
import { ITEMS_BY_ID } from '@/data/items';
import { RECIPES_BY_ID } from '@/data/recipes';
import { SORTER_SPECS } from '@/data/sorters';
import { getSolarSystemPlanetTemplate } from '@/data/starterPlanet';
import {
  MAX_RESEARCH_QUEUE,
  TECH_BY_ID,
  TECH_TREE_LIST,
  buildEnqueuedResearchQueue,
  canResearchTech,
  computeTechPrerequisiteChain,
  getEffectiveMiningMultiplier,
  getInfiniteTechLevel,
  getLogisticsBonusMultiplier,
  getLogisticsCarrierMultiplier,
  getRayTransmissionEfficiency,
  getRequiredTechMatrices,
  getResearchSpeedMultiplier,
  getVeinConsumptionRatio,
  isVictoryUnlocked,
  removeTechAndDependentsFromQueue,
  reorderResearchQueue,
  type TechDef,
  type TechId,
  type TechTier,
} from '@/data/techTree';
import type { TechProgressEntry } from '@/engine/protocol';
import { cn } from '@/lib/cn';
import {
  clearResearchQueue,
  enqueueResearchTech,
  removeResearchQueueTech,
  reorderResearchQueueTech,
} from '@/services/factoryActions';
import { useAuthStore, useRuntimeStore } from '@/stores';

export interface TechTreeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const EMPTY_TECH_QUEUE: readonly TechId[] = [];

const TIER_ORDER: readonly TechTier[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

const TIER_TITLES: Record<TechTier, string> = {
  1: 'TIER 01 // 基础工业与热电起步',
  2: 'TIER 02 // 石油精炼与能量矩阵',
  3: 'TIER 03 // 化工材料与高速垂直物流',
  4: 'TIER 04 // 戴森云太阳帆与无线输电',
  5: 'TIER 05 // 钢材半导体与行星际探索',
  6: 'TIER 06 // 结构矩阵、星际物流与核聚变',
  7: 'TIER 07 // 信息矩阵、气巨开采与永久戴森壳',
  8: 'TIER 08 // 量子芯片、粒子对撞与引力矩阵',
  9: 'TIER 09 // 反物质人造恒星与宇宙探索终局',
  10: 'TIER 10 // 宇宙矩阵无限增益科技',
};

const REGULAR_TECH_COUNT = TECH_TREE_LIST.filter((t) => !t.isInfinite).length;

function computeTechProgressRatio(
  tech: TechDef,
  unlocked: boolean,
  progress?: TechProgressEntry,
  infiniteTechLevels?: Partial<Record<TechId, number>>,
): number {
  if (unlocked && !tech.isInfinite) return 1;
  const reqs = getRequiredTechMatrices(tech, infiniteTechLevels);
  const totalCost = reqs.reduce((sum, r) => sum + r.cost, 0);
  if (totalCost <= 0) return 1;
  const done = reqs.reduce(
    (sum, r) => sum + Math.min(r.cost, progress?.[r.itemId] ?? 0),
    0,
  );
  return Math.max(0, Math.min(1, done / totalCost));
}

function getInfiniteBonusSummary(
  techId: TechId,
  unlockedTechIds: readonly TechId[],
  infiniteTechLevels: Partial<Record<TechId, number>>,
): string | null {
  switch (techId) {
    case 'inf_vein_utilization': {
      const lv = getInfiniteTechLevel(infiniteTechLevels, 'inf_vein_utilization');
      const mul = getEffectiveMiningMultiplier(unlockedTechIds, infiniteTechLevels);
      const consumePct = (
        getVeinConsumptionRatio(infiniteTechLevels) * 100
      ).toFixed(1);
      return `采集倍率 ×${mul.toFixed(2)} (+${lv * 10}%) · 矿脉单矿消耗率 ${consumePct}%`;
    }
    case 'inf_ray_transmission': {
      const eff = getRayTransmissionEfficiency(infiniteTechLevels);
      return `实时射线传输效率 ${(eff * 100).toFixed(1)}%`;
    }
    case 'inf_logistics_carrier': {
      const carrier = getLogisticsCarrierMultiplier(infiniteTechLevels);
      const total = getLogisticsBonusMultiplier(unlockedTechIds) * carrier;
      return `实时载具总运力 ×${total.toFixed(2)}（无限 ×${carrier.toFixed(2)}）`;
    }
    case 'inf_research_speed': {
      const mul = getResearchSpeedMultiplier(infiniteTechLevels);
      return `实时研究站上传倍率 ×${mul.toFixed(2)}`;
    }
    default:
      return null;
  }
}

export function TechTreeDialog({ open, onOpenChange }: TechTreeDialogProps) {
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const infiniteTechLevels = useRuntimeStore((s) => s.global.infiniteTechLevels);
  const totalUniverseMatrixUploaded = useRuntimeStore(
    (s) => s.global.totalUniverseMatrixUploaded ?? 0,
  );
  const activeTechId = useRuntimeStore((s) => s.global.activeTechId);
  const rawResearchQueue = useRuntimeStore((s) => s.global.researchQueue);
  const techProgress = useRuntimeStore((s) => s.global.techProgress);
  const blueRate = useRuntimeStore((s) => s.global.blueRatePerMin);
  const redRate = useRuntimeStore((s) => s.global.redRatePerMin);
  const yellowRate = useRuntimeStore((s) => s.global.yellowRatePerMin ?? 0);
  const purpleRate = useRuntimeStore((s) => s.global.purpleRatePerMin ?? 0);
  const greenRate = useRuntimeStore((s) => s.global.greenRatePerMin ?? 0);
  const whiteRate = useRuntimeStore((s) => s.global.whiteRatePerMin ?? 0);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const researchQueue = rawResearchQueue ?? EMPTY_TECH_QUEUE;
  const unlockedSet = new Set(unlockedTechIds);
  const queueIndexById = new Map<TechId, number>();
  researchQueue.forEach((id, idx) => {
    queueIndexById.set(id, idx);
  });
  const victoryUnlocked = isVictoryUnlocked(unlockedTechIds);
  const totalInfiniteLevels = Object.values(infiniteTechLevels ?? {}).reduce<number>(
    (sum, lv) =>
      sum + (typeof lv === 'number' && Number.isFinite(lv) && lv > 0 ? Math.floor(lv) : 0),
    0,
  );
  const totalWhiteUploaded = Math.floor(totalUniverseMatrixUploaded);

  const buildRemoveTooltip = (techId: TechId, techName: string): string => {
    if (isVisitor) return '只读观摩模式不可修改科研队列';
    const preview = removeTechAndDependentsFromQueue(
      techId,
      researchQueue,
      unlockedTechIds,
    );
    const cascaded = preview.removedTechIds.filter((id) => id !== techId);
    if (cascaded.length > 0) {
      const names = cascaded
        .map((id) => TECH_BY_ID[id]?.name ?? id)
        .join('、');
      return `移出「${techName}」（将级联移出 ${cascaded.length} 项后置依赖：${names}）`;
    }
    return `从科研队列移出「${techName}」`;
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="TECH TREE"
      subtitle={`星际科技树 (${unlockedTechIds.length}/${REGULAR_TECH_COUNT}${totalInfiniteLevels > 0 ? ` · ∞Lv.${totalInfiniteLevels}` : ''})${victoryUnlocked ? ' · ★ MISSION COMPLETE' : ''}`}
      description={`在画布中建造矩阵研究站 / 自演化研究站并切换至「科研模式」，通过传送带向左侧对应端口输入各色矩阵（按课题成本比例同步消耗），支持最多 ${MAX_RESEARCH_QUEUE} 项科研队列自动续研。`}
      size="xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-fg-secondary tabular-nums">
            <span className="inline-flex items-center gap-1 text-sky">
              <GameIcon
                kind="item"
                id="em_matrix"
                size={14}
                fallbackCode="BLU"
                fallbackTone="blue"
              />
              <span>蓝糖 {blueRate.toFixed(1)}/m</span>
            </span>
            <span className="inline-flex items-center gap-1 text-danger">
              <GameIcon
                kind="item"
                id="energy_matrix"
                size={14}
                fallbackCode="RED"
                fallbackTone="red"
              />
              <span>红糖 {redRate.toFixed(1)}/m</span>
            </span>
            <span className="inline-flex items-center gap-1 text-amber">
              <GameIcon
                kind="item"
                id="structure_matrix"
                size={14}
                fallbackCode="YLW"
                fallbackTone="orange"
              />
              <span>黄糖 {yellowRate.toFixed(1)}/m</span>
            </span>
            <span className="inline-flex items-center gap-1 text-quantum">
              <GameIcon
                kind="item"
                id="information_matrix"
                size={14}
                fallbackCode="PRP"
                fallbackTone="purple"
              />
              <span>紫糖 {purpleRate.toFixed(1)}/m</span>
            </span>
            <span className="inline-flex items-center gap-1 text-teal">
              <GameIcon
                kind="item"
                id="gravity_matrix"
                size={14}
                fallbackCode="GRN"
                fallbackTone="teal"
              />
              <span>绿糖 {greenRate.toFixed(1)}/m</span>
            </span>
            <span className="inline-flex items-center gap-1 text-fg-primary">
              <GameIcon
                kind="item"
                id="universe_matrix"
                size={14}
                fallbackCode="WHT"
                fallbackTone="blue"
              />
              <span>白糖 {whiteRate.toFixed(1)}/m</span>
            </span>
          </div>
          <AppButton size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </AppButton>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Top 6-Color Matrix Live Telemetry Strip */}
        <div className="space-y-1.5 rounded-[4px] border border-subtle bg-header px-3 py-2 text-[11.5px] tabular-nums">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold tracking-wider text-fg-muted">
              MATRIX TELEMETRY // 六色矩阵实时产速与白糖汇总
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-sky/40 bg-sky-soft px-1.5 py-[1px] text-[10.5px] font-semibold text-sky">
                <GameIcon
                  kind="item"
                  id="universe_matrix"
                  size={12}
                  fallbackCode="WHT"
                  fallbackTone="blue"
                />
                <span>累计上传白糖: {totalWhiteUploaded.toLocaleString()}</span>
              </span>
              {totalInfiniteLevels > 0 ? (
                <StateTag tone="purple">
                  无限科技总级数 Lv.{totalInfiniteLevels}
                </StateTag>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 border-t border-subtle pt-1.5">
            <span className="inline-flex items-center gap-1 font-semibold text-sky">
              <GameIcon
                kind="item"
                id="em_matrix"
                size={14}
                fallbackCode="BLU"
                fallbackTone="blue"
              />
              <span>蓝糖 {blueRate.toFixed(1)}/m</span>
            </span>
            <span className="inline-flex items-center gap-1 font-semibold text-danger">
              <GameIcon
                kind="item"
                id="energy_matrix"
                size={14}
                fallbackCode="RED"
                fallbackTone="red"
              />
              <span>红糖 {redRate.toFixed(1)}/m</span>
            </span>
            <span className="inline-flex items-center gap-1 font-semibold text-amber">
              <GameIcon
                kind="item"
                id="structure_matrix"
                size={14}
                fallbackCode="YLW"
                fallbackTone="orange"
              />
              <span>黄糖 {yellowRate.toFixed(1)}/m</span>
            </span>
            <span className="inline-flex items-center gap-1 font-semibold text-quantum">
              <GameIcon
                kind="item"
                id="information_matrix"
                size={14}
                fallbackCode="PRP"
                fallbackTone="purple"
              />
              <span>紫糖 {purpleRate.toFixed(1)}/m</span>
            </span>
            <span className="inline-flex items-center gap-1 font-semibold text-teal">
              <GameIcon
                kind="item"
                id="gravity_matrix"
                size={14}
                fallbackCode="GRN"
                fallbackTone="teal"
              />
              <span>绿糖 {greenRate.toFixed(1)}/m</span>
            </span>
            <span className="inline-flex items-center gap-1 font-semibold text-fg-primary">
              <GameIcon
                kind="item"
                id="universe_matrix"
                size={14}
                fallbackCode="WHT"
                fallbackTone="blue"
              />
              <span>白糖 {whiteRate.toFixed(1)}/m</span>
            </span>
          </div>
        </div>

        {/* Research Queue Panel */}
        <section className="space-y-2 rounded-[4px] border border-subtle bg-header p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold tracking-wider text-fg-muted tabular-nums">
              <ListOrdered className="h-3.5 w-3.5 text-quantum" />
              <span>
                RESEARCH QUEUE // 科研队列 ({researchQueue.length}/
                {MAX_RESEARCH_QUEUE})
              </span>
            </span>
            {researchQueue.length > 0 && !isVisitor ? (
              <AppButton
                size="xs"
                variant="ghost"
                className="h-6 px-1.5 text-[11px] text-fg-secondary hover:border-danger/50 hover:bg-danger-soft hover:text-danger"
                onClick={clearResearchQueue}
              >
                <Trash2 className="h-3 w-3" />
                <span>[清空队列]</span>
              </AppButton>
            ) : null}
          </div>

          {researchQueue.length === 0 ? (
            <p className="text-[11px] text-fg-muted">
              队列为空 · 点击下方任意未解锁科技（含锁定的后置科技）可自动连带前置按序排入队列
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
              {researchQueue.map((techId, idx) => {
                const qTech = TECH_BY_ID[techId];
                if (!qTech) return null;
                const isHead = idx === 0;
                const qRatio = computeTechProgressRatio(
                  qTech,
                  false,
                  techProgress[techId],
                  infiniteTechLevels,
                );
                const qPct = Math.round(qRatio * 100);
                const qNextLv = qTech.isInfinite
                  ? getInfiniteTechLevel(infiniteTechLevels, techId) + 1
                  : null;
                const qDisplayName =
                  qNextLv !== null ? `${qTech.name} Lv.${qNextLv}` : qTech.name;
                const removeTooltip = buildRemoveTooltip(techId, qDisplayName);

                if (isHead) {
                  return (
                    <div
                      key={techId}
                      className="flex items-center justify-between gap-2 rounded-[3px] border border-l-2 border-teal border-l-teal bg-cell px-2 py-1.5"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="shrink-0 text-[10.5px] font-bold text-teal tabular-nums">
                          #1
                        </span>
                        <span className="shrink-0 rounded-[2px] border border-teal/40 bg-teal-soft px-1 py-[0.5px] text-[9.5px] font-bold text-teal">
                          {qTech.code}
                        </span>
                        <span className="truncate text-[11.5px] font-semibold text-fg-primary">
                          {qDisplayName}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="text-[10.5px] font-semibold text-sky tabular-nums">
                          {qPct}%
                        </span>
                        <IconButton
                          size="xs"
                          variant="ghost"
                          className="h-5 w-5 text-fg-muted hover:bg-danger-soft hover:text-danger"
                          disabled={isVisitor}
                          tooltip={removeTooltip}
                          tooltipSide="top"
                          aria-label={`移出 ${qTech.name}`}
                          onClick={() => removeResearchQueueTech(techId)}
                        >
                          <X className="h-3 w-3" />
                        </IconButton>
                      </div>
                    </div>
                  );
                }

                const canMoveUp = reorderResearchQueue(
                  techId,
                  researchQueue,
                  unlockedTechIds,
                  'up',
                ).moved;
                const canMoveDown = reorderResearchQueue(
                  techId,
                  researchQueue,
                  unlockedTechIds,
                  'down',
                ).moved;
                const canPinTop = canResearchTech(techId, unlockedTechIds);

                const upTooltip = isVisitor
                  ? '只读观摩模式不可调整科研队列'
                  : canMoveUp
                    ? '上移一位'
                    : '无法上移：前一项为该科技的前置依赖';
                const downTooltip = isVisitor
                  ? '只读观摩模式不可调整科研队列'
                  : canMoveDown
                    ? '下移一位'
                    : idx === researchQueue.length - 1
                      ? '已处于队列末尾'
                      : '无法下移：后一项依赖此科技作为前置';
                const topTooltip = isVisitor
                  ? '只读观摩模式不可调整科研队列'
                  : canPinTop
                    ? '置顶立即研究（切换为 #1）'
                    : '前置科技尚未解锁，暂不可置顶立即研究';

                return (
                  <div
                    key={techId}
                    className="flex items-center justify-between gap-2 rounded-[3px] border border-l-2 border-strong border-l-quantum bg-panel px-2 py-1.5"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="shrink-0 text-[10.5px] font-bold text-quantum tabular-nums">
                        #{idx + 1}
                      </span>
                      <span className="shrink-0 rounded-[2px] border border-subtle bg-base px-1 py-[0.5px] text-[9.5px] font-bold text-fg-muted">
                        {qTech.code}
                      </span>
                      <span className="truncate text-[11.5px] font-medium text-fg-primary">
                        {qDisplayName}
                      </span>
                      {qRatio > 0 ? (
                        <span className="shrink-0 text-[10px] font-semibold text-fg-secondary tabular-nums">
                          {qPct}%
                        </span>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <AppTooltip content={upTooltip} side="top">
                        <span className="inline-flex">
                          <IconButton
                            size="xs"
                            variant="ghost"
                            className="h-5 w-5"
                            disabled={isVisitor || !canMoveUp}
                            aria-label={`上移 ${qTech.name}`}
                            onClick={() =>
                              reorderResearchQueueTech(techId, 'up')
                            }
                          >
                            <ArrowUp className="h-3 w-3" />
                          </IconButton>
                        </span>
                      </AppTooltip>
                      <AppTooltip content={downTooltip} side="top">
                        <span className="inline-flex">
                          <IconButton
                            size="xs"
                            variant="ghost"
                            className="h-5 w-5"
                            disabled={isVisitor || !canMoveDown}
                            aria-label={`下移 ${qTech.name}`}
                            onClick={() =>
                              reorderResearchQueueTech(techId, 'down')
                            }
                          >
                            <ArrowDown className="h-3 w-3" />
                          </IconButton>
                        </span>
                      </AppTooltip>
                      <AppTooltip content={topTooltip} side="top">
                        <span className="inline-flex">
                          <IconButton
                            size="xs"
                            variant="ghost"
                            className="h-5 w-5 text-teal hover:bg-teal-soft hover:text-teal"
                            disabled={isVisitor || !canPinTop}
                            aria-label={`置顶研究 ${qTech.name}`}
                            onClick={() =>
                              reorderResearchQueueTech(techId, 'top')
                            }
                          >
                            <ArrowUpToLine className="h-3 w-3" />
                          </IconButton>
                        </span>
                      </AppTooltip>
                      <IconButton
                        size="xs"
                        variant="ghost"
                        className="h-5 w-5 text-fg-muted hover:bg-danger-soft hover:text-danger"
                        disabled={isVisitor}
                        tooltip={removeTooltip}
                        tooltipSide="top"
                        aria-label={`移出 ${qTech.name}`}
                        onClick={() => removeResearchQueueTech(techId)}
                      >
                        <X className="h-3 w-3" />
                      </IconButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {TIER_ORDER.map((tier) => {
          const techs = TECH_TREE_LIST.filter((t) => t.tier === tier);
          return (
            <section key={tier} className="space-y-2">
              <div className="flex items-center justify-between border-b border-subtle pb-1 text-[10.5px] font-semibold tracking-wider text-fg-muted">
                <span>{TIER_TITLES[tier]}</span>
                <span className="tabular-nums">
                  {tier === 10
                    ? `总计 Lv.${totalInfiniteLevels}`
                    : `${techs.filter((t) => unlockedSet.has(t.id)).length}/${techs.length}`}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {techs.map((tech) => {
                  const isInfinite = tech.isInfinite === true;
                  const infiniteLevel = isInfinite
                    ? getInfiniteTechLevel(infiniteTechLevels, tech.id)
                    : 0;
                  const isUnlocked = !isInfinite && unlockedSet.has(tech.id);
                  const queueIndex = queueIndexById.get(tech.id) ?? -1;
                  const isActive =
                    queueIndex === 0 ||
                    (researchQueue.length === 0 && activeTechId === tech.id);
                  const canStart = canResearchTech(tech.id, unlockedTechIds);
                  const prog = techProgress[tech.id];
                  const ratio = computeTechProgressRatio(
                    tech,
                    isUnlocked,
                    prog,
                    infiniteTechLevels,
                  );
                  const planetRewardSlots = Array.from(
                    new Set([
                      ...(tech.unlockPlanetSlots ?? []),
                      ...(tech.unlockPlanetSlot ? [tech.unlockPlanetSlot] : []),
                    ]),
                  );
                  const planetRewards = planetRewardSlots
                    .map((slot) => getSolarSystemPlanetTemplate(slot))
                    .filter((tpl): tpl is NonNullable<typeof tpl> => Boolean(tpl));

                  const requiredMatrices = getRequiredTechMatrices(
                    tech,
                    infiniteTechLevels,
                  );
                  const costByItem = new Map(
                    requiredMatrices.map((m) => [m.itemId, m.cost]),
                  );
                  const emCost = costByItem.get('em_matrix') ?? 0;
                  const enCost = costByItem.get('energy_matrix') ?? 0;
                  const stCost = costByItem.get('structure_matrix') ?? 0;
                  const infCost = costByItem.get('information_matrix') ?? 0;
                  const grCost = costByItem.get('gravity_matrix') ?? 0;
                  const unCost = costByItem.get('universe_matrix') ?? 0;
                  const isFree = requiredMatrices.length === 0;
                  const isVictory = tech.isVictoryTech === true;
                  const infiniteBonusLabel = isInfinite
                    ? getInfiniteBonusSummary(
                        tech.id,
                        unlockedTechIds,
                        infiniteTechLevels,
                      )
                    : null;

                  const chainPreview =
                    !isUnlocked && !isActive && queueIndex < 0 && !canStart
                      ? (() => {
                          const chain = computeTechPrerequisiteChain(
                            tech.id,
                            unlockedTechIds,
                          );
                          const enqueueRes = buildEnqueuedResearchQueue(
                            tech.id,
                            researchQueue,
                            unlockedTechIds,
                            'append',
                          );
                          return { chain, enqueueRes };
                        })()
                      : null;

                  return (
                    <div
                      key={tech.id}
                      className={cn(
                        'flex flex-col justify-between gap-2 rounded-[4px] border border-l-2 bg-header p-2.5 transition-colors',
                        isVictory && 'md:col-span-2',
                        isVictory && isUnlocked
                          ? 'border-teal border-l-teal bg-teal-soft'
                          : isActive
                            ? 'border-teal border-l-teal bg-cell'
                            : queueIndex > 0
                              ? 'border-strong border-l-quantum bg-cell/50'
                              : isUnlocked
                                ? 'border-subtle border-l-teal/70'
                                : isVictory && canStart
                                  ? 'border-teal border-l-teal bg-cell'
                                  : canStart
                                    ? 'border-strong border-l-sky'
                                    : 'border-subtle border-l-subtle opacity-80',
                      )}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={cn(
                                  'rounded-[2px] border px-1 py-[1px] text-[9.5px] font-bold',
                                  isVictory
                                    ? 'border-teal/50 bg-teal-soft text-teal'
                                    : isInfinite
                                      ? 'border-quantum/50 bg-quantum-soft text-quantum'
                                      : 'border-subtle bg-base text-fg-muted',
                                )}
                              >
                                {tech.code}
                              </span>
                              {isVictory ? (
                                <Trophy className="h-3.5 w-3.5 shrink-0 text-teal" />
                              ) : isInfinite ? (
                                <InfinityIcon className="h-3.5 w-3.5 shrink-0 text-quantum" />
                              ) : null}
                              <span className="truncate text-[12px] font-bold text-fg-primary">
                                {tech.name}
                              </span>
                              {isVictory ? (
                                <StateTag tone="teal" bordered>
                                  ★ 终局通关
                                </StateTag>
                              ) : isInfinite ? (
                                <>
                                  <StateTag tone="purple" bordered>
                                    Lv.{infiniteLevel}
                                  </StateTag>
                                  <span className="text-[10px] font-semibold text-fg-muted tabular-nums">
                                    → Lv.{infiniteLevel + 1}
                                  </span>
                                </>
                              ) : null}
                            </div>
                          </div>
                          {isUnlocked ? (
                            <StateTag tone="teal">
                              {isVictory ? '★ COMPLETE' : 'DONE'}
                            </StateTag>
                          ) : isActive ? (
                            <StateTag tone="blue">
                              {isInfinite ? `LV.${infiniteLevel + 1} #1` : 'ACTIVE #1'}
                            </StateTag>
                          ) : queueIndex > 0 ? (
                            <StateTag tone="purple">
                              QUEUE #{queueIndex + 1}
                            </StateTag>
                          ) : canStart ? (
                            <StateTag tone={isInfinite ? 'purple' : 'orange'}>
                              {isInfinite ? 'REPEAT' : 'READY'}
                            </StateTag>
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
                              const reqQueued = queueIndexById.has(reqId);
                              return (
                                <span
                                  key={reqId}
                                  className={cn(
                                    'rounded-[2px] border px-1 py-[0.5px]',
                                    met
                                      ? 'border-teal/40 text-teal'
                                      : reqQueued
                                        ? 'border-quantum/40 text-quantum'
                                        : 'border-subtle text-fg-muted',
                                  )}
                                >
                                  {req?.name ?? reqId}
                                </span>
                              );
                            })}
                          </div>
                        ) : null}

                        {/* Unlocked rewards preview */}
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {infiniteBonusLabel ? (
                            <span className="inline-flex items-center gap-1 rounded-[2px] border border-quantum/50 bg-quantum-soft px-1.5 py-[1px] text-[10px] font-semibold text-quantum tabular-nums">
                              <InfinityIcon className="h-3 w-3 shrink-0" />
                              <span>{infiniteBonusLabel}</span>
                            </span>
                          ) : null}
                          {planetRewards.map((planetReward) => (
                            <span
                              key={planetReward.id}
                              className="inline-flex items-center gap-1 rounded-[2px] border border-sky/50 bg-sky-soft px-1.5 py-[1px] text-[10px] font-semibold text-sky"
                            >
                              <Globe className="h-3 w-3 shrink-0" />
                              <span>
                                解锁 [{planetReward.code}] {planetReward.name}
                                {planetReward.starSystem !== 'home' ? ' · ✦ 外星系' : ''}
                              </span>
                            </span>
                          ))}
                          {tech.beltStackCap && tech.beltStackCap > 1 ? (
                            <span className="inline-flex items-center gap-1 rounded-[2px] border border-sky/50 bg-sky-soft px-1.5 py-[1px] text-[10px] font-semibold text-sky tabular-nums">
                              <Layers className="h-3 w-3 shrink-0" />
                              <span>
                                集装上限 ×{tech.beltStackCap}（蓝带 {900 * tech.beltStackCap}/m）
                              </span>
                            </span>
                          ) : null}
                          {tech.backpackSlotCap ? (
                            <span className="inline-flex items-center gap-1 rounded-[2px] border border-quantum/50 bg-quantum-soft px-1.5 py-[1px] text-[10px] font-semibold text-quantum">
                              <Backpack className="h-3 w-3 shrink-0" />
                              <span>背包扩容至 {tech.backpackSlotCap} 格</span>
                            </span>
                          ) : null}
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
                          {tech.unlockSorterTier && tech.unlockSorterTier > 1 ? (
                            <span className="inline-flex items-center rounded-[2px] border border-quantum/40 bg-quantum-soft px-1.5 py-[1px] text-[10px] font-semibold text-quantum">
                              {SORTER_SPECS[tech.unlockSorterTier].shortLabel} (
                              {SORTER_SPECS[tech.unlockSorterTier].scalesWithStack
                                ? '900×集装/m'
                                : `${SORTER_SPECS[tech.unlockSorterTier].ratePerMin}/m`}
                              )
                            </span>
                          ) : null}
                          {tech.processorStackCap && tech.processorStackCap > 1 ? (
                            <span className="inline-flex items-center rounded-[2px] border border-teal/40 bg-teal-soft px-1.5 py-[1px] text-[10px] font-semibold text-teal">
                              加工阵列 ×{tech.processorStackCap}
                            </span>
                          ) : null}
                          {tech.verticalStackCap && tech.verticalStackCap > 2 ? (
                            <span className="inline-flex items-center rounded-[2px] border border-teal/40 bg-teal-soft px-1.5 py-[1px] text-[10px] font-semibold text-teal">
                              垂直堆叠 {tech.verticalStackCap} 层
                            </span>
                          ) : null}
                          {tech.miningBonusMultiplier &&
                          tech.miningBonusMultiplier > 1 ? (
                            <span className="inline-flex items-center rounded-[2px] border border-sky/40 bg-sky-soft px-1.5 py-[1px] text-[10px] font-semibold text-sky tabular-nums">
                              采集效率 ×{tech.miningBonusMultiplier} (+
                              {Math.round((tech.miningBonusMultiplier - 1) * 100)}%)
                            </span>
                          ) : null}
                          {tech.unlockReceiverPhoton ? (
                            <span className="inline-flex items-center gap-1 rounded-[2px] border border-amber/50 bg-amber-soft px-1.5 py-[1px] text-[10px] font-semibold text-amber">
                              <Sun className="h-3 w-3 shrink-0" />
                              <span>
                                ☀ 解锁射线接收站「光子生成模式」与引力透镜催化
                              </span>
                            </span>
                          ) : null}
                          {tech.logisticsBonusMultiplier &&
                          tech.logisticsBonusMultiplier > 1 ? (
                            <span className="inline-flex items-center gap-1 rounded-[2px] border border-quantum/50 bg-quantum-soft px-1.5 py-[1px] text-[10px] font-semibold text-quantum tabular-nums">
                              <Plane className="h-3 w-3 shrink-0" />
                              <span>
                                ✈ 物流机/星际船运力 ×{tech.logisticsBonusMultiplier}
                              </span>
                            </span>
                          ) : null}
                          {isVictory ? (
                            <span className="inline-flex items-center gap-1 rounded-[2px] border border-teal/60 bg-teal-soft px-1.5 py-[1px] text-[10px] font-bold text-teal">
                              <Trophy className="h-3 w-3 shrink-0" />
                              <span>★ 点亮宇宙探索通关荣耀徽章</span>
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {/* Footer: 6-Color Cost, progress & action */}
                      <div className="space-y-1.5 border-t border-subtle pt-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] tabular-nums">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            {emCost > 0 ? (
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
                                    isUnlocked ? emCost : (prog?.em_matrix ?? 0),
                                  )}
                                  /{emCost}
                                </span>
                              </span>
                            ) : null}
                            {enCost > 0 ? (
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
                                    isUnlocked ? enCost : (prog?.energy_matrix ?? 0),
                                  )}
                                  /{enCost}
                                </span>
                              </span>
                            ) : null}
                            {stCost > 0 ? (
                              <span className="inline-flex items-center gap-1 text-amber">
                                <GameIcon
                                  kind="item"
                                  id="structure_matrix"
                                  size={13}
                                  fallbackCode="YLW"
                                  fallbackTone="orange"
                                />
                                <span>
                                  {Math.floor(
                                    isUnlocked
                                      ? stCost
                                      : (prog?.structure_matrix ?? 0),
                                  )}
                                  /{stCost}
                                </span>
                              </span>
                            ) : null}
                            {infCost > 0 ? (
                              <span className="inline-flex items-center gap-1 text-quantum">
                                <GameIcon
                                  kind="item"
                                  id="information_matrix"
                                  size={13}
                                  fallbackCode="PRP"
                                  fallbackTone="purple"
                                />
                                <span>
                                  {Math.floor(
                                    isUnlocked
                                      ? infCost
                                      : (prog?.information_matrix ?? 0),
                                  )}
                                  /{infCost}
                                </span>
                              </span>
                            ) : null}
                            {grCost > 0 ? (
                              <span className="inline-flex items-center gap-1 text-teal">
                                <GameIcon
                                  kind="item"
                                  id="gravity_matrix"
                                  size={13}
                                  fallbackCode="GRN"
                                  fallbackTone="teal"
                                />
                                <span>
                                  {Math.floor(
                                    isUnlocked
                                      ? grCost
                                      : (prog?.gravity_matrix ?? 0),
                                  )}
                                  /{grCost}
                                </span>
                              </span>
                            ) : null}
                            {unCost > 0 ? (
                              <span className="inline-flex items-center gap-1 rounded-[2px] border border-sky/40 bg-sky-soft px-1.5 py-[1px] font-semibold text-sky">
                                <GameIcon
                                  kind="item"
                                  id="universe_matrix"
                                  size={13}
                                  fallbackCode="WHT"
                                  fallbackTone="blue"
                                />
                                <span>
                                  {Math.floor(
                                    isUnlocked
                                      ? unCost
                                      : (prog?.universe_matrix ?? 0),
                                  )}
                                  /{unCost}
                                </span>
                              </span>
                            ) : null}
                            {isFree ? (
                              <span className="text-teal">初始自动解锁</span>
                            ) : null}
                          </div>

                          {isUnlocked ? (
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-teal">
                              <Check className="h-3 w-3" />
                              已解锁
                            </span>
                          ) : isActive ? (
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-sky tabular-nums">
                                <FlaskConical className="h-3 w-3" />
                                研究中 {Math.round(ratio * 100)}%
                              </span>
                              <AppTooltip
                                content={buildRemoveTooltip(tech.id, tech.name)}
                                side="top"
                              >
                                <span className="inline-flex">
                                  <AppButton
                                    size="xs"
                                    variant="ghost"
                                    className="h-6 px-1.5 text-[10.5px] text-fg-secondary hover:border-danger/50 hover:bg-danger-soft hover:text-danger"
                                    disabled={isVisitor}
                                    onClick={() =>
                                      removeResearchQueueTech(tech.id)
                                    }
                                  >
                                    <X className="h-3 w-3" />
                                    <span>移出</span>
                                  </AppButton>
                                </span>
                              </AppTooltip>
                            </div>
                          ) : queueIndex > 0 ? (
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-quantum tabular-nums">
                                排队 #{queueIndex + 1}
                              </span>
                              {canStart ? (
                                <AppButton
                                  size="xs"
                                  variant="default"
                                  className="h-6 px-1.5 text-[10.5px]"
                                  disabled={isVisitor}
                                  onClick={() =>
                                    reorderResearchQueueTech(tech.id, 'top')
                                  }
                                >
                                  <ArrowUpToLine className="h-3 w-3 text-teal" />
                                  <span>置顶</span>
                                </AppButton>
                              ) : null}
                              <AppTooltip
                                content={buildRemoveTooltip(tech.id, tech.name)}
                                side="top"
                              >
                                <span className="inline-flex">
                                  <AppButton
                                    size="xs"
                                    variant="ghost"
                                    className="h-6 px-1.5 text-[10.5px] text-fg-secondary hover:border-danger/50 hover:bg-danger-soft hover:text-danger"
                                    disabled={isVisitor}
                                    onClick={() =>
                                      removeResearchQueueTech(tech.id)
                                    }
                                  >
                                    <X className="h-3 w-3" />
                                    <span>移出</span>
                                  </AppButton>
                                </span>
                              </AppTooltip>
                            </div>
                          ) : canStart ? (
                            researchQueue.length === 0 ? (
                              <AppButton
                                size="xs"
                                variant="primary"
                                className="h-6 px-2 text-[11px] tabular-nums"
                                disabled={isVisitor}
                                onClick={() =>
                                  enqueueResearchTech(tech.id, 'append')
                                }
                              >
                                <Play className="h-3 w-3" />
                                <span>
                                  {isInfinite
                                    ? `排入升级 Lv.${infiniteLevel + 1}`
                                    : '开始研究'}
                                </span>
                              </AppButton>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1">
                                <AppButton
                                  size="xs"
                                  variant="default"
                                  className="h-6 px-1.5 text-[10.5px]"
                                  disabled={isVisitor}
                                  onClick={() =>
                                    enqueueResearchTech(tech.id, 'prepend')
                                  }
                                >
                                  <Play className="h-3 w-3 text-teal" />
                                  <span>{isInfinite ? '置顶研究' : '插队研究'}</span>
                                </AppButton>
                                <AppButton
                                  size="xs"
                                  variant="primary"
                                  className="h-6 px-1.5 text-[10.5px] tabular-nums"
                                  disabled={isVisitor}
                                  onClick={() =>
                                    enqueueResearchTech(tech.id, 'append')
                                  }
                                >
                                  <Plus className="h-3 w-3" />
                                  <span>
                                    {isInfinite
                                      ? `排入升级 Lv.${infiniteLevel + 1}`
                                      : '排队'}
                                  </span>
                                </AppButton>
                              </div>
                            )
                          ) : chainPreview ? (
                            (() => {
                              const { chain, enqueueRes } = chainPreview;
                              const addedIds = enqueueRes.addedTechIds;
                              const formatChain = (ids: readonly TechId[]) =>
                                ids
                                  .map((id) => TECH_BY_ID[id]?.name ?? id)
                                  .join(' → ');
                              const tooltipBody = (
                                <div className="space-y-1 text-[11px]">
                                  {addedIds.length > 0 ? (
                                    <div>
                                      <span className="font-semibold text-teal">
                                        将按序排入：
                                      </span>
                                      <span>{formatChain(addedIds)}</span>
                                    </div>
                                  ) : (
                                    <div className="text-amber">
                                      科研队列已满 ({MAX_RESEARCH_QUEUE}/
                                      {MAX_RESEARCH_QUEUE})，无法追加新项目
                                    </div>
                                  )}
                                  {chain.length > addedIds.length &&
                                  !enqueueRes.truncated ? (
                                    <div className="text-[10px] text-fg-muted tabular-nums">
                                      完整前置链共 {chain.length} 项（其中{' '}
                                      {chain.length - addedIds.length}{' '}
                                      项已在队列中）
                                    </div>
                                  ) : null}
                                  {enqueueRes.truncated ? (
                                    <div className="text-[10px] text-amber tabular-nums">
                                      完整前置链共 {chain.length} 项，超出队列上限{' '}
                                      {MAX_RESEARCH_QUEUE} 项的部分将被截断
                                    </div>
                                  ) : null}
                                </div>
                              );

                              return (
                                <AppTooltip content={tooltipBody} side="top">
                                  <span className="inline-flex">
                                    <AppButton
                                      size="xs"
                                      variant="default"
                                      className="h-6 px-1.5 text-[10.5px] tabular-nums"
                                      disabled={isVisitor}
                                      onClick={() =>
                                        enqueueResearchTech(tech.id, 'append')
                                      }
                                    >
                                      <Plus className="h-3 w-3 text-quantum" />
                                      <span>
                                        连带排队 ({addedIds.length}项)
                                      </span>
                                    </AppButton>
                                  </span>
                                </AppTooltip>
                              );
                            })()
                          ) : null}
                        </div>

                        <SegmentedBar
                          value={ratio}
                          segments={10}
                          tone={
                            isUnlocked
                              ? 'teal'
                              : isActive
                                ? 'blue'
                                : queueIndex > 0
                                  ? 'purple'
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
