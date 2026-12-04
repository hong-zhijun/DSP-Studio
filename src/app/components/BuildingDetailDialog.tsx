import {
  ArrowRight,
  ChevronRight,
  Cpu,
  FlaskConical,
  GripVertical,
  Lock,
  Zap,
} from 'lucide-react';
import { useMemo } from 'react';
import {
  AppButton,
  AppDialog,
  GameIcon,
  KvRow,
  ModuleBox,
  StateTag,
} from '@/components/ui';
import {
  BUILDINGS_BY_ID,
  type BuildingDef,
  type BuildingId,
} from '@/data/buildings';
import {
  ITEMS_BY_ID,
  SOLID_ORE_IDS,
  THERMAL_FUEL_IDS,
  type ItemId,
} from '@/data/items';
import { getRecipesForBuilding } from '@/data/recipes';
import {
  TECH_TREE_LIST,
  getMaxStackCount,
  getMiningBonusMultiplier,
  getRequiredTechForBuilding,
  getRequiredTechForRecipe,
  getUnlockedBuildings,
  getUnlockedRecipes,
  type TechDef,
  type TechId,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import { useRuntimeStore } from '@/stores';

export interface BuildingDetailDialogProps {
  buildingId: BuildingId | null;
  onClose: () => void;
  onSelectBuilding: (buildingId: BuildingId) => void;
  onOpenTechTree: () => void;
}

function formatPowerKw(powerKw: number): string {
  if (powerKw === 0) return '0 kW（无源设施）';
  const sign = powerKw > 0 ? '+' : '';
  if (Math.abs(powerKw) >= 1000) {
    return `${sign}${(powerKw / 1000).toFixed(2)} MW`;
  }
  return `${sign}${powerKw} kW`;
}

function formatStackKind(kind: BuildingDef['stackKind']): string {
  switch (kind) {
    case 'processor':
      return '紧凑阵列并联';
    case 'vertical':
      return '垂直堆叠扩建';
    case 'generator':
      return '发电阵列并联';
    case 'none':
    default:
      return '单台独立部署';
  }
}

interface BuildingChainStep {
  buildingId: BuildingId;
  metric: string;
}

const BUILDING_UPGRADE_CHAINS: Partial<Record<BuildingId, BuildingChainStep[]>> = {
  assembler_mk1: [
    { buildingId: 'assembler_mk1', metric: '0.75× 速度' },
    { buildingId: 'assembler_mk2', metric: '1.00× 全速' },
  ],
  assembler_mk2: [
    { buildingId: 'assembler_mk1', metric: '0.75× 速度' },
    { buildingId: 'assembler_mk2', metric: '1.00× 全速' },
  ],
  wind_turbine: [
    { buildingId: 'wind_turbine', metric: '+300 kW' },
    { buildingId: 'thermal_power_plant', metric: '+2.16 MW' },
    { buildingId: 'solar_panel', metric: '+360 kW 阵列' },
    { buildingId: 'ray_receiver', metric: '+15.0 MW' },
  ],
  thermal_power_plant: [
    { buildingId: 'wind_turbine', metric: '+300 kW' },
    { buildingId: 'thermal_power_plant', metric: '+2.16 MW' },
    { buildingId: 'solar_panel', metric: '+360 kW 阵列' },
    { buildingId: 'ray_receiver', metric: '+15.0 MW' },
  ],
  solar_panel: [
    { buildingId: 'wind_turbine', metric: '+300 kW' },
    { buildingId: 'thermal_power_plant', metric: '+2.16 MW' },
    { buildingId: 'solar_panel', metric: '+360 kW 阵列' },
    { buildingId: 'ray_receiver', metric: '+15.0 MW' },
  ],
  ray_receiver: [
    { buildingId: 'em_rail_ejector', metric: '发射太阳帆' },
    { buildingId: 'ray_receiver', metric: '+15.0 MW 并网' },
  ],
  em_rail_ejector: [
    { buildingId: 'em_rail_ejector', metric: '20 枚/m 弹射' },
    { buildingId: 'ray_receiver', metric: '+15.0 MW 接收' },
  ],
};

interface TechUpgradeStep {
  tech: TechDef;
  summary: string;
  isUnlockStep?: boolean;
}

function buildTechUpgradeSteps(building: BuildingDef): TechUpgradeStep[] {
  const steps: TechUpgradeStep[] = [];
  const addedTechIds = new Set<TechId>();

  const unlockTech = getRequiredTechForBuilding(building.id);
  if (unlockTech) {
    addedTechIds.add(unlockTech.id);
    steps.push({
      tech: unlockTech,
      summary: `解锁建筑：${building.name}`,
      isUnlockStep: true,
    });
  }

  const buildingRecipes = getRecipesForBuilding(building.id);
  const buildingRecipeIds = new Set(buildingRecipes.map((r) => r.id));

  for (const tech of TECH_TREE_LIST) {
    const effects: string[] = [];

    if (
      (building.stackKind === 'processor' || building.stackKind === 'generator') &&
      tech.processorStackCap &&
      tech.processorStackCap > 1
    ) {
      effects.push(`阵列上限提升至 ×${tech.processorStackCap}`);
    }

    if (
      building.stackKind === 'vertical' &&
      tech.verticalStackCap &&
      tech.verticalStackCap > 2
    ) {
      effects.push(`垂直堆叠上限提升至 ×${tech.verticalStackCap} 层`);
    }

    if (
      (building.id === 'miner_mk1' ||
        building.id === 'water_pump' ||
        building.id === 'oil_extractor') &&
      tech.miningBonusMultiplier &&
      tech.miningBonusMultiplier > 1
    ) {
      const pct = Math.round((tech.miningBonusMultiplier - 1) * 100);
      effects.push(`采集速率全局强化 +${pct}%`);
    }

    if (
      (building.id === 'splitter' || building.id === 'underground_tunnel') &&
      tech.unlockBeltTier &&
      tech.unlockBeltTier > 1
    ) {
      effects.push(
        tech.unlockBeltTier === 2
          ? '配套高速绿带 Mk.II (720/m)'
          : '配套极速蓝带 Mk.III (1800/m)',
      );
    }

    if (building.id === 'assembler_mk1' && tech.unlockBuildings.includes('assembler_mk2')) {
      effects.push('开放进阶替换：制造台 Mk.II (1.00×)');
    }

    if (building.id === 'em_rail_ejector' && tech.unlockBuildings.includes('ray_receiver')) {
      effects.push('解锁下游配套：射线接收站 (+15.0 MW)');
    }

    const extraRecipes = tech.unlockRecipes.filter((rid) => buildingRecipeIds.has(rid));
    if (extraRecipes.length > 0 && !addedTechIds.has(tech.id)) {
      const names = extraRecipes
        .map((rid) => buildingRecipes.find((r) => r.id === rid)?.name ?? rid)
        .join('、');
      effects.push(`新增配方：${names}`);
    }

    if (effects.length > 0) {
      if (addedTechIds.has(tech.id)) {
        const existing = steps.find((s) => s.tech.id === tech.id);
        if (existing) {
          existing.summary = `${existing.summary}；${effects.join('；')}`;
        }
      } else {
        addedTechIds.add(tech.id);
        steps.push({
          tech,
          summary: effects.join('；'),
        });
      }
    }
  }

  return steps.sort((a, b) => a.tech.order - b.tech.order);
}

export function BuildingDetailDialog({
  buildingId,
  onClose,
  onSelectBuilding,
  onOpenTechTree,
}: BuildingDetailDialogProps) {
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const warehouse = useRuntimeStore((s) => s.global.warehouse);

  const building = buildingId ? BUILDINGS_BY_ID[buildingId] : null;

  const unlockedBuildings = useMemo(
    () => getUnlockedBuildings(unlockedTechIds),
    [unlockedTechIds],
  );
  const unlockedRecipes = useMemo(
    () => getUnlockedRecipes(unlockedTechIds),
    [unlockedTechIds],
  );
  const unlockedTechSet = useMemo(() => new Set(unlockedTechIds), [unlockedTechIds]);

  const costEntries = useMemo(() => {
    if (!building) return [];
    return Object.entries(building.buildCost).filter(
      ([, amt]) => typeof amt === 'number' && amt > 0,
    ) as Array<[ItemId, number]>;
  }, [building]);

  const recipes = useMemo(
    () => (building ? getRecipesForBuilding(building.id) : []),
    [building],
  );

  const upgradeSteps = useMemo(
    () => (building ? buildTechUpgradeSteps(building) : []),
    [building],
  );

  if (!building) return null;

  const isUnlocked = unlockedBuildings.has(building.id);
  const reqTech = getRequiredTechForBuilding(building.id);
  const maxStack = getMaxStackCount(building.id, unlockedTechIds);
  const miningBonus = getMiningBonusMultiplier(unlockedTechIds);
  const upgradeChain = BUILDING_UPGRADE_CHAINS[building.id];

  return (
    <AppDialog
      open={Boolean(building)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`UNIT SPEC // ${building.code}`}
      subtitle={building.name}
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] text-fg-muted">
            <GripVertical className="h-3.5 w-3.5 text-teal" />
            <span>
              {isUnlocked
                ? '建造方式：从左侧建筑栏按住拖拽至画布放置'
                : '该建筑尚未解锁，请先完成前置科技研究'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {!isUnlocked ? (
              <AppButton
                size="sm"
                variant="primary"
                onClick={() => {
                  onClose();
                  onOpenTechTree();
                }}
              >
                <FlaskConical className="h-3.5 w-3.5" />
                <span>打开科技树</span>
              </AppButton>
            ) : null}
            <AppButton size="sm" onClick={onClose}>
              关闭
            </AppButton>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        {/* Identity Header Card */}
        <div className="flex items-start gap-3 rounded-[4px] border border-subtle bg-header p-3">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[4px] border border-strong bg-cell">
            <GameIcon
              kind="building"
              id={building.id}
              size={44}
              alt={building.name}
              fallbackCode={building.code}
              fallbackTone={isUnlocked ? building.accent : 'muted'}
            />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-bold text-fg-primary">
                {building.name}
              </span>
              <span className="rounded-[2px] border border-subtle bg-base px-1.5 py-[1px] text-[10px] font-semibold text-fg-secondary">
                {building.code}
              </span>
              <StateTag tone={isUnlocked ? 'teal' : 'orange'}>
                {isUnlocked ? 'UNLOCKED' : 'LOCKED'}
              </StateTag>
            </div>
            <p className="text-[11.5px] leading-relaxed text-fg-secondary">
              {building.description}
            </p>
            {!isUnlocked && reqTech ? (
              <div className="inline-flex items-center gap-1 rounded-[2px] border border-amber/40 bg-amber-soft px-2 py-0.5 text-[11px] font-semibold text-amber">
                <Lock className="h-3 w-3" />
                <span>
                  前置科技：[{reqTech.code}] {reqTech.name}
                </span>
              </div>
            ) : null}
          </div>
        </div>

        {/* Section 1 & 2: Build Cost + Power & Specs */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* Build Cost with Icons */}
          <ModuleBox
            title="BUILD COST // 建造造价"
            status={
              <span className="text-[10px] text-fg-muted">
                {costEntries.length > 0 ? `${costEntries.length} 种建材` : 'FREE'}
              </span>
            }
          >
            {costEntries.length > 0 ? (
              <div className="grid grid-cols-2 gap-1.5">
                {costEntries.map(([matId, amt]) => {
                  const item = ITEMS_BY_ID[matId];
                  const owned = Math.floor(warehouse[matId] ?? 0);
                  const enough = owned >= amt;
                  return (
                    <div
                      key={matId}
                      className={cn(
                        'flex items-center justify-between gap-1.5 rounded-[3px] border bg-panel px-2 py-1.5 tabular-nums',
                        enough ? 'border-subtle' : 'border-amber/60 bg-amber-soft/30',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <GameIcon
                          kind="item"
                          id={matId}
                          size={22}
                          alt={item.name}
                          fallbackCode={item.shortCode}
                          fallbackTone={item.tone}
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[11.5px] font-semibold text-fg-primary">
                            {item.name}
                          </div>
                          <div
                            className={cn(
                              'text-[10px]',
                              enough ? 'text-fg-muted' : 'text-amber',
                            )}
                          >
                            库存 {owned}
                          </div>
                        </div>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 text-[12.5px] font-bold',
                          enough ? 'text-teal' : 'text-amber',
                        )}
                      >
                        ×{amt}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-[3px] border border-subtle bg-panel px-2.5 py-2 text-[11.5px] text-fg-muted">
                免消耗工程建材
              </div>
            )}
          </ModuleBox>

          {/* Power & Core Specs */}
          <ModuleBox
            title="POWER & SPECS // 用电与参数"
            status={
              <Zap
                className={cn(
                  'h-3.5 w-3.5',
                  building.powerKw > 0
                    ? 'text-teal'
                    : building.powerKw < 0
                      ? 'text-amber'
                      : 'text-fg-muted',
                )}
              />
            }
          >
            <div className="space-y-1.5">
              <KvRow
                label={building.powerKw >= 0 ? '额定发电出力' : '单台运行耗电'}
                value={formatPowerKw(building.powerKw)}
                tone={
                  building.powerKw > 0
                    ? 'teal'
                    : building.powerKw < 0
                      ? 'orange'
                      : 'muted'
                }
              />
              {recipes.length > 0 ? (
                <KvRow
                  label="制造速度倍率"
                  value={`${building.speedMultiplier.toFixed(2)}×`}
                  tone={building.speedMultiplier >= 1 ? 'teal' : 'blue'}
                />
              ) : null}
              <KvRow
                label="扩展模式"
                value={formatStackKind(building.stackKind)}
                tone="blue"
              />
              {building.stackKind !== 'none' ? (
                <KvRow
                  label="当前堆叠/阵列上限"
                  value={`×${maxStack}`}
                  tone="teal"
                />
              ) : null}
              <KvRow
                label="解锁前置科技"
                value={reqTech ? `[${reqTech.code}] ${reqTech.name}` : '初始自带'}
                tone={isUnlocked ? 'teal' : 'orange'}
              />
            </div>
          </ModuleBox>
        </div>

        {/* Section 3: Upgrade Path */}
        <ModuleBox
          title="UPGRADE PATH // 升级与科技强化路线"
          status={
            <span className="text-[10px] text-fg-muted">
              {upgradeSteps.length} 阶段
            </span>
          }
        >
          <div className="space-y-2.5">
            {upgradeChain && upgradeChain.length > 0 ? (
              <div className="space-y-1">
                <div className="text-[10.5px] font-semibold text-fg-muted">
                  设施进阶路线（点击可切换查看）
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {upgradeChain.map((step, idx) => {
                    const stepDef = BUILDINGS_BY_ID[step.buildingId];
                    const isCurrent = step.buildingId === building.id;
                    const stepUnlocked = unlockedBuildings.has(step.buildingId);
                    return (
                      <div
                        key={step.buildingId}
                        className="flex items-center gap-1.5"
                      >
                        {idx > 0 ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                        ) : null}
                        <button
                          type="button"
                          onClick={() => onSelectBuilding(step.buildingId)}
                          className={cn(
                            'flex cursor-pointer items-center gap-1.5 rounded-[3px] border px-2 py-1 text-left transition-colors',
                            isCurrent
                              ? 'border-teal bg-teal-soft text-fg-primary'
                              : 'border-subtle bg-panel text-fg-secondary hover:border-teal hover:bg-cell hover:text-fg-primary',
                          )}
                        >
                          <GameIcon
                            kind="building"
                            id={step.buildingId}
                            size={20}
                            alt={stepDef.name}
                            fallbackCode={stepDef.code}
                            fallbackTone={stepUnlocked ? stepDef.accent : 'muted'}
                          />
                          <div>
                            <div className="text-[11px] font-bold leading-tight">
                              {stepDef.name}
                            </div>
                            <div className="text-[9.5px] text-fg-muted tabular-nums">
                              {step.metric}
                            </div>
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="space-y-1">
              <div className="text-[10.5px] font-semibold text-fg-muted">
                关联科技强化节点
              </div>
              {upgradeSteps.length > 0 ? (
                <div className="space-y-1">
                  {upgradeSteps.map((step) => {
                    const done = unlockedTechSet.has(step.tech.id);
                    return (
                      <div
                        key={step.tech.id}
                        className={cn(
                          'flex items-center justify-between gap-2 rounded-[3px] border border-l-2 bg-panel px-2.5 py-1.5',
                          done
                            ? 'border-subtle border-l-teal'
                            : 'border-subtle border-l-strong',
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded-[2px] border border-subtle bg-base px-1 text-[9.5px] font-bold text-fg-secondary">
                              {step.tech.code}
                            </span>
                            <span className="truncate text-[11.5px] font-bold text-fg-primary">
                              {step.tech.name}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[10.5px] text-fg-secondary">
                            {step.summary}
                          </div>
                        </div>
                        <StateTag tone={done ? 'teal' : 'muted'} className="shrink-0">
                          {done ? '已达成' : '待研究'}
                        </StateTag>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5 text-[11px] text-fg-muted">
                  该设施暂无额外科技升级节点。
                </div>
              )}
            </div>
          </div>
        </ModuleBox>

        {/* Section 4: Producible Recipes / Operational Output */}
        <ModuleBox
          title="RECIPES // 可生产配方与作业物料"
          status={
            <Cpu className="h-3.5 w-3.5 text-teal" />
          }
        >
          {recipes.length > 0 ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {recipes.map((recipe) => {
                const recipeUnlocked = unlockedRecipes.has(recipe.id);
                const recipeReqTech = !recipeUnlocked
                  ? getRequiredTechForRecipe(recipe.id)
                  : undefined;
                const primaryOut = recipe.outputs[0];
                const ratePerMin = primaryOut
                  ? ((primaryOut.amount * 60) / recipe.durationSec) *
                    building.speedMultiplier
                  : 0;

                return (
                  <div
                    key={recipe.id}
                    className={cn(
                      'rounded-[3px] border border-l-2 bg-panel p-2 space-y-1.5',
                      recipeUnlocked
                        ? 'border-subtle border-l-teal'
                        : 'border-subtle border-l-amber opacity-75',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[11.5px] font-bold text-fg-primary">
                        {recipe.name}
                      </span>
                      {recipeUnlocked ? (
                        <span className="shrink-0 text-[10px] font-semibold text-teal tabular-nums">
                          {recipe.durationSec}s · {ratePerMin.toFixed(1)}/m
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-[2px] border border-amber/40 bg-amber-soft px-1 text-[9.5px] font-semibold text-amber">
                          <Lock className="h-2.5 w-2.5" />
                          <span>{recipeReqTech?.code ?? 'LOCKED'}</span>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1 rounded-[2px] border border-subtle bg-base px-1.5 py-1 text-[11px] tabular-nums">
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
                            <span className="inline-flex items-center gap-1 rounded-[2px] bg-cell px-1 py-[1px]">
                              <GameIcon
                                kind="item"
                                id={inp.id}
                                size={16}
                                alt={inp.name}
                                fallbackCode={inp.shortCode}
                                fallbackTone={inp.tone}
                              />
                              <span className="text-fg-primary">{inp.name}</span>
                              <span className="font-bold text-sky">×{slot.amount}</span>
                            </span>
                          </span>
                        );
                      })}

                      <ArrowRight className="mx-0.5 h-3 w-3 shrink-0 text-teal" />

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
                            <span className="inline-flex items-center gap-1 rounded-[2px] bg-cell px-1 py-[1px]">
                              <GameIcon
                                kind="item"
                                id={out.id}
                                size={16}
                                alt={out.name}
                                fallbackCode={out.shortCode}
                                fallbackTone={out.tone}
                              />
                              <span className="text-fg-primary">{out.name}</span>
                              <span className="font-bold text-teal">×{slot.amount}</span>
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : building.id === 'miner_mk1' ? (
            <div className="flex flex-wrap gap-1.5">
              {SOLID_ORE_IDS.map((oreId) => {
                const ore = ITEMS_BY_ID[oreId];
                return (
                  <div
                    key={oreId}
                    className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2 py-1 text-[11.5px] tabular-nums"
                  >
                    <GameIcon
                      kind="item"
                      id={ore.id}
                      size={18}
                      alt={ore.name}
                      fallbackCode={ore.shortCode}
                      fallbackTone={ore.tone}
                    />
                    <span className="font-semibold text-fg-primary">{ore.name}</span>
                    <span className="text-teal font-bold">
                      {(180 * miningBonus).toFixed(0)}/m
                    </span>
                  </div>
                );
              })}
            </div>
          ) : building.id === 'water_pump' ? (
            <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5 text-[11.5px] tabular-nums">
              <GameIcon
                kind="item"
                id="water"
                size={18}
                alt="水"
                fallbackCode="H2O"
                fallbackTone="blue"
              />
              <span className="font-semibold text-fg-primary">水</span>
              <span className="font-bold text-teal">
                {(50 * miningBonus).toFixed(1)}/m
              </span>
            </div>
          ) : building.id === 'oil_extractor' ? (
            <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5 text-[11.5px] tabular-nums">
              <GameIcon
                kind="item"
                id="crude_oil"
                size={18}
                alt="原油"
                fallbackCode="OIL"
                fallbackTone="orange"
              />
              <span className="font-semibold text-fg-primary">原油</span>
              <span className="font-bold text-amber">
                {(120 * miningBonus).toFixed(0)}~{(180 * miningBonus).toFixed(0)}/m（随油井丰度）
              </span>
            </div>
          ) : building.id === 'thermal_power_plant' ? (
            <div className="grid grid-cols-2 gap-1.5">
              {THERMAL_FUEL_IDS.map((fuelId) => {
                const fuel = ITEMS_BY_ID[fuelId];
                return (
                  <div
                    key={fuelId}
                    className="flex items-center justify-between gap-2 rounded-[3px] border border-subtle bg-panel px-2 py-1.5 text-[11.5px] tabular-nums"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <GameIcon
                        kind="item"
                        id={fuel.id}
                        size={18}
                        alt={fuel.name}
                        fallbackCode={fuel.shortCode}
                        fallbackTone={fuel.tone}
                      />
                      <span className="font-semibold text-fg-primary">
                        {fuel.name}
                      </span>
                    </span>
                    <span className="text-[10.5px] font-semibold text-amber">
                      {fuel.fuelBurnRatePerMin}/m → +2.16 MW
                    </span>
                  </div>
                );
              })}
            </div>
          ) : building.id === 'em_rail_ejector' ? (
            <div className="inline-flex items-center gap-2 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5 text-[11.5px] tabular-nums">
              <GameIcon
                kind="item"
                id="solar_sail"
                size={18}
                alt="太阳帆"
                fallbackCode="SAL"
                fallbackTone="orange"
              />
              <span className="font-semibold text-fg-primary">太阳帆 ×20/m</span>
              <ArrowRight className="h-3.5 w-3.5 text-amber" />
              <span className="font-bold text-amber">在轨戴森云 (+36 kW/枚)</span>
            </div>
          ) : (
            <div className="rounded-[3px] border border-subtle bg-panel px-2.5 py-2 text-[11.5px] text-fg-muted">
              该设施为非合成类功能建筑，无需配置生产配方。
            </div>
          )}
        </ModuleBox>
      </div>
    </AppDialog>
  );
}
