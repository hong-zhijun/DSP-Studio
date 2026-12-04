import {
  Backpack,
  Check,
  FlaskConical,
  Globe,
  Lock,
  Plane,
  Play,
  Sun,
  Trophy,
} from 'lucide-react';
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
import { getSolarSystemPlanetTemplate } from '@/data/starterPlanet';
import {
  TECH_BY_ID,
  TECH_TREE_LIST,
  canResearchTech,
  isVictoryUnlocked,
  type TechDef,
  type TechTier,
} from '@/data/techTree';
import type { TechProgressEntry } from '@/engine/protocol';
import { cn } from '@/lib/cn';
import { selectActiveTech } from '@/services/factoryActions';
import { useAuthStore, useRuntimeStore } from '@/stores';

export interface TechTreeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const TIER_ORDER: readonly TechTier[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];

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
  const techProgress = useRuntimeStore((s) => s.global.techProgress);
  const blueRate = useRuntimeStore((s) => s.global.blueRatePerMin);
  const redRate = useRuntimeStore((s) => s.global.redRatePerMin);
  const yellowRate = useRuntimeStore((s) => s.global.yellowRatePerMin ?? 0);
  const purpleRate = useRuntimeStore((s) => s.global.purpleRatePerMin ?? 0);
  const greenRate = useRuntimeStore((s) => s.global.greenRatePerMin ?? 0);
  const whiteRate = useRuntimeStore((s) => s.global.whiteRatePerMin ?? 0);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const unlockedSet = new Set(unlockedTechIds);
  const victoryUnlocked = isVictoryUnlocked(unlockedTechIds);

  const handleSelectTech = (tech: TechDef) => {
    if (isVisitor) {
      toast.warning('只读观摩模式不可更改研究目标');
      return;
    }
    selectActiveTech(tech.id);
    toast.success(`已切换当前研究：${tech.name}`, {
      description: '矩阵研究站（科研模式）将自动消耗对应六色矩阵推进进度。',
    });
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="TECH TREE"
      subtitle={`星际科技树 (${unlockedTechIds.length}/${TECH_TREE_LIST.length})${victoryUnlocked ? ' · ★ MISSION COMPLETE' : ''}`}
      description="在画布中建造矩阵研究站 / 自演化研究站并切换至「科研模式」，输入蓝 / 红 / 黄 / 紫 / 绿 / 白六色矩阵即可推进当前选定科技。"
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
                  const isActive = activeTechId === tech.id;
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

                  return (
                    <div
                      key={tech.id}
                      className={cn(
                        'flex flex-col justify-between gap-2 rounded-[4px] border border-l-2 bg-header p-2.5 transition-colors',
                        isVictory && 'md:col-span-2',
                        isVictory && isUnlocked
                          ? 'border-teal border-l-teal bg-teal-soft'
                          : isVictory
                            ? 'border-teal border-l-teal bg-cell'
                            : isActive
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
