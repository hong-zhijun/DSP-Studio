import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Backpack,
  Check,
  FlaskConical,
  Globe,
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
import { getSolarSystemPlanetTemplate } from '@/data/starterPlanet';
import {
  MAX_RESEARCH_QUEUE,
  TECH_BY_ID,
  TECH_TREE_LIST,
  buildEnqueuedResearchQueue,
  canResearchTech,
  computeTechPrerequisiteChain,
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

function computeTechProgressRatio(
  tech: TechDef,
  unlocked: boolean,
  progress?: TechProgressEntry,
): number {
  if (unlocked) return 1;
  const emCost = tech.cost.em_matrix ?? 0;
  const enCost = tech.cost.energy_matrix ?? 0;
  const stCost = tech.cost.structure_matrix ?? 0;
  const infCost = tech.cost.information_matrix ?? 0;
  const grCost = tech.cost.gravity_matrix ?? 0;
  const unCost = tech.cost.universe_matrix ?? 0;
  const totalCost = emCost + enCost + stCost + infCost + grCost + unCost;
  if (totalCost <= 0) return 1;
  const done =
    Math.min(emCost, progress?.em_matrix ?? 0) +
    Math.min(enCost, progress?.energy_matrix ?? 0) +
    Math.min(stCost, progress?.structure_matrix ?? 0) +
    Math.min(infCost, progress?.information_matrix ?? 0) +
    Math.min(grCost, progress?.gravity_matrix ?? 0) +
    Math.min(unCost, progress?.universe_matrix ?? 0);
  return Math.max(0, Math.min(1, done / totalCost));
}

export function TechTreeDialog({ open, onOpenChange }: TechTreeDialogProps) {
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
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
      subtitle={`星际科技树 (${unlockedTechIds.length}/${TECH_TREE_LIST.length})${victoryUnlocked ? ' · ★ MISSION COMPLETE' : ''}`}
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
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-subtle bg-header px-3 py-2 text-[11.5px] tabular-nums">
          <span className="text-[10.5px] font-semibold tracking-wider text-fg-muted">
            MATRIX TELEMETRY // 六色矩阵实时产速
          </span>
          <div className="flex flex-wrap items-center gap-2.5">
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
                );
                const qPct = Math.round(qRatio * 100);
                const removeTooltip = buildRemoveTooltip(techId, qTech.name);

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
                          {qTech.name}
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
                        {qTech.name}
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
                  {techs.filter((t) => unlockedSet.has(t.id)).length}/
                  {techs.length}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {techs.map((tech) => {
                  const isUnlocked = unlockedSet.has(tech.id);
                  const queueIndex = queueIndexById.get(tech.id) ?? -1;
                  const isActive =
                    queueIndex === 0 ||
                    (researchQueue.length === 0 && activeTechId === tech.id);
                  const canStart = canResearchTech(tech.id, unlockedTechIds);
                  const prog = techProgress[tech.id];
                  const ratio = computeTechProgressRatio(tech, isUnlocked, prog);
                  const planetReward = tech.unlockPlanetSlot
                    ? getSolarSystemPlanetTemplate(tech.unlockPlanetSlot)
                    : null;

                  const emCost = tech.cost.em_matrix ?? 0;
                  const enCost = tech.cost.energy_matrix ?? 0;
                  const stCost = tech.cost.structure_matrix ?? 0;
                  const infCost = tech.cost.information_matrix ?? 0;
                  const grCost = tech.cost.gravity_matrix ?? 0;
                  const unCost = tech.cost.universe_matrix ?? 0;
                  const isFree =
                    emCost + enCost + stCost + infCost + grCost + unCost === 0;
                  const isVictory = tech.isVictoryTech === true;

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
                                    : 'border-subtle bg-base text-fg-muted',
                                )}
                              >
                                {tech.code}
                              </span>
                              {isVictory ? (
                                <Trophy className="h-3.5 w-3.5 shrink-0 text-teal" />
                              ) : null}
                              <span className="truncate text-[12px] font-bold text-fg-primary">
                                {tech.name}
                              </span>
                              {isVictory ? (
                                <StateTag tone="teal" bordered>
                                  ★ 终局通关
                                </StateTag>
                              ) : null}
                            </div>
                          </div>
                          {isUnlocked ? (
                            <StateTag tone="teal">
                              {isVictory ? '★ COMPLETE' : 'DONE'}
                            </StateTag>
                          ) : isActive ? (
                            <StateTag tone="blue">ACTIVE #1</StateTag>
                          ) : queueIndex > 0 ? (
                            <StateTag tone="purple">
                              QUEUE #{queueIndex + 1}
                            </StateTag>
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
                          {planetReward ? (
                            <span className="inline-flex items-center gap-1 rounded-[2px] border border-sky/50 bg-sky-soft px-1.5 py-[1px] text-[10px] font-semibold text-sky">
                              <Globe className="h-3 w-3 shrink-0" />
                              <span>
                                解锁新行星航线：[{planetReward.code}] {planetReward.name}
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
                                className="h-6 px-2 text-[11px]"
                                disabled={isVisitor}
                                onClick={() =>
                                  enqueueResearchTech(tech.id, 'append')
                                }
                              >
                                <Play className="h-3 w-3" />
                                <span>开始研究</span>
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
                                  <span>插队研究</span>
                                </AppButton>
                                <AppButton
                                  size="xs"
                                  variant="primary"
                                  className="h-6 px-1.5 text-[10.5px]"
                                  disabled={isVisitor}
                                  onClick={() =>
                                    enqueueResearchTech(tech.id, 'append')
                                  }
                                >
                                  <Plus className="h-3 w-3" />
                                  <span>排队</span>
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
