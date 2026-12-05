import {
  ArrowRight,
  Cpu,
  Flame,
  Hammer,
  Layers,
  Lock,
  Pickaxe,
  SlidersHorizontal,
  Sparkles,
  Trash2,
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
  toast,
  useConfirm,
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
  calcSlotHeadroom,
  isConstructionMaterial,
  isMinableSolidVein,
  type ItemId,
} from '@/data/items';
import {
  RECIPES_LIST,
  getHandCraftDurationSec,
  getHandCraftRecipeForItem,
  type RecipeFacility,
} from '@/data/recipes';
import {
  getEffectiveMiningMultiplier,
  getRequiredTechForRecipe,
  getUnlockedRecipes,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import { engineClient } from '@/services/engineClient';
import {
  applyMaterialDelta,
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
  onOpenCraftQueue: () => void;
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

  const item = itemId ? ITEMS_BY_ID[itemId] : null;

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
  const quotaValue =
    typeof backpackQuotas?.[item.id] === 'number'
      ? backpackQuotas[item.id]!
      : null;
  const isSolidVein = isMinableSolidVein(item.id);
  const proliferatorSpec = item.proliferatorTier
    ? PROLIFERATOR_SPECS[item.proliferatorTier]
    : null;
  const handRecipe = getHandCraftRecipeForItem(item.id);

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
  const handRecipeUnlocked = handRecipe
    ? unlockedRecipes.has(handRecipe.id)
    : false;
  const handReqTech =
    handRecipe && !handRecipeUnlocked
      ? getRequiredTechForRecipe(handRecipe.id)
      : undefined;
  const handDurationSec = handRecipe ? getHandCraftDurationSec(handRecipe) : 0;
  const maxCraftable = handRecipe
    ? handRecipe.inputs.reduce((minC, slot) => {
        const have = Math.floor(warehouse[slot.itemId] ?? 0);
        return Math.min(minC, Math.floor(have / slot.amount));
      }, Infinity)
    : 0;

  const queuedTotal = craftQueue.reduce(
    (sum, j) => sum + Math.max(0, j.totalCount - j.completedCount),
    0,
  );

  const handleCraft = (count: number) => {
    if (!handRecipe) return;
    if (enqueueManualCraft(handRecipe.id, count)) {
      onOpenCraftQueue();
    }
  };

  const executeDiscard = (rawAmount: number) => {
    if (isVisitor || totalStock <= 0) return;
    const actual = Math.min(Math.floor(rawAmount), totalStock);
    if (actual <= 0) return;
    engineClient.send({
      type: 'DISCARD_BACKPACK_ITEM',
      itemId: item.id,
      amount: actual,
    });
    useRuntimeStore.getState().applyOptimisticWarehouseDelta({
      [item.id]: -actual,
    });
    toast.warning(`已丢弃销毁 ${item.name} ×${actual.toLocaleString()}`, {
      description: '已永久清除该部分库存并释放对应背包格位。',
    });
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
        executeDiscard(totalStock);
      }
    });
  };

  return (
    <AppDialog
      open={Boolean(item)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`ITEM SPEC // ${item.shortCode}`}
      subtitle={item.name}
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <div>
            {queuedTotal > 0 ? (
              <AppButton
                size="sm"
                variant="primary"
                onClick={onOpenCraftQueue}
              >
                <Hammer className="h-3.5 w-3.5" />
                <span>查看合成进度 ({queuedTotal})</span>
              </AppButton>
            ) : null}
          </div>
          <AppButton size="sm" onClick={onClose}>
            关闭
          </AppButton>
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* Identity Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-subtle bg-header p-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[4px] border border-strong bg-cell">
              <GameIcon
                kind="item"
                id={item.id}
                size={42}
                alt={item.name}
                fallbackCode={item.shortCode}
                fallbackTone={item.tone}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[15px] font-bold text-fg-primary">
                  {item.name}
                </span>
                <span className="rounded-[2px] border border-subtle bg-base px-1.5 py-[1px] text-[10.5px] font-semibold text-fg-secondary">
                  {item.shortCode}
                </span>
                {isConstructionMaterial(item.id) ? (
                  <StateTag tone="teal">工程建材</StateTag>
                ) : null}
                {proliferatorSpec ? (
                  <StateTag tone="purple">
                    增产剂 Mk.{PROLIFERATOR_ROMAN[proliferatorSpec.tier]}
                  </StateTag>
                ) : null}
                {quotaValue === 0 ? (
                  <StateTag tone="red">禁补</StateTag>
                ) : quotaValue !== null ? (
                  <StateTag tone="orange">配额 {quotaValue}</StateTag>
                ) : null}
                <StateTag tone={item.state === 'fluid' ? 'blue' : 'muted'}>
                  {item.state === 'fluid' ? '流体' : '固体'}
                </StateTag>
                {item.fuelBurnRatePerMin ? (
                  <StateTag tone="orange">火力燃料</StateTag>
                ) : null}
                {item.id === 'deuteron_fuel_rod' ? (
                  <StateTag tone="blue">聚变燃料</StateTag>
                ) : null}
                {item.id === 'antimatter_fuel_rod' ? (
                  <StateTag tone="red">反物质燃料</StateTag>
                ) : null}
                {item.id === 'critical_photon' ? (
                  <StateTag tone="orange">戴森光子</StateTag>
                ) : null}
              </div>

              {item.fuelBurnRatePerMin ? (
                <div className="inline-flex items-center gap-1 text-[12px] text-amber tabular-nums">
                  <Flame className="h-3.5 w-3.5" />
                  <span>
                    火力发电厂燃料：燃烧速率 {item.fuelBurnRatePerMin}/m → 输出 +2.16 MW（接入增产喷涂最高 +25% 发电效能）
                  </span>
                </div>
              ) : item.id === 'deuteron_fuel_rod' ? (
                <div className="inline-flex items-center gap-1 text-[12px] text-sky tabular-nums">
                  <Zap className="h-3.5 w-3.5" />
                  <span>
                    微型聚变发电站燃料：消耗 2/m → 输出 +15.00 MW
                  </span>
                </div>
              ) : item.id === 'antimatter_fuel_rod' ? (
                <div className="inline-flex items-center gap-1 text-[12px] text-danger tabular-nums">
                  <Zap className="h-3.5 w-3.5" />
                  <span>
                    高能发电用途：人造恒星燃料（1.0/min → +72.00 MW）
                  </span>
                </div>
              ) : null}

              <div className="text-[12px] text-fg-secondary tabular-nums">
                堆叠上限 {item.stackSize}/格 · 仓/塔在仓：{storageBreakdown.storage.toLocaleString()}
                {storageBreakdown.storage > 0 ? '（右键储物仓/储液罐可取出）' : ''}
              </div>
            </div>
          </div>

          <div className="rounded-[3px] border border-subtle bg-panel px-3 py-1.5 text-right tabular-nums">
            <div className="text-[11px] text-fg-muted">背包当前可用</div>
            <div
              className={cn(
                'text-[20px] font-extrabold leading-tight',
                totalStock > 0 ? 'text-teal' : 'text-fg-muted',
              )}
            >
              {totalStock.toLocaleString()}
            </div>
          </div>
        </div>

        {/* Per-Item Auto-Resupply Quota Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-subtle border-l-2 border-l-sky bg-header px-3 py-2">
          <div className="flex items-center gap-2 text-[12px]">
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-sky" />
            <span className="font-semibold text-fg-primary">
              RESUPPLY QUOTA // 自动补给配额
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
          <div className="flex flex-wrap items-center gap-1">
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

        {/* Proliferator Specification Card */}
        {proliferatorSpec ? (
          <ModuleBox
            title={`PROLIFERATOR // 增产剂 Mk.${PROLIFERATOR_ROMAN[proliferatorSpec.tier]} 规格`}
            status={<Sparkles className="h-3.5 w-3.5 text-quantum" />}
          >
            <div className="grid grid-cols-2 gap-x-4 gap-y-1">
              <KvRow
                label="基础喷涂次数"
                value={`${proliferatorSpec.baseCharges} 次/瓶（自喷涂最高 ${Math.round(proliferatorSpec.baseCharges * 1.25)} 次）`}
                tone="blue"
              />
              <KvRow
                label="额外产出加成"
                value={`+${(proliferatorSpec.extraBonus * 100).toFixed(1).replace(/\.0$/, '')}%`}
                tone="teal"
              />
              <KvRow
                label="生产加速加成"
                value={`+${Math.round(proliferatorSpec.speedBonus * 100)}%`}
                tone="orange"
              />
              <KvRow
                label="功耗增幅"
                value={`+${Math.round((proliferatorSpec.powerMultiplier - 1) * 100)}% (${proliferatorSpec.powerMultiplier.toFixed(2)}×)`}
                tone="red"
              />
            </div>
            <p className="mt-1.5 rounded-[2px] border border-subtle bg-panel px-2 py-1 text-[11px] text-fg-secondary">
              接入 [SPR] 喷涂机 [in-1] 药口即可为经过主路的货物喷涂增产点数；将增产剂自身先经过喷涂机可获得最高 +25% 喷涂次数扩容。
            </p>
          </ModuleBox>
        ) : null}

        {/* Natural Solid Vein Direct Hand-Mining Card (unlocked planets) */}
        {hasUnlockedSolidVein ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-teal/50 border-l-2 border-l-teal bg-teal-soft px-3 py-2">
            <div className="flex items-center gap-2 text-[12px]">
              <Pickaxe className="h-4 w-4 shrink-0 text-teal" />
              <div>
                <div className="font-semibold text-teal">
                  已解锁星球存在天然「{item.name}」矿脉
                </div>
                <div className="text-[11px] text-fg-secondary">
                  可直接手动采集进入背包，或在画布矿脉处部署采矿机自动化开采。
                </div>
              </div>
            </div>
            <AppButton
              size="sm"
              variant="primary"
              disabled={isVisitor}
              onClick={handleHandMine}
            >
              <Pickaxe className="h-3.5 w-3.5" />
              <span>手动采集 +5</span>
            </AppButton>
          </div>
        ) : null}

        {/* Backpack Discard / Destroy Action Bar */}
        {totalStock > 0 && !isVisitor ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-danger/40 border-l-2 border-l-danger bg-header px-3 py-2">
            <div className="flex items-center gap-2 text-[12px]">
              <Trash2 className="h-3.5 w-3.5 shrink-0 text-danger" />
              <span className="font-semibold text-fg-primary">
                DISCARD // 背包丢弃销毁
              </span>
              <span className="text-[11px] text-fg-muted">
                清理多余副产物或废料以腾出背包格位
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <AppButton
                size="xs"
                onClick={() => executeDiscard(Math.min(10, totalStock))}
              >
                丢弃 ×{Math.min(10, totalStock)}
              </AppButton>
              <AppButton
                size="xs"
                onClick={() => executeDiscard(Math.min(item.stackSize, totalStock))}
              >
                丢弃 1 组 ({Math.min(item.stackSize, totalStock)})
              </AppButton>
              <AppButton
                size="xs"
                variant="danger"
                onClick={handleDiscardAll}
              >
                <Trash2 className="h-3 w-3" />
                <span>全部销毁</span>
              </AppButton>
            </div>
          </div>
        ) : null}

        {/* Section 1: Hand-Crafting (Replicator) */}
        <ModuleBox
          title="REPLICATOR // 手动合成（手搓）"
          status={
            handRecipe ? (
              <StateTag tone={handRecipeUnlocked ? 'teal' : 'orange'}>
                {handRecipeUnlocked ? '可手搓' : '待解锁'}
              </StateTag>
            ) : (
              <StateTag tone="muted">不可手搓</StateTag>
            )
          }
        >
          {handRecipe ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[3px] border border-subtle bg-panel p-2.5 text-[12.5px] tabular-nums">
                <div className="flex flex-wrap items-center gap-1.5">
                  {handRecipe.inputs.map((slot, idx) => {
                    const inp = ITEMS_BY_ID[slot.itemId];
                    const have = Math.floor(warehouse[slot.itemId] ?? 0);
                    const ok = have >= slot.amount;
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
                          onClick={() => onSelectItem(inp.id)}
                          title={`点击查看 ${inp.name} 详情`}
                          className={cn(
                            'inline-flex cursor-pointer items-center gap-1.5 rounded-[3px] border px-2 py-1 transition-colors hover:border-teal',
                            ok
                              ? 'border-subtle bg-cell text-fg-primary'
                              : 'border-amber/60 bg-amber-soft text-amber',
                          )}
                        >
                          <GameIcon
                            kind="item"
                            id={inp.id}
                            size={18}
                            alt={inp.name}
                            fallbackCode={inp.shortCode}
                            fallbackTone={inp.tone}
                          />
                          <span className="font-semibold">{inp.name}</span>
                          <span className="font-bold">×{slot.amount}</span>
                          <span className="text-[11px] opacity-80">
                            (库 {have})
                          </span>
                        </button>
                      </span>
                    );
                  })}

                  <ArrowRight className="mx-1 h-4 w-4 shrink-0 text-teal" />

                  {handRecipe.outputs.map((slot) => {
                    const out = ITEMS_BY_ID[slot.itemId];
                    return (
                      <span
                        key={slot.itemId}
                        className="inline-flex items-center gap-1.5 rounded-[3px] border border-teal/40 bg-teal-soft px-2 py-1 text-fg-primary"
                      >
                        <GameIcon
                          kind="item"
                          id={out.id}
                          size={18}
                          alt={out.name}
                          fallbackCode={out.shortCode}
                          fallbackTone={out.tone}
                        />
                        <span className="font-semibold">{out.name}</span>
                        <span className="font-bold text-teal">×{slot.amount}</span>
                      </span>
                    );
                  })}
                </div>

                <span className="text-[12px] text-fg-secondary">
                  单次耗时 <strong className="text-fg-primary">{handDurationSec}s</strong>
                </span>
              </div>

              {handRecipeUnlocked ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] text-fg-secondary tabular-nums">
                    当前原料最多可手搓{' '}
                    <strong className={maxCraftable > 0 ? 'text-teal' : 'text-amber'}>
                      {maxCraftable}
                    </strong>{' '}
                    次（点击将弹出合成进度窗口）
                  </span>
                  <div className="flex items-center gap-1.5">
                    <AppButton
                      size="sm"
                      variant={maxCraftable >= 1 ? 'primary' : 'default'}
                      disabled={isVisitor || maxCraftable < 1}
                      onClick={() => handleCraft(1)}
                    >
                      <Hammer className="h-3.5 w-3.5" />
                      <span>手搓 ×1</span>
                    </AppButton>
                    <AppButton
                      size="sm"
                      disabled={isVisitor || maxCraftable < 5}
                      onClick={() => handleCraft(5)}
                    >
                      <span>手搓 ×5</span>
                    </AppButton>
                    <AppButton
                      size="sm"
                      disabled={isVisitor || maxCraftable < 10}
                      onClick={() => handleCraft(10)}
                    >
                      <span>手搓 ×10</span>
                    </AppButton>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 rounded-[3px] border border-amber/40 bg-amber-soft px-2.5 py-1.5 text-[12px] font-semibold text-amber">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    需先在星际科技树研究「{handReqTech?.name ?? '前置科技'}」解锁该配方后方可手搓
                  </span>
                </div>
              )}
            </div>
          ) : isSolidVein ? (
            <div className="flex items-center gap-2 rounded-[3px] border border-subtle bg-panel px-2.5 py-2 text-[12.5px] text-fg-secondary">
              <Pickaxe className="h-4 w-4 shrink-0 text-teal" />
              <span>
                天然原矿无需合成：可在画布对应矿脉节点（或上方按钮）点击{' '}
                <strong className="text-teal">[手采 +5]</strong>，或连接采矿机自动化采集。
              </span>
            </div>
          ) : (
            <div className="rounded-[3px] border border-subtle bg-panel px-2.5 py-2 text-[12.5px] text-fg-secondary">
              该物料属于天然流体 / 精炼化工 / 科研矩阵类别，不支持手搓，请搭建对应自动化产线生产并送入储物仓。
            </div>
          )}
        </ModuleBox>

        {/* Section 2: Acquisition / Production Sources */}
        <ModuleBox
          title="ACQUISITION // 获取与自动化产线来源"
          status={<Cpu className="h-3.5 w-3.5 text-sky" />}
        >
          <div className="space-y-2">
            {item.category === 'raw' || item.id === 'organic_crystal' ? (
              isSolidVein ? (
                <>
                  <div className="flex items-center gap-2.5 rounded-[3px] border border-subtle bg-panel px-3 py-2 text-[12.5px]">
                    <GameIcon
                      kind="building"
                      id="miner_mk1"
                      size={26}
                      alt="采矿机 Mk.I"
                      fallbackCode="MIN"
                      fallbackTone="blue"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-fg-primary">
                        [MIN] 采矿机 Mk.I · 天然矿脉开采
                        {item.id === 'organic_crystal' ? ' ([05] 熔岩硫酸星)' : ''}
                      </div>
                      <div className="text-[12px] text-fg-secondary tabular-nums">
                        连接画布上的「{item.name}」矿脉，产出{' '}
                        <strong className="text-teal">
                          {(180 * miningBonus).toFixed(0)}/m
                        </strong>
                        ；也可直接手动采集 [手采 +5]。
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 rounded-[3px] border border-subtle border-l-2 border-l-sky bg-panel px-3 py-2 text-[12.5px]">
                    <GameIcon
                      kind="building"
                      id="miner_mk2"
                      size={26}
                      alt="大型采矿机"
                      fallbackCode="MN2"
                      fallbackTone="blue"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-fg-primary">
                        [MN2] 大型采矿机 · 重型高速开采
                      </div>
                      <div className="text-[12px] text-fg-secondary tabular-nums">
                        解锁「位面超工业与极速集装 III」后部署于「{item.name}」矿脉，产出{' '}
                        <strong className="text-sky">
                          {(360 * miningBonus).toFixed(0)}/m
                        </strong>
                        （基准 360/m × 采矿科技加成）。
                      </div>
                    </div>
                  </div>
                </>
              ) : item.id === 'water' ? (
                <div className="flex items-center gap-2.5 rounded-[3px] border border-subtle bg-panel px-3 py-2 text-[12.5px]">
                  <GameIcon
                    kind="building"
                    id="water_pump"
                    size={26}
                    alt="抽水站"
                    fallbackCode="PMP"
                    fallbackTone="blue"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-fg-primary">
                      [PMP] 抽水站 · 海岸抽取
                    </div>
                    <div className="text-[12px] text-fg-secondary tabular-nums">
                      解锁「流体与光学」科技后，将抽水站接入海岸水源点，稳定产出{' '}
                      <strong className="text-teal">
                        {(50 * miningBonus).toFixed(1)}/m
                      </strong>
                      。
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2.5 rounded-[3px] border border-subtle bg-panel px-3 py-2 text-[12.5px]">
                  <GameIcon
                    kind="building"
                    id="oil_extractor"
                    size={26}
                    alt="原油萃取站"
                    fallbackCode="OIL"
                    fallbackTone="orange"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-fg-primary">
                      [OIL] 原油萃取站 · 油井开采
                    </div>
                    <div className="text-[12px] text-fg-secondary tabular-nums">
                      解锁「等离子精炼」科技后，将原油萃取站接入原油渗出点，按油井丰度产出{' '}
                      <strong className="text-amber">
                        {(120 * miningBonus).toFixed(0)}~{(180 * miningBonus).toFixed(0)}/m
                      </strong>
                      。
                    </div>
                  </div>
                </div>
              )
            ) : null}

            {item.id === 'sulfuric_acid' ? (
              <div className="flex items-center gap-2.5 rounded-[3px] border border-amber/50 border-l-2 border-l-amber bg-panel px-3 py-2 text-[12.5px]">
                <GameIcon
                  kind="building"
                  id="water_pump"
                  size={26}
                  alt="抽水站"
                  fallbackCode="PMP"
                  fallbackTone="blue"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-fg-primary">
                    [PMP] 抽水站 · [05] 熔岩硫酸星直抽硫酸海洋
                  </div>
                  <div className="text-[12px] text-fg-secondary tabular-nums">
                    解锁 [05] 熔岩硫酸星后，将抽水站接入天然硫酸海洋点即可免化工直接抽取{' '}
                    <strong className="text-amber">
                      硫酸 {(50 * miningBonus).toFixed(1)}/m
                    </strong>
                    。
                  </div>
                </div>
              </div>
            ) : null}

            {/* Special V2 Acquisition Cards: Deuterium, Hydrogen (Orbital Collector), Accumulator Full */}
            {item.id === 'deuterium' ? (
              <>
                <div className="flex items-center gap-2.5 rounded-[3px] border border-subtle border-l-2 border-l-quantum bg-panel px-3 py-2 text-[12.5px]">
                  <GameIcon
                    kind="building"
                    id="fractionator"
                    size={26}
                    alt="分馏塔"
                    fallbackCode="FRC"
                    fallbackTone="purple"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-fg-primary">
                      [FRC] 分馏塔 · 氢循环分馏
                    </div>
                    <div className="text-[12px] text-fg-secondary tabular-nums">
                      左口输入「氢」，按过氢流量的{' '}
                      <strong className="text-quantum">1% × 并联数</strong>{' '}
                      在侧口分馏产出重氢，主路回流剩余氢（解锁科技：重氢分馏、储能与微型聚变）。
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 rounded-[3px] border border-subtle border-l-2 border-l-sky bg-panel px-3 py-2 text-[12.5px]">
                  <GameIcon
                    kind="building"
                    id="orbital_collector"
                    size={26}
                    alt="轨道采集器"
                    fallbackCode="ORB"
                    fallbackTone="purple"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-fg-primary">
                      [ORB] 轨道采集器 · [04] 环带气态巨星直采
                    </div>
                    <div className="text-[12px] text-fg-secondary tabular-nums">
                      部署于 <strong className="text-sky">[04] 环带气态巨星</strong>{' '}
                      赤道轨道点，免电持续产出{' '}
                      <strong className="text-quantum">
                        重氢 {Math.round(40 * miningBonus)}/m
                      </strong>{' '}
                      + 氢 {Math.round(240 * miningBonus)}/m，自带 5000 上限星际供应池供星际运输船直取。
                    </div>
                  </div>
                </div>
              </>
            ) : null}

            {item.id === 'hydrogen' ? (
              <div className="flex items-center gap-2.5 rounded-[3px] border border-subtle border-l-2 border-l-quantum bg-panel px-3 py-2 text-[12.5px]">
                <GameIcon
                  kind="building"
                  id="orbital_collector"
                  size={26}
                  alt="轨道采集器"
                  fallbackCode="ORB"
                  fallbackTone="purple"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-fg-primary">
                    [ORB] 轨道采集器 · [04] 环带气态巨星直采
                  </div>
                  <div className="text-[12px] text-fg-secondary tabular-nums">
                    在 <strong className="text-sky">[04] 环带气态巨星</strong>{' '}
                    部署轨道采集器，免电持续产出{' '}
                    <strong className="text-teal">
                      氢 {Math.round(240 * miningBonus)}/m
                    </strong>
                    （与重氢 {Math.round(40 * miningBonus)}/m），星际运输船可直接跨星拉取。
                  </div>
                </div>
              </div>
            ) : null}

            {item.id === 'accumulator_full' ? (
              <div className="flex items-center gap-2.5 rounded-[3px] border border-subtle border-l-2 border-l-teal bg-panel px-3 py-2 text-[12.5px]">
                <GameIcon
                  kind="building"
                  id="energy_exchanger"
                  size={26}
                  alt="能量枢纽"
                  fallbackCode="EXC"
                  fallbackTone="orange"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-fg-primary">
                    [EXC] 能量枢纽 · 充电模式产出
                  </div>
                  <div className="text-[12px] text-fg-secondary tabular-nums">
                    将能量枢纽设为 <strong className="text-teal">充电 (CHARGE)</strong>{' '}
                    模式，输入空「蓄电器」并以峰值 -45.0 MW 充入{' '}
                    <strong className="text-teal">90 MJ</strong>（最快 2s/颗 = 30/m）产出满蓄电器；可跨星运输至缺电星球放电释放 +45.0 MW。
                  </div>
                </div>
              </div>
            ) : null}

            {item.id === 'critical_photon' ? (
              <div className="flex items-center gap-2.5 rounded-[3px] border border-amber/50 border-l-2 border-l-amber bg-panel px-3 py-2 text-[12.5px]">
                <GameIcon
                  kind="building"
                  id="ray_receiver"
                  size={26}
                  alt="射线接收站"
                  fallbackCode="RAY"
                  fallbackTone="purple"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-fg-primary">
                    采集/凝聚来源：[RAY] 射线接收站（光子生成模式，戴森球轨道能量凝聚）
                  </div>
                  <div className="text-[12px] text-fg-secondary tabular-nums">
                    研究 <strong className="text-teal">[T28] 引力矩阵与狄拉克逆变</strong>{' '}
                    后，将射线接收站切换至 <strong className="text-amber">光子生成模式</strong>{' '}
                    从戴森球轨道能量池直接凝聚临界光子：常规{' '}
                    <strong className="text-amber">6.0/m</strong>（耗 60 MW 戴森功率），输入引力透镜催化翻倍至{' '}
                    <strong className="text-teal">12.0/m</strong>（耗 120 MW 戴森功率）。
                  </div>
                </div>
              </div>
            ) : null}

            {producedByRecipes.length > 0 ? (
              producedByRecipes.map((recipe) => {
                const unlocked = unlockedRecipes.has(recipe.id);
                const reqTech = !unlocked
                  ? getRequiredTechForRecipe(recipe.id)
                  : undefined;
                const buildingIds = getFacilityBuildingIds(recipe.facility);

                return (
                  <div
                    key={recipe.id}
                    className={cn(
                      'space-y-2 rounded-[3px] border border-l-2 bg-panel p-2.5',
                      unlocked
                        ? 'border-subtle border-l-teal'
                        : 'border-subtle border-l-amber opacity-80',
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-bold text-fg-primary">
                          {recipe.name}
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          {buildingIds.map((bId) => {
                            const bDef = BUILDINGS_BY_ID[bId];
                            return (
                              <span
                                key={bId}
                                className="inline-flex items-center gap-1 rounded-[2px] border border-subtle bg-cell px-1.5 py-0.5 text-[11px] text-fg-secondary"
                              >
                                <GameIcon
                                  kind="building"
                                  id={bId}
                                  size={14}
                                  alt={bDef.name}
                                  fallbackCode={bDef.code}
                                  fallbackTone={bDef.accent}
                                />
                                <span>{bDef.name}</span>
                              </span>
                            );
                          })}
                        </div>
                      </div>

                      {unlocked ? (
                        <span className="text-[11.5px] font-semibold text-teal tabular-nums">
                          周期 {recipe.durationSec}s
                        </span>
                      ) : (
                        <StateTag tone="orange">
                          需 {reqTech?.name ?? '科技'}
                        </StateTag>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 rounded-[2px] border border-subtle bg-base px-2 py-1.5 text-[12px] tabular-nums">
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
                              onClick={() => onSelectItem(inp.id)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] bg-cell px-1.5 py-0.5 text-fg-primary hover:text-teal"
                            >
                              <GameIcon
                                kind="item"
                                id={inp.id}
                                size={16}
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
                      <ArrowRight className="mx-0.5 h-3.5 w-3.5 shrink-0 text-teal" />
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
                              onClick={() => onSelectItem(out.id)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] bg-cell px-1.5 py-0.5 text-fg-primary hover:text-teal"
                            >
                              <GameIcon
                                kind="item"
                                id={out.id}
                                size={16}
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
              })
            ) : null}
          </div>
        </ModuleBox>

        {/* Section 3: Used In (Downstream Recipes, Buildings, Power & Belts) */}
        {usedInRecipes.length > 0 ||
        usedInBuildings.length > 0 ||
        usedInBelts.length > 0 ||
        Boolean(proliferatorSpec) ||
        item.id === 'space_warper' ||
        item.id === 'antimatter_fuel_rod' ||
        item.id === 'graviton_lens' ? (
          <ModuleBox
            title="USAGE // 下游用途与建造需求"
            status={<Layers className="h-3.5 w-3.5 text-teal" />}
          >
            <div className="space-y-2.5">
              {proliferatorSpec ? (
                <div className="flex items-center gap-2.5 rounded-[3px] border border-amber/50 border-l-2 border-l-amber bg-panel px-3 py-2 text-[12.5px] tabular-nums">
                  <GameIcon
                    kind="building"
                    id="spray_coater"
                    size={26}
                    alt="喷涂机"
                    fallbackCode="SPR"
                    fallbackTone="orange"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-fg-primary">
                      喷涂增产用途：[SPR] 喷涂机（基准 {proliferatorSpec.baseCharges} 次/瓶）
                    </div>
                    <div className="text-[12px] text-fg-secondary">
                      送入喷涂机 [in-1] 为主路物料喷涂增产点数：提供{' '}
                      <strong className="text-teal">
                        +{(proliferatorSpec.extraBonus * 100).toFixed(1).replace(/\.0$/, '')}% 额外产出
                      </strong>{' '}
                      或{' '}
                      <strong className="text-amber">
                        +{Math.round(proliferatorSpec.speedBonus * 100)}% 生产加速
                      </strong>
                      （功耗 {proliferatorSpec.powerMultiplier.toFixed(2)}×）。
                    </div>
                  </div>
                </div>
              ) : null}
              {item.id === 'space_warper' ? (
                <div className="flex items-center gap-2.5 rounded-[3px] border border-quantum/50 border-l-2 border-l-quantum bg-panel px-3 py-2 text-[12.5px] tabular-nums">
                  <GameIcon
                    kind="building"
                    id="interstellar_logistics_station"
                    size={26}
                    alt="星际物流站"
                    fallbackCode="ILS"
                    fallbackTone="purple"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-fg-primary">
                      跨恒星系远航消耗：[ILS] 星际物流站（2 枚/航次）
                    </div>
                    <div className="text-[12px] text-fg-secondary">
                      装填入星际物流站翘曲器机库（上限 200 枚）：往返外星系 [05] 熔岩硫酸星 / [06] 蓝巨星极磁伴星每船消耗 2 枚；母星系内免消耗。
                    </div>
                  </div>
                </div>
              ) : null}
              {item.id === 'antimatter_fuel_rod' ? (
                <div className="flex items-center gap-2.5 rounded-[3px] border border-danger/50 border-l-2 border-l-danger bg-panel px-3 py-2 text-[12.5px] tabular-nums">
                  <GameIcon
                    kind="building"
                    id="artificial_star"
                    size={26}
                    alt="人造恒星"
                    fallbackCode="SUN"
                    fallbackTone="orange"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-fg-primary">
                      高能发电用途：[SUN] 人造恒星（1.0/min → +72.00 MW）
                    </div>
                    <div className="text-[12px] text-fg-secondary">
                      送入人造恒星 [in-0] 燃料槽，以 <strong className="text-danger">1.0/min</strong> 满载湮灭燃烧，为所在星球电网稳定输出{' '}
                      <strong className="text-teal">+72.00 MW</strong> 终极电力。
                    </div>
                  </div>
                </div>
              ) : null}
              {item.id === 'graviton_lens' ? (
                <div className="flex items-center gap-2.5 rounded-[3px] border border-teal/40 border-l-2 border-l-teal bg-panel px-3 py-2 text-[12.5px] tabular-nums">
                  <GameIcon
                    kind="building"
                    id="ray_receiver"
                    size={26}
                    alt="射线接收站"
                    fallbackCode="RAY"
                    fallbackTone="purple"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-fg-primary">
                      光学催化用途：[RAY] 射线接收站（0.10/min → 2.0× 催化）
                    </div>
                    <div className="text-[12px] text-fg-secondary">
                      可选送入射线接收站 [in-0] 催化槽，仅消耗 <strong className="text-teal">0.10/min</strong> 即可将并网发电（+30 MW）或临界光子产出（12/m）翻倍。
                    </div>
                  </div>
                </div>
              ) : null}
              {usedInRecipes.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="text-[11.5px] font-semibold text-fg-muted">
                    作为原料参与合成（点击可查看成品详情）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {usedInRecipes.map((rec) => {
                      const out = ITEMS_BY_ID[rec.outputs[0].itemId];
                      return (
                        <button
                          key={rec.id}
                          type="button"
                          onClick={() => onSelectItem(out.id)}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2 py-1 text-[12px] text-fg-primary transition-colors hover:border-teal hover:bg-cell"
                        >
                          <GameIcon
                            kind="item"
                            id={out.id}
                            size={16}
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
                <div className="space-y-1.5 border-t border-subtle pt-2">
                  <div className="text-[11.5px] font-semibold text-fg-muted">
                    用于建造设施（共 {usedInBuildings.length} 种）
                  </div>
                  <div className="flex flex-wrap gap-1.5 tabular-nums">
                    {usedInBuildings.map(({ building, amount }) => (
                      <span
                        key={building.id}
                        className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2 py-1 text-[12px] text-fg-primary"
                      >
                        <GameIcon
                          kind="building"
                          id={building.id}
                          size={16}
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
                <div className="space-y-1.5 border-t border-subtle pt-2">
                  <div className="text-[11.5px] font-semibold text-fg-muted">
                    用于传送带铺设与升级（每组）
                  </div>
                  <div className="flex flex-wrap gap-1.5 tabular-nums">
                    {usedInBelts.map(({ spec, amount }) => (
                      <span
                        key={spec.tier}
                        className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-panel px-2 py-1 text-[12px] text-fg-primary"
                      >
                        <GameIcon
                          kind="building"
                          id={spec.iconId}
                          size={16}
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
            </div>
          </ModuleBox>
        ) : null}
      </div>
    </AppDialog>
  );
}
