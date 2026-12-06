import {
  ArrowLeft,
  ArrowRight,
  Flame,
  Hammer,
  Lock,
  Pickaxe,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  AppButton,
  AppDialog,
  AppTabs,
  AppTabsContent,
  GameIcon,
  KvRow,
  StateTag,
  toast,
  useConfirm,
  type AppTabItem,
} from '@/components/ui';
import { BELT_TIER_LIST } from '@/data/belts';
import {
  BUILDINGS_BY_ID,
  BUILDINGS_LIST,
  type BuildingId,
} from '@/data/buildings';
import {
  BACKPACK_SLOT_LIMIT,
  ITEMS_BY_ID,
  PROLIFERATOR_SPECS,
  SOLID_ORE_IDS,
  calcItemSlots,
  calcSlotHeadroom,
  isConstructionMaterial,
  isMinableSolidVein,
  type ItemId,
} from '@/data/items';
import {
  RECIPES_BY_ID,
  RECIPES_LIST,
  getHandCraftDurationSec,
  getHandCraftRecipeForItem,
  planRecursiveHandCraft,
  type RecipeFacility,
} from '@/data/recipes';
import {
  getEffectiveMiningMultiplier,
  getRequiredTechForRecipe,
  getUnlockedRecipes,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import {
  applyMaterialDelta,
  discardBackpackItem,
  enqueueManualCraft,
  handMineResource,
  setBackpackItemQuota,
} from '@/services/factoryActions';
import { useAuthStore, useGraphStore, useRuntimeStore } from '@/stores';

const BACKPACK_QUOTA_PRESETS: ReadonlyArray<{
  label: string;
  value: number | null;
}> = [
  { label: '不限 (默认)', value: null },
  { label: '禁补 (0)', value: 0 },
  { label: '100', value: 100 },
  { label: '200', value: 200 },
  { label: '400', value: 400 },
  { label: '800', value: 800 },
];

const PROLIFERATOR_ROMAN: Record<1 | 2 | 3, string> = {
  1: 'I',
  2: 'II',
  3: 'III',
};

export interface ItemDetailDialogProps {
  itemId: ItemId | null;
  onClose: () => void;
  onSelectItem: (itemId: ItemId) => void;
  onOpenCraftQueue?: () => void;
}

function getFacilityBuildingIds(facility: RecipeFacility): BuildingId[] {
  switch (facility) {
    case 'arc_smelter':
      return ['arc_smelter', 'plane_smelter'];
    case 'assembler':
      return ['assembler_mk1', 'assembler_mk2', 'assembler_mk3'];
    case 'oil_refinery':
      return ['oil_refinery'];
    case 'chemical_plant':
      return ['chemical_plant', 'chemical_plant_mk2'];
    case 'particle_collider':
      return ['particle_collider'];
    case 'matrix_lab':
      return ['matrix_lab', 'matrix_lab_mk2'];
  }
}

export function ItemDetailDialog({
  itemId,
  onClose,
  onSelectItem,
  onOpenCraftQueue,
}: ItemDetailDialogProps) {
  const [activeTab, setActiveTab] = useState<'source' | 'usage' | 'inventory'>(
    'source',
  );
  const [history, setHistory] = useState<ItemId[]>([]);

  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const backpackQuotas = useRuntimeStore((s) => s.global.backpackQuotas);
  const backpackSlotLimit = useRuntimeStore((s) => s.global.backpackSlotLimit);
  const craftQueue = useRuntimeStore((s) => s.global.craftQueue);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const infiniteTechLevels = useRuntimeStore((s) => s.global.infiniteTechLevels);
  const nodesById = useRuntimeStore((s) => s.nodesById);
  const graphs = useGraphStore((s) => s.graphs);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const confirm = useConfirm();

  useEffect(() => {
    if (!itemId) {
      setHistory([]);
      setActiveTab('source');
    }
  }, [itemId]);

  const item = itemId ? ITEMS_BY_ID[itemId] : null;

  const navigateToItem = (nextId: ItemId) => {
    if (!itemId || nextId === itemId) return;
    setHistory((prev) => [...prev.slice(-11), itemId]);
    onSelectItem(nextId);
  };

  const navigateBack = () => {
    if (history.length === 0) return;
    const prevId = history[history.length - 1];
    setHistory((prev) => prev.slice(0, -1));
    onSelectItem(prevId);
  };

  const unlockedRecipes = useMemo(
    () => getUnlockedRecipes(unlockedTechIds),
    [unlockedTechIds],
  );
  const miningBonus = useMemo(
    () => getEffectiveMiningMultiplier(unlockedTechIds, infiniteTechLevels),
    [infiniteTechLevels, unlockedTechIds],
  );
  const hasUnlockedSolidVein = useMemo(() => {
    if (!itemId || !isMinableSolidVein(itemId)) return false;
    for (const graph of Object.values(graphs)) {
      if (
        graph.nodes.some(
          (n) =>
            n.data.buildingId === 'ore_vein' && n.data.veinResource === itemId,
        )
      ) {
        return true;
      }
    }
    return false;
  }, [graphs, itemId]);

  const producedByRecipes = useMemo(() => {
    if (!itemId) return [];
    return RECIPES_LIST.filter((r) =>
      r.outputs.some((slot) => slot.itemId === itemId),
    );
  }, [itemId]);

  const usedInRecipes = useMemo(() => {
    if (!itemId) return [];
    return RECIPES_LIST.filter((r) =>
      r.inputs.some((slot) => slot.itemId === itemId),
    );
  }, [itemId]);

  const usedInBuildings = useMemo(() => {
    if (!itemId) return [];
    return BUILDINGS_LIST.filter(
      (b) => b.placeable && (b.buildCost[itemId] ?? 0) > 0,
    ).map((b) => ({
      building: b,
      amount: b.buildCost[itemId] ?? 0,
    }));
  }, [itemId]);

  const usedInBelts = useMemo(() => {
    if (!itemId) return [];
    return BELT_TIER_LIST.filter(
      (spec) => (spec.unitBuildCost[itemId] ?? 0) > 0,
    ).map((spec) => ({
      spec,
      amount: spec.unitBuildCost[itemId] ?? 0,
    }));
  }, [itemId]);

  const storageBreakdown = useMemo(() => {
    if (!itemId) return { storage: 0, inLineBuffer: 0 };
    let storage = 0;
    let inLineBuffer = 0;
    for (const metrics of Object.values(nodesById)) {
      if (metrics.storageSummary) {
        for (const entry of metrics.storageSummary) {
          if (entry.itemId === itemId) storage += entry.amount;
        }
      }
      for (const buf of metrics.outputBuffers) {
        if (buf.itemId === itemId && buf.amount > 0) {
          inLineBuffer += buf.amount;
        }
      }
    }
    return {
      storage: Math.floor(storage),
      inLineBuffer: Math.floor(inLineBuffer),
    };
  }, [itemId, nodesById]);

  if (!item || !itemId) return null;

  const totalStock = Math.floor(warehouse[item.id] ?? 0);
  const usedSlots = calcItemSlots(item.id, totalStock);
  const quotaValue =
    typeof backpackQuotas?.[item.id] === 'number'
      ? backpackQuotas[item.id]!
      : null;
  const isSolidVein = isMinableSolidVein(item.id);
  const proliferatorSpec = item.proliferatorTier
    ? PROLIFERATOR_SPECS[item.proliferatorTier]
    : null;
  const handRecipe = getHandCraftRecipeForItem(item.id);
  const handRecipeUnlocked = handRecipe
    ? unlockedRecipes.has(handRecipe.id)
    : false;
  const handReqTech =
    handRecipe && !handRecipeUnlocked
      ? getRequiredTechForRecipe(handRecipe.id)
      : undefined;
  const handDurationSec = handRecipe ? getHandCraftDurationSec(handRecipe) : 0;
  const craftPlan1 =
    handRecipe && handRecipeUnlocked
      ? planRecursiveHandCraft(handRecipe.id, 1, warehouse, unlockedRecipes)
      : null;
  const craftPlan5 =
    handRecipe && handRecipeUnlocked
      ? planRecursiveHandCraft(handRecipe.id, 5, warehouse, unlockedRecipes)
      : null;
  const craftPlan10 =
    handRecipe && handRecipeUnlocked
      ? planRecursiveHandCraft(handRecipe.id, 10, warehouse, unlockedRecipes)
      : null;
  const prereqSteps1 =
    craftPlan1?.ok && craftPlan1.expandedSubRecipes
      ? craftPlan1.steps.slice(0, -1)
      : [];
  const leafInputEntries1 =
    craftPlan1?.ok && craftPlan1.expandedSubRecipes
      ? (Object.entries(craftPlan1.leafInputs).filter(
          ([, amt]) => typeof amt === 'number' && amt > 0,
        ) as Array<[ItemId, number]>)
      : [];
  const missingLeafEntries1 =
    craftPlan1 && !craftPlan1.ok && craftPlan1.reason === 'missing_materials'
      ? (Object.entries(craftPlan1.missing).filter(
          ([, amt]) => typeof amt === 'number' && amt > 0,
        ) as Array<[ItemId, number]>)
      : [];

  const queuedTotal = craftQueue.reduce(
    (sum, j) => sum + Math.max(0, j.totalCount - j.completedCount),
    0,
  );

  const specialUsageCount =
    (proliferatorSpec ? 1 : 0) +
    (item.id === 'logistics_bot' ||
    item.id === 'logistics_drone' ||
    item.id === 'logistics_vessel' ||
    item.id === 'space_warper' ||
    item.id === 'antimatter_fuel_rod' ||
    item.id === 'graviton_lens' ||
    item.id === 'deuteron_fuel_rod' ||
    Boolean(item.fuelBurnRatePerMin)
      ? 1
      : 0);
  const totalUsageCount =
    usedInRecipes.length +
    usedInBuildings.length +
    usedInBelts.length +
    specialUsageCount;

  const handleHandMine = () => {
    if (isVisitor || !hasUnlockedSolidVein) return;
    if (SOLID_ORE_IDS.includes(item.id)) {
      handMineResource(item.id, 5);
      return;
    }
    const slotLimit = backpackSlotLimit || BACKPACK_SLOT_LIMIT;
    const headroom = Math.floor(calcSlotHeadroom(warehouse, item.id, slotLimit));
    const gain = Math.min(5, headroom);
    if (gain <= 0) {
      toast.warning('背包格位已满', {
        description: `背包上限 ${slotLimit} 格，请先将多余材料存入储物仓或消耗库存。`,
      });
      return;
    }
    applyMaterialDelta({ [item.id]: gain });
    toast.success(`已手动采集天然 ${item.name} +${gain}`);
  };

  const handleCraft = (count: number) => {
    if (!handRecipe) return;
    if (enqueueManualCraft(handRecipe.id, count)) {
      onOpenCraftQueue?.();
    }
  };

  const handleDiscardAll = () => {
    if (isVisitor || totalStock <= 0) return;
    void confirm({
      title: 'DISCARD ITEM',
      subtitle: '永久销毁背包物品',
      tone: 'danger',
      confirmText: `确认销毁全部 (${totalStock.toLocaleString()})`,
      message: (
        <span>
          确定要永久销毁背包中全部{' '}
          <strong className="text-fg-primary">{item.name}</strong>（共{' '}
          <strong className="text-danger tabular-nums">
            {totalStock.toLocaleString()}
          </strong>{' '}
          个）吗？销毁后无法找回，但会立即腾出对应背包格位。
        </span>
      ),
    }).then((ok) => {
      if (ok) {
        discardBackpackItem(item.id, totalStock);
      }
    });
  };

  const prevItemName =
    history.length > 0 ? ITEMS_BY_ID[history[history.length - 1]]?.name : null;

  const tabItems: AppTabItem[] = [
    { value: 'source', label: '获取与手搓' },
    {
      value: 'usage',
      label: '下游用途',
      badge:
        totalUsageCount > 0 ? (
          <span className="rounded-[2px] bg-base px-1 text-[10px] text-fg-muted tabular-nums">
            {totalUsageCount}
          </span>
        ) : undefined,
    },
    {
      value: 'inventory',
      label: '库存与配送',
      badge:
        quotaValue !== null ? (
          <span
            className={cn(
              'rounded-[2px] px-1 text-[10px] font-bold tabular-nums',
              quotaValue === 0
                ? 'bg-danger-soft text-danger'
                : 'bg-amber-soft text-amber',
            )}
          >
            {quotaValue === 0 ? '禁' : quotaValue}
          </span>
        ) : undefined,
    },
  ];

  // Build concise acquisition rows for special non-recipe sources
  const specialSources: Array<{
    key: string;
    buildingId: BuildingId;
    title: string;
    detail: string;
  }> = [];

  if (item.category === 'raw' || item.id === 'organic_crystal') {
    if (isSolidVein) {
      specialSources.push({
        key: 'miner1',
        buildingId: 'miner_mk1',
        title: `采矿机 Mk.I${item.id === 'organic_crystal' ? ' · 熔岩硫酸星' : ''}`,
        detail: `${(90 * miningBonus).toFixed(0)}/m`,
      });
      specialSources.push({
        key: 'miner2',
        buildingId: 'miner_mk2',
        title: '大型采矿机 (T27)',
        detail: `${(180 * miningBonus).toFixed(0)}/m`,
      });
    } else if (item.id === 'water') {
      specialSources.push({
        key: 'pump',
        buildingId: 'water_pump',
        title: '抽水站 · 海岸抽取',
        detail: `${(25 * miningBonus).toFixed(1)}/m`,
      });
    } else if (item.id === 'crude_oil') {
      specialSources.push({
        key: 'oil',
        buildingId: 'oil_extractor',
        title: '原油萃取站 · 油井',
        detail: `${(60 * miningBonus).toFixed(0)}~${(90 * miningBonus).toFixed(0)}/m`,
      });
    }
  }
  if (item.id === 'sulfuric_acid') {
    specialSources.push({
      key: 'acid_pump',
      buildingId: 'water_pump',
      title: '抽水站 · [05] 硫酸海洋直抽',
      detail: `${(25 * miningBonus).toFixed(1)}/m`,
    });
  }
  if (item.id === 'deuterium') {
    specialSources.push({
      key: 'frac',
      buildingId: 'fractionator',
      title: '分馏塔 · 氢循环分馏',
      detail: '过氢流量的 1% × 并联数',
    });
    specialSources.push({
      key: 'orb_d2',
      buildingId: 'orbital_collector',
      title: '轨道采集器 · [04] 气态巨星',
      detail: `${Math.round(20 * miningBonus)}/m`,
    });
  }
  if (item.id === 'hydrogen') {
    specialSources.push({
      key: 'orb_h2',
      buildingId: 'orbital_collector',
      title: '轨道采集器 · [04] 气态巨星 / [07] 冰巨星',
      detail: `${Math.round(120 * miningBonus)} / ${Math.round(60 * miningBonus)}/m`,
    });
  }
  if (item.id === 'fire_ice') {
    specialSources.push({
      key: 'orb_ice',
      buildingId: 'orbital_collector',
      title: '轨道采集器 · [07] 环带冰巨星',
      detail: `${Math.round(120 * miningBonus)}/m`,
    });
  }
  if (item.id === 'accumulator_full') {
    specialSources.push({
      key: 'exc',
      buildingId: 'energy_exchanger',
      title: '能量枢纽 · 充电模式',
      detail: '30/m (-45~-90 MW)',
    });
  }
  if (item.id === 'critical_photon') {
    specialSources.push({
      key: 'ray',
      buildingId: 'ray_receiver',
      title: '射线接收站 · 光子模式',
      detail: '3/m (透镜 6/m · 喷涂透镜最高 12/m)',
    });
  }

  return (
    <AppDialog
      open={Boolean(item)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`ITEM // ${item.shortCode}`}
      subtitle={item.name}
      size="md"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {prevItemName ? (
              <AppButton size="sm" onClick={navigateBack}>
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>返回 {prevItemName}</span>
              </AppButton>
            ) : null}
            {queuedTotal > 0 && onOpenCraftQueue ? (
              <AppButton
                size="sm"
                variant="primary"
                onClick={onOpenCraftQueue}
              >
                <Hammer className="h-3.5 w-3.5" />
                <span>队列 ({queuedTotal})</span>
              </AppButton>
            ) : null}
          </div>
          <AppButton size="sm" onClick={onClose}>
            关闭
          </AppButton>
        </div>
      }
    >
      <div className="space-y-3">
        {/* Compact Identity Header */}
        <div className="flex items-center justify-between gap-3 rounded-[4px] border border-subtle bg-header p-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[3px] border border-strong bg-cell">
              <GameIcon
                kind="item"
                id={item.id}
                size={34}
                alt={item.name}
                fallbackCode={item.shortCode}
                fallbackTone={item.tone}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[14.5px] font-bold text-fg-primary">
                  {item.name}
                </span>
                <StateTag tone={item.state === 'fluid' ? 'blue' : 'muted'}>
                  {item.state === 'fluid' ? '流体' : '固体'}
                </StateTag>
                {isConstructionMaterial(item.id) ? (
                  <StateTag tone="teal">建材</StateTag>
                ) : null}
                {proliferatorSpec ? (
                  <StateTag tone="purple">
                    增产 Mk.{PROLIFERATOR_ROMAN[proliferatorSpec.tier]}
                  </StateTag>
                ) : null}
              </div>
              <div className="text-[11.5px] text-fg-secondary tabular-nums">
                {item.stackSize}/格 · 占 {usedSlots} 格 · 仓储{' '}
                <strong className="text-sky">
                  {storageBreakdown.storage.toLocaleString()}
                </strong>
              </div>
            </div>
          </div>

          <div className="shrink-0 rounded-[3px] border border-subtle bg-panel px-2.5 py-1 text-right tabular-nums">
            <div className="text-[10px] text-fg-muted">背包</div>
            <div
              className={cn(
                'text-[18px] font-extrabold leading-tight',
                totalStock > 0 ? 'text-teal' : 'text-fg-muted',
              )}
            >
              {totalStock.toLocaleString()}
            </div>
          </div>
        </div>

        {/* 1-line Spec Strip for Fuel / Proliferator / Bot */}
        {proliferatorSpec ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[3px] border border-quantum/40 bg-quantum-soft px-2.5 py-1.5 text-[11.5px] tabular-nums">
            <span className="inline-flex items-center gap-1 font-semibold text-quantum">
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {proliferatorSpec.baseCharges}次/瓶（自喷 {Math.round(proliferatorSpec.baseCharges * 1.25)}次）
              </span>
            </span>
            <span className="text-fg-secondary">
              额外 +{Math.round(proliferatorSpec.extraBonus * 1000) / 10}% / 加速 +
              {Math.round(proliferatorSpec.speedBonus * 100)}% · 功耗{' '}
              {proliferatorSpec.powerMultiplier.toFixed(2)}×
            </span>
          </div>
        ) : item.fuelBurnRatePerMin ? (
          <div className="flex items-center gap-1.5 rounded-[3px] border border-amber/40 bg-amber-soft px-2.5 py-1.5 text-[11.5px] text-amber tabular-nums">
            <Flame className="h-3.5 w-3.5 shrink-0" />
            <span>
              火力燃料：{item.fuelBurnRatePerMin}/m → +2.16 MW（增产最高 +25%）
            </span>
          </div>
        ) : item.id === 'deuteron_fuel_rod' ? (
          <div className="flex items-center gap-1.5 rounded-[3px] border border-sky/40 bg-sky-soft px-2.5 py-1.5 text-[11.5px] text-sky tabular-nums">
            <Zap className="h-3.5 w-3.5 shrink-0" />
            <span>微型聚变站燃料：1.0/m → +15.00 MW（增产最高 +25% 达 18.75 MW 不增耗）</span>
          </div>
        ) : item.id === 'antimatter_fuel_rod' ? (
          <div className="flex items-center gap-1.5 rounded-[3px] border border-danger/40 bg-danger-soft px-2.5 py-1.5 text-[11.5px] text-danger tabular-nums">
            <Zap className="h-3.5 w-3.5 shrink-0" />
            <span>人造恒星燃料：0.5/m → +72.00 MW（Mk.III 喷涂功率翻倍达 +144.0 MW）</span>
          </div>
        ) : null}

        {/* Stratified Tabs */}
        <AppTabs
          value={activeTab}
          onValueChange={(v) =>
            setActiveTab(v as 'source' | 'usage' | 'inventory')
          }
          items={tabItems}
          listClassName="w-full grid grid-cols-3"
        >
          {/* TAB 1: Source & Hand Craft / Mine */}
          <AppTabsContent value="source" className="mt-3 space-y-2.5">
            {/* Quick Hand Craft / Hand Mine Bar */}
            {handRecipe ? (
              <div className="space-y-2 rounded-[3px] border border-subtle border-l-2 border-l-teal bg-header p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                  <span className="inline-flex items-center gap-1.5 font-bold text-fg-primary">
                    <Hammer className="h-3.5 w-3.5 text-teal" />
                    <span>手动合成</span>
                    <span className="font-normal text-fg-muted tabular-nums">
                      ({handDurationSec}s/次)
                    </span>
                  </span>
                  {handRecipeUnlocked ? (
                    <div className="flex items-center gap-1">
                      <AppButton
                        size="xs"
                        variant={craftPlan1?.ok ? 'primary' : 'default'}
                        disabled={isVisitor || !craftPlan1?.ok}
                        onClick={() => handleCraft(1)}
                      >
                        ×1
                      </AppButton>
                      <AppButton
                        size="xs"
                        disabled={isVisitor || !craftPlan5?.ok}
                        onClick={() => handleCraft(5)}
                      >
                        ×5
                      </AppButton>
                      <AppButton
                        size="xs"
                        disabled={isVisitor || !craftPlan10?.ok}
                        onClick={() => handleCraft(10)}
                      >
                        ×10
                      </AppButton>
                    </div>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber">
                      <Lock className="h-3 w-3" />
                      <span>需 {handReqTech?.name ?? '前置科技'}</span>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] tabular-nums">
                  {handRecipe.inputs.map((slot, idx) => {
                    const inp = ITEMS_BY_ID[slot.itemId];
                    const have = Math.floor(warehouse[slot.itemId] ?? 0);
                    const ok = have >= slot.amount;
                    const coveredByRecursion = !ok && Boolean(craftPlan1?.ok);
                    return (
                      <span
                        key={slot.itemId}
                        className="inline-flex items-center gap-1"
                      >
                        {idx > 0 ? (
                          <span className="text-fg-muted">+</span>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => navigateToItem(inp.id)}
                          className={cn(
                            'inline-flex cursor-pointer items-center gap-1 rounded-[2px] border px-1.5 py-0.5 transition-colors hover:border-teal',
                            ok
                              ? 'border-subtle bg-panel text-fg-primary'
                              : coveredByRecursion
                                ? 'border-sky/60 bg-sky-soft text-sky'
                                : 'border-amber/60 bg-amber-soft text-amber',
                          )}
                        >
                          <GameIcon
                            kind="item"
                            id={inp.id}
                            size={15}
                            alt={inp.name}
                            fallbackCode={inp.shortCode}
                            fallbackTone={inp.tone}
                          />
                          <span>{inp.name}</span>
                          <span className="font-bold">×{slot.amount}</span>
                          <span className="text-[10px] opacity-75">
                            ({have})
                          </span>
                        </button>
                      </span>
                    );
                  })}
                  <ArrowRight className="h-3.5 w-3.5 text-teal" />
                  {handRecipe.outputs.map((slot) => {
                    const out = ITEMS_BY_ID[slot.itemId];
                    return (
                      <span
                        key={slot.itemId}
                        className="inline-flex items-center gap-1 rounded-[2px] border border-teal/40 bg-teal-soft px-1.5 py-0.5 font-semibold text-teal"
                      >
                        <GameIcon
                          kind="item"
                          id={out.id}
                          size={15}
                          alt={out.name}
                          fallbackCode={out.shortCode}
                          fallbackTone={out.tone}
                        />
                        <span>×{slot.amount}</span>
                      </span>
                    );
                  })}
                </div>

                {/* Recursive Prerequisite Expansion Preview or Missing Leaf Breakdown */}
                {handRecipeUnlocked && craftPlan1?.ok && craftPlan1.expandedSubRecipes ? (
                  <div className="space-y-1.5 rounded-[3px] border border-sky/45 bg-sky-soft/35 px-2 py-1.5 text-[10.5px] tabular-nums">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StateTag tone="blue">AUTO-PRE</StateTag>
                      <span className="font-semibold text-sky">
                        自动展开前置：
                      </span>
                      <span className="text-fg-primary">
                        {prereqSteps1
                          .map((step) => {
                            const r = RECIPES_BY_ID[step.recipeId];
                            const outSlot = r?.outputs[0];
                            const outName = outSlot
                              ? (ITEMS_BY_ID[outSlot.itemId]?.name ?? r.name)
                              : step.recipeId;
                            const outQty = (outSlot?.amount ?? 1) * step.count;
                            return `${outName}×${outQty}`;
                          })
                          .join(' → ')}
                      </span>
                    </div>
                    {leafInputEntries1.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1 text-[10px] text-fg-secondary">
                        <span className="font-semibold text-fg-muted">
                          叶节点扣料 (×1)：
                        </span>
                        {leafInputEntries1.map(([leafId, amt]) => (
                          <span
                            key={leafId}
                            className="inline-flex items-center gap-0.5 rounded-[2px] border border-subtle bg-panel px-1 py-[1px] text-fg-primary"
                          >
                            <span>{ITEMS_BY_ID[leafId]?.name ?? leafId}</span>
                            <span className="font-bold text-teal">×{amt}</span>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : handRecipeUnlocked && missingLeafEntries1.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1 rounded-[3px] border border-amber/50 bg-amber-soft/35 px-2 py-1.5 text-[10.5px] text-amber tabular-nums">
                    <span className="font-semibold">缺少底层原料 (×1)：</span>
                    {missingLeafEntries1.map(([missId, amt]) => (
                      <button
                        key={missId}
                        type="button"
                        onClick={() => navigateToItem(missId)}
                        className="inline-flex cursor-pointer items-center gap-0.5 rounded-[2px] border border-amber/50 bg-panel px-1 py-[1px] text-amber hover:border-teal hover:text-teal"
                      >
                        <span>{ITEMS_BY_ID[missId]?.name ?? missId}</span>
                        <span className="font-bold">×{amt}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {hasUnlockedSolidVein ? (
              <div className="flex items-center justify-between gap-2 rounded-[3px] border border-teal/50 bg-teal-soft px-2.5 py-2 text-[12px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-teal">
                  <Pickaxe className="h-3.5 w-3.5" />
                  <span>已解锁星球含天然「{item.name}」矿脉</span>
                </span>
                <AppButton
                  size="xs"
                  variant="primary"
                  disabled={isVisitor}
                  onClick={handleHandMine}
                >
                  手采 +5
                </AppButton>
              </div>
            ) : null}

            {/* Special Non-Recipe Acquisition Sources */}
            {specialSources.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold tracking-wider text-fg-muted">
                  EXTRACTION // 采集与特殊获取
                </div>
                {specialSources.map((src) => {
                  const bDef = BUILDINGS_BY_ID[src.buildingId];
                  return (
                    <div
                      key={src.key}
                      className="flex items-center justify-between gap-2 rounded-[3px] border border-subtle bg-header px-2.5 py-1.5 text-[12px]"
                    >
                      <span className="inline-flex min-w-0 items-center gap-2 font-semibold text-fg-primary">
                        <GameIcon
                          kind="building"
                          id={src.buildingId}
                          size={20}
                          alt={bDef.name}
                          fallbackCode={bDef.code}
                          fallbackTone={bDef.accent}
                        />
                        <span className="truncate">{src.title}</span>
                      </span>
                      <span className="shrink-0 font-bold text-teal tabular-nums">
                        {src.detail}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {/* Production Recipes */}
            {producedByRecipes.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold tracking-wider text-fg-muted">
                  RECIPES // 产线配方 ({producedByRecipes.length})
                </div>
                {producedByRecipes.map((recipe) => {
                  const unlocked = unlockedRecipes.has(recipe.id);
                  const reqTech = !unlocked
                    ? getRequiredTechForRecipe(recipe.id)
                    : undefined;
                  const bId = getFacilityBuildingIds(recipe.facility)[0];
                  const bDef = BUILDINGS_BY_ID[bId];
                  return (
                    <div
                      key={recipe.id}
                      className={cn(
                        'space-y-1.5 rounded-[3px] border border-l-2 bg-header p-2',
                        unlocked
                          ? 'border-subtle border-l-teal'
                          : 'border-subtle border-l-amber opacity-75',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-bold text-fg-primary">
                          <GameIcon
                            kind="building"
                            id={bId}
                            size={16}
                            alt={bDef.name}
                            fallbackCode={bDef.code}
                            fallbackTone={bDef.accent}
                          />
                          <span className="truncate">{recipe.name}</span>
                        </span>
                        {unlocked ? (
                          <span className="shrink-0 text-[11px] text-teal tabular-nums">
                            {recipe.durationSec}s
                          </span>
                        ) : (
                          <StateTag tone="orange">
                            需 {reqTech?.name ?? '科技'}
                          </StateTag>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1 text-[11.5px] tabular-nums">
                        {recipe.inputs.map((slot, idx) => {
                          const inp = ITEMS_BY_ID[slot.itemId];
                          return (
                            <span
                              key={slot.itemId}
                              className="inline-flex items-center gap-1"
                            >
                              {idx > 0 ? (
                                <span className="text-fg-muted">+</span>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => navigateToItem(inp.id)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] bg-panel px-1.5 py-0.5 text-fg-primary hover:text-teal"
                              >
                                <GameIcon
                                  kind="item"
                                  id={inp.id}
                                  size={14}
                                  alt={inp.name}
                                  fallbackCode={inp.shortCode}
                                  fallbackTone={inp.tone}
                                />
                                <span>{inp.name}</span>
                                <span className="font-bold text-sky">
                                  ×{slot.amount}
                                </span>
                              </button>
                            </span>
                          );
                        })}
                        <ArrowRight className="mx-0.5 h-3 w-3 text-teal" />
                        {recipe.outputs.map((slot, idx) => {
                          const out = ITEMS_BY_ID[slot.itemId];
                          return (
                            <span
                              key={slot.itemId}
                              className="inline-flex items-center gap-1"
                            >
                              {idx > 0 ? (
                                <span className="text-fg-muted">+</span>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => navigateToItem(out.id)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] bg-panel px-1.5 py-0.5 text-fg-primary hover:text-teal"
                              >
                                <GameIcon
                                  kind="item"
                                  id={out.id}
                                  size={14}
                                  alt={out.name}
                                  fallbackCode={out.shortCode}
                                  fallbackTone={out.tone}
                                />
                                <span>{out.name}</span>
                                <span className="font-bold text-teal">
                                  ×{slot.amount}
                                </span>
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </AppTabsContent>

          {/* TAB 2: Downstream Usage */}
          <AppTabsContent value="usage" className="mt-3 space-y-3">
            {/* Special Functional Role */}
            {item.id === 'logistics_bot' ? (
              <div className="rounded-[3px] border border-teal/40 border-l-2 border-l-teal bg-header px-2.5 py-2 text-[12px]">
                <div className="font-bold text-teal">
                  仓储配送载体：装入储物仓 / 大型储物仓（上限 10 架）
                </div>
                <div className="mt-0.5 text-[11.5px] text-fg-secondary">
                  单架运力 30/m，开启「仓储配送至背包」后按背包配额自动补给（30~90 kW）。
                </div>
              </div>
            ) : null}
            {item.id === 'logistics_drone' ? (
              <div className="rounded-[3px] border border-sky/40 border-l-2 border-l-sky bg-header px-2.5 py-2 text-[12px]">
                <div className="font-bold text-sky">
                  行星内物流载体：装入 [PLS] / [ILS]（上限 50 架）
                </div>
                <div className="mt-0.5 text-[11.5px] text-fg-secondary">
                  负责同星球内物流站之间的自动点对点供需调拨。
                </div>
              </div>
            ) : null}
            {item.id === 'logistics_vessel' ? (
              <div className="rounded-[3px] border border-quantum/40 border-l-2 border-l-quantum bg-header px-2.5 py-2 text-[12px]">
                <div className="font-bold text-quantum">
                  星际物流载体：装入 [ILS] 星际物流站（上限 10 艘）
                </div>
                <div className="mt-0.5 text-[11.5px] text-fg-secondary">
                  负责跨行星及跨恒星系运输（跨星系需消耗空间翘曲器）。
                </div>
              </div>
            ) : null}
            {item.id === 'space_warper' ? (
              <div className="rounded-[3px] border border-quantum/40 border-l-2 border-l-quantum bg-header px-2.5 py-2 text-[12px]">
                <div className="font-bold text-quantum">
                  跨星系曲速耗材：装入 [ILS] 翘曲器槽（2 枚/航次）
                </div>
              </div>
            ) : null}
            {item.id === 'graviton_lens' ? (
              <div className="rounded-[3px] border border-teal/40 border-l-2 border-l-teal bg-header px-2.5 py-2 text-[12px]">
                <div className="font-bold text-teal">
                  光学催化：送入 [RAY] 射线接收站（0.05/m → 2.0× 功率或光子产出）
                </div>
              </div>
            ) : null}

            {usedInRecipes.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold tracking-wider text-fg-muted">
                  DOWNSTREAM RECIPES // 参与合成 ({usedInRecipes.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {usedInRecipes.map((rec) => {
                    const out = ITEMS_BY_ID[rec.outputs[0].itemId];
                    return (
                      <button
                        key={rec.id}
                        type="button"
                        onClick={() => navigateToItem(out.id)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-[3px] border border-subtle bg-header px-2 py-1 text-[11.5px] text-fg-primary transition-colors hover:border-teal hover:bg-cell"
                      >
                        <GameIcon
                          kind="item"
                          id={out.id}
                          size={15}
                          alt={out.name}
                          fallbackCode={out.shortCode}
                          fallbackTone={out.tone}
                        />
                        <span className="font-semibold">{rec.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {usedInBuildings.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold tracking-wider text-fg-muted">
                  BUILDINGS // 建筑造价 ({usedInBuildings.length})
                </div>
                <div className="flex flex-wrap gap-1.5 tabular-nums">
                  {usedInBuildings.map(({ building, amount }) => (
                    <span
                      key={building.id}
                      className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-header px-2 py-1 text-[11.5px] text-fg-primary"
                    >
                      <GameIcon
                        kind="building"
                        id={building.id}
                        size={15}
                        alt={building.name}
                        fallbackCode={building.code}
                        fallbackTone={building.accent}
                      />
                      <span>{building.name}</span>
                      <span className="font-bold text-teal">×{amount}</span>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {usedInBelts.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold tracking-wider text-fg-muted">
                  BELTS // 传送带造价
                </div>
                <div className="flex flex-wrap gap-1.5 tabular-nums">
                  {usedInBelts.map(({ spec, amount }) => (
                    <span
                      key={spec.tier}
                      className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-header px-2 py-1 text-[11.5px] text-fg-primary"
                    >
                      <GameIcon
                        kind="building"
                        id={spec.iconId}
                        size={15}
                        alt={spec.name}
                        fallbackCode={spec.code}
                        fallbackTone={spec.tone}
                      />
                      <span>{spec.name}</span>
                      <span className="font-bold text-teal">×{amount}</span>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {totalUsageCount === 0 ? (
              <div className="rounded-[3px] border border-subtle bg-header py-6 text-center text-[12px] text-fg-muted">
                该物品为终局产物，无下游合成或建造消耗。
              </div>
            ) : null}
          </AppTabsContent>

          {/* TAB 3: Inventory, Delivery Quota & Discard */}
          <AppTabsContent value="inventory" className="mt-3 space-y-3">
            <div className="rounded-[3px] border border-subtle bg-header p-2.5">
              <KvRow
                label="背包当前存量"
                value={`${totalStock.toLocaleString()} (占 ${usedSlots} 格)`}
                tone="teal"
              />
              <KvRow
                label="画布仓储 / 物流站在仓"
                value={storageBreakdown.storage.toLocaleString()}
                tone="blue"
              />
              <KvRow
                label="产线设备出口缓存"
                value={storageBreakdown.inLineBuffer.toLocaleString()}
                tone="muted"
              />
            </div>

            {/* Auto-Resupply Quota */}
            <div className="space-y-2 rounded-[3px] border border-subtle border-l-2 border-l-sky bg-header p-2.5">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-fg-primary">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-sky" />
                  <span>仓储配送自动补给配额</span>
                </span>
                <StateTag
                  tone={
                    quotaValue === 0
                      ? 'red'
                      : quotaValue !== null
                        ? 'orange'
                        : 'muted'
                  }
                >
                  {quotaValue === 0
                    ? '禁补 (0)'
                    : quotaValue !== null
                      ? `上限 ${quotaValue}`
                      : '不限 (默认)'}
                </StateTag>
              </div>
              <p className="text-[11px] text-fg-muted">
                控制装配了「配送运输机」的储物仓自动向背包补给该物品的上限。
              </p>
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                {BACKPACK_QUOTA_PRESETS.map((preset) => (
                  <AppButton
                    key={preset.label}
                    size="xs"
                    active={quotaValue === preset.value}
                    disabled={isVisitor}
                    onClick={() => setBackpackItemQuota(item.id, preset.value)}
                    className="tabular-nums"
                  >
                    {preset.label}
                  </AppButton>
                ))}
              </div>
            </div>

            {/* Discard / Destroy */}
            {totalStock > 0 && !isVisitor ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[3px] border border-danger/40 border-l-2 border-l-danger bg-header p-2.5">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-fg-primary">
                  <Trash2 className="h-3.5 w-3.5 text-danger" />
                  <span>丢弃销毁以腾出格位</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <AppButton
                    size="xs"
                    onClick={() =>
                      discardBackpackItem(item.id, Math.min(10, totalStock))
                    }
                  >
                    丢弃 ×{Math.min(10, totalStock)}
                  </AppButton>
                  <AppButton
                    size="xs"
                    onClick={() =>
                      discardBackpackItem(
                        item.id,
                        Math.min(item.stackSize, totalStock),
                      )
                    }
                  >
                    丢弃 1 组 ({Math.min(item.stackSize, totalStock)})
                  </AppButton>
                  <AppButton
                    size="xs"
                    variant="danger"
                    onClick={handleDiscardAll}
                  >
                    全部销毁
                  </AppButton>
                </div>
              </div>
            ) : null}
          </AppTabsContent>
        </AppTabs>
      </div>
    </AppDialog>
  );
}
