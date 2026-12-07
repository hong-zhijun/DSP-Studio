import {
  ArrowRight,
  ChevronRight,
  Cpu,
  FlaskConical,
  GripVertical,
  Lock,
  PlusCircle,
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
  getBuildingUpgradeChain,
  type BuildingDef,
  type BuildingId,
} from '@/data/buildings';
import {
  FLUID_TANK_SLOTS_PER_STACK,
  ITEMS_BY_ID,
  ITEMS_LIST,
  MINABLE_SOLID_VEIN_IDS,
  PROLIFERATOR_SPECS,
  STORAGE_MK2_SLOTS_PER_STACK,
  STORAGE_SLOTS_PER_STACK,
  THERMAL_FUEL_IDS,
  type ItemId,
} from '@/data/items';
import { getRecipesForBuilding } from '@/data/recipes';
import {
  TECH_TREE_LIST,
  getEffectiveMiningMultiplier,
  getLogisticsBonusMultiplier,
  getLogisticsCarrierMultiplier,
  getMaxBeltStack,
  getMaxStackCount,
  getRayTransmissionEfficiency,
  getRequiredTechForBuilding,
  getRequiredTechForRecipe,
  getUnlockedBuildings,
  getUnlockedRecipes,
  type TechDef,
  type TechId,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import { tryPlaceBuilding } from '@/services/factoryActions';
import { useAuthStore, useRuntimeStore } from '@/stores';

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
      return '发电 / 发射阵列并联';
    case 'none':
    default:
      return '单台独立部署';
  }
}

interface BuildingChainStep {
  buildingId: BuildingId;
  metric: string;
}

const MINER_CHAIN: BuildingChainStep[] = [
  { buildingId: 'miner_mk1', metric: '90/m 基准' },
  { buildingId: 'miner_mk2', metric: '180/m 大型' },
];

const SMELTER_CHAIN: BuildingChainStep[] = [
  { buildingId: 'arc_smelter', metric: '1.00× 熔炼' },
  { buildingId: 'plane_smelter', metric: '2.00× 位面' },
];

const ASSEMBLER_CHAIN: BuildingChainStep[] = [
  { buildingId: 'assembler_mk1', metric: '0.75× 速度' },
  { buildingId: 'assembler_mk2', metric: '1.00× 全速' },
  { buildingId: 'assembler_mk3', metric: '1.50× 极速' },
];

const CHEMICAL_CHAIN: BuildingChainStep[] = [
  { buildingId: 'chemical_plant', metric: '1.00× 化工' },
  { buildingId: 'chemical_plant_mk2', metric: '2.00× 量子化工' },
];

const STORAGE_CHAIN: BuildingChainStep[] = [
  { buildingId: 'storage_mk1', metric: `${STORAGE_SLOTS_PER_STACK}格/层 · 3进3出` },
  { buildingId: 'storage_mk2', metric: `${STORAGE_MK2_SLOTS_PER_STACK}格/层 · 6进6出` },
];

const MATRIX_LAB_CHAIN: BuildingChainStep[] = [
  { buildingId: 'matrix_lab', metric: '1.00× · 4/m/层' },
  { buildingId: 'matrix_lab_mk2', metric: '2.00× · 8/m/层' },
];

const INDEPENDENT_LOGISTICS_STATIONS: BuildingChainStep[] = [
  { buildingId: 'planetary_logistics_station', metric: '3槽 50运输机 (独立)' },
  { buildingId: 'interstellar_logistics_station', metric: '5槽 跨星飞运 (独立)' },
];

const POWER_CHAIN: BuildingChainStep[] = [
  { buildingId: 'wind_turbine', metric: '+300 kW' },
  { buildingId: 'thermal_power_plant', metric: '+2.16 MW' },
  { buildingId: 'solar_panel', metric: '+360 kW 阵列' },
  { buildingId: 'geothermal_power_plant', metric: '+4.80 MW 地热' },
  { buildingId: 'mini_fusion_plant', metric: '+15.0 MW 聚变' },
  { buildingId: 'ray_receiver', metric: '+15~60 MW 射线' },
  { buildingId: 'artificial_star', metric: '+72~144 MW 反物质' },
];

const ACCUMULATOR_CHAIN: BuildingChainStep[] = [
  { buildingId: 'accumulator_node', metric: '90 MJ / ±1.5MW' },
  { buildingId: 'energy_exchanger', metric: '±45.0 MW 充放' },
];

const DYSON_CHAIN: BuildingChainStep[] = [
  { buildingId: 'em_rail_ejector', metric: '10 帆/m 弹射' },
  { buildingId: 'vertical_launching_silo', metric: '2.5 箭/m 构壳' },
  { buildingId: 'ray_receiver', metric: '+15MW / 3光子/m' },
];

const COLLIDER_CHAIN: BuildingChainStep[] = [
  { buildingId: 'fractionator', metric: '1% 氢分馏重氢' },
  { buildingId: 'particle_collider', metric: '对撞重氢/奇异/反物质' },
];

const LOGISTICS_ENHANCE_CHAIN: BuildingChainStep[] = [
  { buildingId: 'splitter', metric: '输入/输出双优先' },
  { buildingId: 'traffic_monitor', metric: '0 kW 在线测速告警' },
  { buildingId: 'spray_coater', metric: '增产喷涂 Mk.I~III' },
  { buildingId: 'automatic_piler', metric: '2~4 层集装 (3600/m)' },
];

const BUILDING_FAMILY_CHAINS: Partial<Record<BuildingId, BuildingChainStep[]>> = {
  miner_mk1: MINER_CHAIN,
  miner_mk2: MINER_CHAIN,
  arc_smelter: SMELTER_CHAIN,
  plane_smelter: SMELTER_CHAIN,
  assembler_mk1: ASSEMBLER_CHAIN,
  assembler_mk2: ASSEMBLER_CHAIN,
  assembler_mk3: ASSEMBLER_CHAIN,
  chemical_plant: CHEMICAL_CHAIN,
  chemical_plant_mk2: CHEMICAL_CHAIN,
  storage_mk1: STORAGE_CHAIN,
  storage_mk2: STORAGE_CHAIN,
  matrix_lab: MATRIX_LAB_CHAIN,
  matrix_lab_mk2: MATRIX_LAB_CHAIN,
  splitter: LOGISTICS_ENHANCE_CHAIN,
  traffic_monitor: LOGISTICS_ENHANCE_CHAIN,
  spray_coater: LOGISTICS_ENHANCE_CHAIN,
  automatic_piler: LOGISTICS_ENHANCE_CHAIN,
  planetary_logistics_station: INDEPENDENT_LOGISTICS_STATIONS,
  interstellar_logistics_station: INDEPENDENT_LOGISTICS_STATIONS,
  wind_turbine: POWER_CHAIN,
  thermal_power_plant: POWER_CHAIN,
  solar_panel: POWER_CHAIN,
  geothermal_power_plant: POWER_CHAIN,
  mini_fusion_plant: POWER_CHAIN,
  artificial_star: POWER_CHAIN,
  accumulator_node: ACCUMULATOR_CHAIN,
  energy_exchanger: ACCUMULATOR_CHAIN,
  em_rail_ejector: DYSON_CHAIN,
  vertical_launching_silo: DYSON_CHAIN,
  ray_receiver: DYSON_CHAIN,
  fractionator: COLLIDER_CHAIN,
  particle_collider: COLLIDER_CHAIN,
};

const FLUID_ITEMS = ITEMS_LIST.filter((item) => item.state === 'fluid');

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
        building.id === 'miner_mk2' ||
        building.id === 'water_pump' ||
        building.id === 'oil_extractor' ||
        building.id === 'orbital_collector') &&
      tech.miningBonusMultiplier &&
      tech.miningBonusMultiplier > 1
    ) {
      const pct = Math.round((tech.miningBonusMultiplier - 1) * 100);
      effects.push(
        `采集效率提升至 ${tech.miningBonusMultiplier}× (+${pct}%)`,
      );
    }

    if (
      (building.id === 'planetary_logistics_station' ||
        building.id === 'interstellar_logistics_station' ||
        building.id === 'orbital_collector') &&
      tech.logisticsBonusMultiplier &&
      tech.logisticsBonusMultiplier > 1
    ) {
      effects.push(
        `物流运输机/星际船运力提升至 ${tech.logisticsBonusMultiplier}×`,
      );
    }

    if (
      (building.id === 'automatic_piler' ||
        building.id === 'planetary_logistics_station' ||
        building.id === 'interstellar_logistics_station' ||
        building.id === 'orbital_collector' ||
        building.id === 'miner_mk2') &&
      tech.beltStackCap &&
      tech.beltStackCap > 1
    ) {
      effects.push(
        `集装叠层上限提升至 ×${tech.beltStackCap} 层（蓝带最高 ${900 * tech.beltStackCap}/m）`,
      );
    }

    if (
      building.id === 'spray_coater' &&
      (tech.id === 'proliferator_tech_2' || tech.id === 'proliferator_tech_3')
    ) {
      effects.push(
        tech.id === 'proliferator_tech_2'
          ? '解锁增产剂 Mk.II (+20% 额外 / +50% 加速 · 24 次/瓶)'
          : '解锁增产剂 Mk.III (+25% 额外 / +100% 加速 · 60 次/瓶)',
      );
    }

    if (building.id === 'ray_receiver' && tech.unlockReceiverPhoton) {
      effects.push(
        '解锁「光子生成模式」(3 临界光子/m) 与引力透镜 2.0× 催化 (+30 MW / 6 光子/m)',
      );
    }

    if (
      (building.id === 'splitter' || building.id === 'underground_tunnel') &&
      tech.unlockBeltTier &&
      tech.unlockBeltTier > 1
    ) {
      effects.push(
        tech.unlockBeltTier === 2
          ? '配套高速绿带 Mk.II (360/m)'
          : '配套极速蓝带 Mk.III (900/m)',
      );
    }

    if (building.id === 'miner_mk1' && tech.unlockBuildings.includes('miner_mk2')) {
      effects.push('开放同系原地升级：大型采矿机 (180/m)');
    }

    if (building.id === 'arc_smelter' && tech.unlockBuildings.includes('plane_smelter')) {
      effects.push('开放同系原地升级：位面熔炉 (2.00×)');
    }

    if (building.id === 'assembler_mk1' && tech.unlockBuildings.includes('assembler_mk2')) {
      effects.push('开放同系原地升级：制造台 Mk.II (1.00×)');
    }

    if (
      (building.id === 'assembler_mk1' || building.id === 'assembler_mk2') &&
      tech.unlockBuildings.includes('assembler_mk3')
    ) {
      effects.push('开放同系原地升级：制造台 Mk.III (1.50×)');
    }

    if (
      building.id === 'chemical_plant' &&
      tech.unlockBuildings.includes('chemical_plant_mk2')
    ) {
      effects.push('开放同系原地升级：量子化工厂 (2.00×)');
    }

    if (
      building.id === 'storage_mk1' &&
      tech.unlockBuildings.includes('storage_mk2')
    ) {
      effects.push('开放同系原地升级：大型储物仓 (60 格/层 · 6进6出)');
    }

    if (
      building.id === 'matrix_lab' &&
      tech.unlockBuildings.includes('matrix_lab_mk2')
    ) {
      effects.push('开放同系原地升级：自演化研究站 (2.00× · 8/m/层)');
    }

    if (building.id === 'em_rail_ejector' && tech.unlockBuildings.includes('ray_receiver')) {
      effects.push('解锁下游配套：射线接收站 (+15.0 MW)');
    }

    if (
      building.id === 'em_rail_ejector' &&
      tech.unlockBuildings.includes('vertical_launching_silo')
    ) {
      effects.push('解锁终局构壳：垂直发射井（吸收太阳帆为永久壳帆）');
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
  const infiniteTechLevels = useRuntimeStore((s) => s.global.infiniteTechLevels);
  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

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
  const maxBeltStack = getMaxBeltStack(unlockedTechIds);
  const miningBonus = getEffectiveMiningMultiplier(
    unlockedTechIds,
    infiniteTechLevels,
  );
  const logisticsBonus =
    getLogisticsBonusMultiplier(unlockedTechIds) *
    getLogisticsCarrierMultiplier(infiniteTechLevels);
  const rayTransmissionEff = getRayTransmissionEfficiency(infiniteTechLevels);
  const upgradeChain = BUILDING_FAMILY_CHAINS[building.id];
  const isInPlaceUpgradeable = Boolean(getBuildingUpgradeChain(building.id));
  const isIndependentLogistics =
    building.id === 'planetary_logistics_station' ||
    building.id === 'interstellar_logistics_station';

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
            {isUnlocked && !isVisitor && building.placeable ? (
              <AppButton
                size="sm"
                variant="primary"
                onClick={() => {
                  if (tryPlaceBuilding(building.id)) {
                    onClose();
                  }
                }}
              >
                <PlusCircle className="h-3.5 w-3.5" />
                <span>部署至画布</span>
              </AppButton>
            ) : null}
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
                  if (!item) return null;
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
              {building.powerKw < 0 ? (
                <KvRow
                  label="停工待机功耗 (5%)"
                  value={formatPowerKw(Math.round(building.powerKw * 0.05))}
                  tone="blue"
                />
              ) : null}
              {recipes.length > 0 ? (
                <KvRow
                  label="制造速度倍率"
                  value={`${building.speedMultiplier.toFixed(2)}×`}
                  tone={
                    building.speedMultiplier > 1
                      ? 'purple'
                      : building.speedMultiplier >= 1
                        ? 'teal'
                        : 'blue'
                  }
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
                  value={
                    building.stackKind === 'generator'
                      ? `×${maxStack}（发电/发射阵列并联）`
                      : `×${maxStack}`
                  }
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
                <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px] font-semibold text-fg-muted">
                  <span>
                    {isInPlaceUpgradeable
                      ? '同系原地升级链（支持画布内补差价升降级，点击可切换查看）'
                      : isIndependentLogistics
                        ? '独立物流塔对比（PLS 与 ILS 为独立建筑，不支持原地互升）'
                        : '同体系设施对比（点击可切换查看）'}
                  </span>
                  {isInPlaceUpgradeable ? (
                    <StateTag tone="teal">支持原地升降级</StateTag>
                  ) : isIndependentLogistics ? (
                    <StateTag tone="orange">独立设施 · 不互升</StateTag>
                  ) : null}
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
                          isIndependentLogistics ? (
                            <span className="px-0.5 text-[10px] font-bold text-fg-muted">
                              |
                            </span>
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                          )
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
            <div className="space-y-2">
              {building.id === 'matrix_lab' || building.id === 'matrix_lab_mk2' ? (
                <div className="space-y-1 rounded-[3px] border border-sky/40 bg-sky-soft/40 px-2.5 py-1.5 text-[11px] leading-relaxed text-fg-secondary tabular-nums">
                  <div>
                    科研上传模式提供左侧 6 个通用矩阵输入口（<span className="font-semibold text-fg-primary">in-0 ~ in-5</span>，不限定接口颜色，输入何种矩阵即自动接收归槽），每层合计基准上传速率{' '}
                    <strong className="text-sky">
                      {Number((4 * building.speedMultiplier).toFixed(1))}/m
                    </strong>
                    （当前最高堆叠 ×{maxStack} 层 ={' '}
                    <strong className="text-teal">
                      {Number((4 * building.speedMultiplier * maxStack).toFixed(1))}/m
                    </strong>
                    ）。
                  </div>
                  <div className="text-[10.5px] text-fg-muted">
                    原版同步机制：仅消费左侧传送带输入槽中的矩阵（不从储物仓或背包自动抽取），多色课题按各色剩余成本比例共同分摊研究站总上传速率并同步扣减；缺少任一必需矩阵将触发缺料停机等待。支持在科技树编排最多 16 项科研队列，完成后自动无缝续研下一项。
                  </div>
                </div>
              ) : null}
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
            </div>
          ) : building.id === 'miner_mk1' || building.id === 'miner_mk2' ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {MINABLE_SOLID_VEIN_IDS.map((oreId) => {
                  const ore = ITEMS_BY_ID[oreId];
                  const baseRate = building.id === 'miner_mk2' ? 180 : 90;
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
                      <span className="font-bold text-teal">
                        {(baseRate * miningBonus).toFixed(0)}/m
                      </span>
                    </div>
                  );
                })}
              </div>
              {building.id === 'miner_mk2' ? (
                <div className="space-y-1 rounded-[3px] border border-sky/40 bg-sky-soft/35 px-2.5 py-2 text-[11px] leading-relaxed text-fg-secondary tabular-nums">
                  <div>
                    <strong className="text-sky">100%~300% 超频采集：</strong>
                    右侧检视栏可调节超频倍率，采集速率线性提升（最高 <strong className="text-teal">3.0×</strong>），工作功耗按超频倍率平方增长（100% <span className="text-amber">-1.20 MW</span> / 200% <span className="text-amber">-4.80 MW</span> / 300% <span className="text-danger">-10.80 MW</span>）。
                  </div>
                  <div>
                    <strong className="text-teal">无人机直取供应池：</strong>
                    默认开启 <span className="font-semibold text-fg-primary">minerDirectSupply</span>，内置 <strong className="text-fg-primary">500</strong> 上限本地原矿池，同星球配置本地需求的 PLS / ILS 物流塔可直接派物流运输机飞来取矿，无需牵拉长距离传送带。
                  </div>
                </div>
              ) : null}
            </div>
          ) : building.id === 'traffic_monitor' ? (
            <div className="space-y-2 rounded-[3px] border border-subtle bg-panel p-2.5 text-[11.5px] tabular-nums">
              <div className="flex flex-wrap items-center gap-1.5">
                <StateTag tone="teal">0 kW 零功耗直通</StateTag>
                <StateTag tone="blue">透传集装层数与增产喷涂</StateTag>
                <StateTag tone="orange">免分拣器</StateTag>
              </div>
              <p className="text-[11px] leading-relaxed text-fg-secondary">
                串联在传送带主干路上实时测速，不损耗任何带宽、堆叠层数或增产喷涂点数。支持在检视栏设定目标流速阈值（<strong className="text-fg-primary">60 ~ 7200 /m</strong>）及触发条件：<strong className="text-amber">低于目标告警 (below)</strong>、<strong className="text-amber">高于目标告警 (above)</strong> 或 <strong className="text-danger">堵线停滞告警 (blocked)</strong>。触发告警时节点高亮警示并实时推送至顶栏与星图巡检告警徽章。
              </p>
            </div>
          ) : building.id === 'geothermal_power_plant' ? (
            <div className="space-y-2 rounded-[3px] border border-amber/40 bg-panel p-2.5 text-[11.5px] tabular-nums">
              <div className="flex flex-wrap items-center gap-1.5">
                <StateTag tone="orange">基准 +4.80 MW × 热流倍率</StateTag>
                <StateTag tone="teal">第 1 顺位清洁常发电</StateTag>
                <StateTag tone="blue">支持发电阵列并联</StateTag>
              </div>
              <p className="text-[11px] leading-relaxed text-fg-secondary">
                左口免带直连 <strong className="text-amber">[MAG] 岩浆裂缝</strong>（预置于 [05] 熔岩硫酸星，地热丰度通常为 <strong className="text-fg-primary">100% ~ 140%</strong>），无需任何燃料即可全天候稳定输出 <strong className="text-teal">+4.80 ~ +6.72 MW/台</strong> 清洁电力。优先覆盖星球基础负载，与能量枢纽及燃料电站配合大幅节省燃料消耗。
              </p>
            </div>
          ) : building.id === 'spray_coater' ? (
            <div className="space-y-2 text-[11.5px] tabular-nums">
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                {([1, 2, 3] as const).map((tier) => {
                  const spec = PROLIFERATOR_SPECS[tier];
                  const item = ITEMS_BY_ID[spec.itemId];
                  return (
                    <div
                      key={tier}
                      className="space-y-1 rounded-[3px] border border-subtle border-l-2 border-l-amber bg-panel p-2"
                    >
                      <div className="flex items-center gap-1.5 font-bold text-fg-primary">
                        <GameIcon
                          kind="item"
                          id={item.id}
                          size={16}
                          alt={item.name}
                          fallbackCode={item.shortCode}
                          fallbackTone={item.tone}
                        />
                        <span>{item.name}</span>
                      </div>
                      <div className="text-[10.5px] text-fg-secondary">
                        基准 {spec.baseCharges} 次 · 功耗 {spec.powerMultiplier.toFixed(1)}×
                      </div>
                      <div className="text-[10.5px] font-semibold text-teal">
                        额外 +{(spec.extraBonus * 100).toFixed(1).replace(/\.0$/, '')}% / 加速 +
                        {Math.round(spec.speedBonus * 100)}%
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5 text-[11px] text-fg-secondary">
                左主口 [in-0] 进货、左药口 [in-1] 进增产剂；支持自喷涂增产剂（最多 +25% 喷涂次数），缺药或断电时主路货物原样直通，绝不堵塞产线。
              </div>
            </div>
          ) : building.id === 'automatic_piler' ? (
            <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2.5 text-[11.5px] tabular-nums">
              <div className="flex flex-wrap items-center gap-2">
                <StateTag tone="blue">当前集装上限 ×{maxBeltStack} 层</StateTag>
                <StateTag tone="teal">
                  蓝带等效吞吐 {900 * maxBeltStack}/m
                </StateTag>
                <StateTag tone="purple">最高支持 4 层 (3600/m)</StateTag>
              </div>
              <p className="text-[11px] leading-relaxed text-fg-secondary">
                支持 [in-0] 与 [in-1] 双路同种货物汇流或单带自动叠层；研究「增产剂 Mk.II 与自动集装」开放 2 层（1800/m），研究「增产剂 Mk.III 与集装物流整合」开放 4 层（3600/m）。
              </p>
            </div>
          ) : building.id === 'orbital_collector' ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-[11.5px] tabular-nums">
                <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5">
                  <GameIcon
                    kind="item"
                    id="hydrogen"
                    size={18}
                    alt="氢"
                    fallbackCode="H2"
                    fallbackTone="blue"
                  />
                  <span className="font-semibold text-fg-primary">氢（气巨/冰巨）</span>
                  <span className="font-bold text-sky">
                    {(120 * miningBonus).toFixed(0)} / {(60 * miningBonus).toFixed(0)}/m
                  </span>
                </div>
                <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5">
                  <GameIcon
                    kind="item"
                    id="deuterium"
                    size={18}
                    alt="重氢"
                    fallbackCode="D2"
                    fallbackTone="purple"
                  />
                  <span className="font-semibold text-fg-primary">重氢（气巨）</span>
                  <span className="font-bold text-quantum">
                    {(20 * miningBonus).toFixed(0)}/m
                  </span>
                </div>
                <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5">
                  <GameIcon
                    kind="item"
                    id="fire_ice"
                    size={18}
                    alt="可燃冰"
                    fallbackCode="ICE"
                    fallbackTone="blue"
                  />
                  <span className="font-semibold text-fg-primary">可燃冰（冰巨）</span>
                  <span className="font-bold text-teal">
                    {(120 * miningBonus).toFixed(0)}/m
                  </span>
                </div>
              </div>
              <div className="rounded-[3px] border border-quantum/40 bg-quantum-soft/40 px-2.5 py-1.5 text-[11px] text-fg-secondary">
                可部署于 [04] 环带气态巨星（产氢 120/m + 重氢 20/m）或 [07] 环带冰巨星（产可燃冰 120/m + 氢 60/m）；免电运行并内置 5000 上限星际供应池，支持开启了轨道取货的星际物流站直取。
              </div>
            </div>
          ) : building.id === 'fractionator' ? (
            <div className="flex flex-wrap items-center gap-2 rounded-[3px] border border-subtle bg-panel px-2.5 py-2 text-[11.5px] tabular-nums">
              <span className="inline-flex items-center gap-1">
                <GameIcon
                  kind="item"
                  id="hydrogen"
                  size={18}
                  alt="氢"
                  fallbackCode="H2"
                  fallbackTone="blue"
                />
                <span className="font-semibold text-fg-primary">氢 (最高 900/m)</span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-quantum" />
              <span className="inline-flex items-center gap-1">
                <GameIcon
                  kind="item"
                  id="hydrogen"
                  size={16}
                  alt="氢回流"
                  fallbackCode="H2"
                  fallbackTone="blue"
                />
                <span className="text-fg-secondary">主路回流 99%</span>
              </span>
              <span className="text-fg-muted">+</span>
              <span className="inline-flex items-center gap-1">
                <GameIcon
                  kind="item"
                  id="deuterium"
                  size={18}
                  alt="重氢"
                  fallbackCode="D2"
                  fallbackTone="purple"
                />
                <span className="font-bold text-quantum">重氢 1%×阵列</span>
              </span>
            </div>
          ) : building.id === 'storage_mk1' || building.id === 'storage_mk2' ? (
            <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2.5 text-[11.5px] tabular-nums">
              <div className="flex flex-wrap items-center gap-2">
                <StateTag tone="blue">
                  {building.id === 'storage_mk2'
                    ? `${STORAGE_MK2_SLOTS_PER_STACK} 格/层`
                    : `${STORAGE_SLOTS_PER_STACK} 格/层`}
                </StateTag>
                <StateTag tone="teal">
                  {building.id === 'storage_mk2'
                    ? '6 进 6 出（六口独立过滤）'
                    : '3 进 3 出（三口独立过滤）'}
                </StateTag>
                <StateTag tone="purple">最高堆叠 ×{maxStack} 层</StateTag>
              </div>
              <p className="text-[11px] leading-relaxed text-fg-secondary">
                {building.id === 'storage_mk2'
                  ? `大型储物仓单层容量 ${STORAGE_MK2_SLOTS_PER_STACK} 格（当前最高可堆叠至 ${STORAGE_MK2_SLOTS_PER_STACK * maxStack} 格），提供 6 进 6 出共 12 接口并支持 out-0 ~ out-5 六口独立物品过滤、锁格限流、同步供入建材库与右键查看/存取；可由储物仓原地补差价无损升级。`
                  : `基础储物仓单层容量 ${STORAGE_SLOTS_PER_STACK} 格（当前最高可堆叠至 ${STORAGE_SLOTS_PER_STACK * maxStack} 格），提供 3 进 3 出接口并支持 out-0 ~ out-2 三口独立过滤、锁格限流与右键查看/存取；解锁 T13 后可原地补差价无损升级为大型储物仓。`}
              </p>
            </div>
          ) : building.id === 'fluid_tank' ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {FLUID_ITEMS.map((fluid) => (
                  <div
                    key={fluid.id}
                    className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2 py-1 text-[11.5px]"
                  >
                    <GameIcon
                      kind="item"
                      id={fluid.id}
                      size={16}
                      alt={fluid.name}
                      fallbackCode={fluid.shortCode}
                      fallbackTone={fluid.tone}
                    />
                    <span className="font-semibold text-fg-primary">{fluid.name}</span>
                  </div>
                ))}
              </div>
              <div className="rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5 text-[11px] text-fg-secondary tabular-nums">
                2 进 2 出流体专用储罐，单层容量 {FLUID_TANK_SLOTS_PER_STACK} 格（5000 单位），支持垂直堆叠与双出口独立流体过滤。
              </div>
            </div>
          ) : building.id === 'planetary_logistics_station' ||
            building.id === 'interstellar_logistics_station' ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-[11.5px] tabular-nums">
                <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5">
                  <GameIcon
                    kind="item"
                    id="logistics_drone"
                    size={18}
                    alt="物流运输机"
                    fallbackCode="DRN"
                    fallbackTone="teal"
                  />
                  <span className="font-semibold text-fg-primary">物流运输机</span>
                  <span className="font-bold text-teal">
                    最多 50 架 ({(12 * logisticsBonus).toFixed(0)}/m·架)
                  </span>
                </div>
                {building.id === 'interstellar_logistics_station' ? (
                  <>
                    <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5">
                      <GameIcon
                        kind="item"
                        id="logistics_vessel"
                        size={18}
                        alt="星际物流运输船"
                        fallbackCode="VSL"
                        fallbackTone="purple"
                      />
                      <span className="font-semibold text-fg-primary">星际运输船</span>
                      <span className="font-bold text-quantum">
                        最多 10 艘 ({(90 * logisticsBonus).toFixed(0)}/m·艘)
                      </span>
                    </div>
                    <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5">
                      <GameIcon
                        kind="item"
                        id="space_warper"
                        size={18}
                        alt="空间翘曲器"
                        fallbackCode="WRP"
                        fallbackTone="purple"
                      />
                      <span className="font-semibold text-fg-primary">空间翘曲器</span>
                      <span className="font-bold text-sky">
                        机库 200 枚（跨星系 2 枚/船）
                      </span>
                    </div>
                  </>
                ) : null}
              </div>
              <div className="rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5 text-[11px] text-fg-secondary tabular-nums">
                {building.id === 'interstellar_logistics_station'
                  ? `5 物料供需槽（每槽上限 10000，支持本地 + 星际双模式），6 进 6 出（自动启用已解锁 ×${maxBeltStack} 层集装），母星系内免翘曲器，跨外星系每船消耗 2 枚；待机 -1.0 MW / 满飞 -10.0 MW。`
                  : `3 物料供需槽（每槽上限 5000，支持本地供应 / 需求 / 仓储），4 进 4 出（自动启用已解锁 ×${maxBeltStack} 层集装），待机 -500 kW / 满飞 -4.0 MW。`}
              </div>
            </div>
          ) : building.id === 'accumulator_node' ? (
            <div className="inline-flex flex-wrap items-center gap-2 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5 text-[11.5px] tabular-nums">
              <GameIcon
                kind="item"
                id="accumulator"
                size={18}
                alt="蓄电器"
                fallbackCode="ACC"
                fallbackTone="muted"
              />
              <span className="font-semibold text-fg-primary">单台容量 90 MJ</span>
              <ArrowRight className="h-3.5 w-3.5 text-teal" />
              <span className="font-bold text-teal">盈余自动充电 / 亏空自动放电 (±1.50 MW)</span>
            </div>
          ) : building.id === 'energy_exchanger' ? (
            <div className="space-y-2 text-[11.5px] tabular-nums">
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                <div className="flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2 py-1.5">
                  <GameIcon
                    kind="item"
                    id="accumulator"
                    size={16}
                    alt="蓄电器"
                    fallbackCode="ACC"
                    fallbackTone="muted"
                  />
                  <ArrowRight className="h-3 w-3 text-sky" />
                  <GameIcon
                    kind="item"
                    id="accumulator_full"
                    size={16}
                    alt="满蓄电器"
                    fallbackCode="ACF"
                    fallbackTone="teal"
                  />
                  <span className="font-semibold text-sky">充电 -45 MW (Mk.III -90 MW)</span>
                </div>
                <div className="flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2 py-1.5">
                  <GameIcon
                    kind="item"
                    id="accumulator_full"
                    size={16}
                    alt="满蓄电器"
                    fallbackCode="ACF"
                    fallbackTone="teal"
                  />
                  <ArrowRight className="h-3 w-3 text-amber" />
                  <GameIcon
                    kind="item"
                    id="accumulator"
                    size={16}
                    alt="蓄电器"
                    fallbackCode="ACC"
                    fallbackTone="muted"
                  />
                  <span className="font-semibold text-amber">放电 +45 MW (Mk.III +90 MW)</span>
                </div>
              </div>
              <div className="rounded-[3px] border border-teal/40 bg-teal-soft/30 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-fg-secondary">
                <strong className="text-teal">放电优先级 & 喷涂永久加速：</strong>
                放电模式享有第 2 顺位供电（优先于燃料电厂省燃料，清洁电充足时 0 消耗满蓄电器）。输入增产喷涂蓄电器时充放电功率乘以 <strong className="text-fg-primary">(1 + speedBonus)</strong>（Mk.I 56.25 MW / Mk.II 67.5 MW / Mk.III <strong className="text-amber">90.0 MW</strong>），并完整保留喷涂点数输出下游，一次喷涂永久循环提速。
              </div>
            </div>
          ) : building.id === 'mini_fusion_plant' ? (
            <div className="space-y-2 text-[11.5px] tabular-nums">
              <div className="inline-flex flex-wrap items-center gap-2 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5">
                <GameIcon
                  kind="item"
                  id="deuteron_fuel_rod"
                  size={18}
                  alt="氘核燃料棒"
                  fallbackCode="DFR"
                  fallbackTone="blue"
                />
                <span className="font-semibold text-fg-primary">氘核燃料棒 ×1.0/m</span>
                <ArrowRight className="h-3.5 w-3.5 text-teal" />
                <span className="font-bold text-teal">稳定清洁发电 +15.00 MW (Mk.III +18.75 MW)</span>
              </div>
              <div className="rounded-[3px] border border-amber/40 bg-amber-soft/25 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-fg-secondary">
                <strong className="text-amber">按需节流 & 喷涂增产不增耗：</strong>
                按电网剩余缺口等比例节流慢烧燃料（空载 0 消耗）。输入增产喷涂燃料棒时总能量与最大功率同步乘以 <strong className="text-fg-primary">(1 + extraBonus)</strong>（Mk.I 16.88 MW / Mk.II 18.00 MW / Mk.III <strong className="text-teal">18.75 MW</strong>），单棒燃烧时长不变，增产不增耗。
              </div>
            </div>
          ) : building.id === 'artificial_star' ? (
            <div className="space-y-2 text-[11.5px] tabular-nums">
              <div className="inline-flex flex-wrap items-center gap-2 rounded-[3px] border border-amber/40 bg-panel px-2.5 py-1.5">
                <GameIcon
                  kind="item"
                  id="antimatter_fuel_rod"
                  size={18}
                  alt="反物质燃料棒"
                  fallbackCode="AFR"
                  fallbackTone="red"
                />
                <span className="font-semibold text-fg-primary">反物质燃料棒 ×0.5/m</span>
                <ArrowRight className="h-3.5 w-3.5 text-amber" />
                <span className="font-bold text-amber">终极稳定发电 +72.00 MW (Mk.III +144.0 MW)</span>
              </div>
              <div className="rounded-[3px] border border-amber/40 bg-amber-soft/25 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-fg-secondary">
                <strong className="text-amber">按需节流 & 喷涂功率翻倍：</strong>
                按电网剩余缺口等比例节流省棒。输入增产喷涂反物质燃料棒时最大发电功率与满载耗棒速率同步乘以 <strong className="text-fg-primary">(1 + speedBonus)</strong>（Mk.I 90.0 MW / Mk.II 108.0 MW / Mk.III <strong className="text-amber">144.0 MW</strong>），单棒总能量不变，单台功率密度翻倍。
              </div>
            </div>
          ) : building.id === 'ray_receiver' ? (
            <div className="space-y-1.5 text-[11.5px] tabular-nums">
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                <div className="rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5">
                  <div className="font-bold text-teal">⚡ 并网发电模式</div>
                  <div className="text-[10.5px] text-fg-secondary">
                    当前传输效率 {(rayTransmissionEff * 100).toFixed(1)}% · 并网输出 +15.00 MW/台（未喷涂透镜 +30 MW / Mk.III 喷涂透镜 <strong className="text-teal">+60.00 MW</strong>）
                  </div>
                </div>
                <div className="rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5">
                  <div className="flex items-center gap-1 font-bold text-amber">
                    <GameIcon
                      kind="item"
                      id="critical_photon"
                      size={15}
                      alt="临界光子"
                      fallbackCode="CPH"
                      fallbackTone="orange"
                    />
                    <span>☀ 光子生成模式 [T28]</span>
                  </div>
                  <div className="text-[10.5px] text-fg-secondary">
                    请求 60 MW 戴森功率 → 凝聚 3.0/m 临界光子（未喷涂透镜 6.0/m / Mk.III 喷涂透镜 <strong className="text-amber">12.0/m</strong>）
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 rounded-[3px] border border-teal/40 bg-teal-soft/30 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-fg-secondary">
                <GameIcon
                  kind="item"
                  id="graviton_lens"
                  size={15}
                  alt="引力透镜"
                  fallbackCode="LEN"
                  fallbackTone="teal"
                />
                <span>
                  可选在 [in-0] 输入引力透镜（仅耗 0.05/m）触发催化：未喷涂 <strong className="text-teal">2.0×</strong>；增产喷涂透镜倍率升至 <strong className="text-fg-primary">2×(1+speedBonus)</strong>（Mk.I 2.5× / Mk.II 3.0× / Mk.III <strong className="text-amber">4.0×</strong>，最高 60 MW 或 12.0 光子/m）。
                </span>
              </div>
            </div>
          ) : building.id === 'vertical_launching_silo' ? (
            <div className="inline-flex flex-wrap items-center gap-2 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5 text-[11.5px] tabular-nums">
              <GameIcon
                kind="item"
                id="small_carrier_rocket"
                size={18}
                alt="小型运载火箭"
                fallbackCode="RKT"
                fallbackTone="orange"
              />
              <span className="font-semibold text-fg-primary">小型运载火箭 ×2.5/m</span>
              <ArrowRight className="h-3.5 w-3.5 text-quantum" />
              <span className="font-bold text-quantum">永久戴森壳结构点 (+96 kW · 吸收 20 永久壳帆)</span>
            </div>
          ) : building.id === 'water_pump' ? (
            <div className="space-y-2 text-[11.5px] tabular-nums">
              <div className="flex flex-wrap gap-2">
                <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5">
                  <GameIcon
                    kind="item"
                    id="water"
                    size={18}
                    alt="水"
                    fallbackCode="H2O"
                    fallbackTone="blue"
                  />
                  <span className="font-semibold text-fg-primary">水（海岸水源）</span>
                  <span className="font-bold text-teal">
                    {(25 * miningBonus).toFixed(1)}/m
                  </span>
                </div>
                <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-amber/40 bg-panel px-2.5 py-1.5">
                  <GameIcon
                    kind="item"
                    id="sulfuric_acid"
                    size={18}
                    alt="硫酸"
                    fallbackCode="ACD"
                    fallbackTone="orange"
                  />
                  <span className="font-semibold text-fg-primary">硫酸（[05] 硫酸海直抽）</span>
                  <span className="font-bold text-amber">
                    {(25 * miningBonus).toFixed(1)}/m
                  </span>
                </div>
              </div>
              <div className="rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5 text-[11px] text-fg-secondary">
                在 [01]/[03] 星球抽取水源；解锁 [05] 熔岩硫酸星后可直接接入天然硫酸海洋免化工抽取硫酸！
              </div>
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
                {(60 * miningBonus).toFixed(0)}~{(90 * miningBonus).toFixed(0)}/m（随油井丰度）
              </span>
            </div>
          ) : building.id === 'thermal_power_plant' ? (
            <div className="space-y-2">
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
              <div className="rounded-[3px] border border-amber/40 bg-amber-soft/25 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-fg-secondary tabular-nums">
                <strong className="text-amber">按需节流 & 喷涂增产不增耗：</strong>
                按电网剩余缺口等比例节流慢烧燃料（清洁电/能量枢纽足够时 0 耗燃料）。输入增产喷涂燃料时总热量与最大发电功率同步乘以 <strong className="text-fg-primary">(1 + extraBonus)</strong>（Mk.I 2.43 MW / Mk.II 2.59 MW / Mk.III <strong className="text-teal">2.70 MW</strong>），满载燃烧时长不变、增产不增耗。
              </div>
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
              <span className="font-semibold text-fg-primary">太阳帆 ×10/m</span>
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
