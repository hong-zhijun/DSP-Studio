import {
  ArrowRight,
  Cpu,
  Flame,
  Hammer,
  Layers,
  Lock,
  Pickaxe,
} from 'lucide-react';
import { useMemo } from 'react';
import {
  AppButton,
  AppDialog,
  GameIcon,
  ModuleBox,
  StateTag,
} from '@/components/ui';
import { BELT_TIER_LIST } from '@/data/belts';
import {
  BUILDINGS_BY_ID,
  BUILDINGS_LIST,
  type BuildingId,
} from '@/data/buildings';
import {
  ITEMS_BY_ID,
  SOLID_ORE_IDS,
  type ItemId,
} from '@/data/items';
import {
  RECIPES_LIST,
  getHandCraftDurationSec,
  getHandCraftRecipeForItem,
  type RecipeFacility,
} from '@/data/recipes';
import {
  getMiningBonusMultiplier,
  getRequiredTechForRecipe,
  getUnlockedRecipes,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import { enqueueManualCraft } from '@/services/factoryActions';
import { useAuthStore, useRuntimeStore } from '@/stores';

export interface ItemDetailDialogProps {
  itemId: ItemId | null;
  onClose: () => void;
  onSelectItem: (itemId: ItemId) => void;
  onOpenCraftQueue: () => void;
}

function getFacilityBuildingIds(facility: RecipeFacility): BuildingId[] {
  switch (facility) {
    case 'arc_smelter':
      return ['arc_smelter'];
    case 'assembler':
      return ['assembler_mk1', 'assembler_mk2'];
    case 'oil_refinery':
      return ['oil_refinery'];
    case 'chemical_plant':
      return ['chemical_plant'];
    case 'matrix_lab':
      return ['matrix_lab'];
  }
}

export function ItemDetailDialog({
  itemId,
  onClose,
  onSelectItem,
  onOpenCraftQueue,
}: ItemDetailDialogProps) {
  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const craftQueue = useRuntimeStore((s) => s.global.craftQueue);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const nodesById = useRuntimeStore((s) => s.nodesById);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const item = itemId ? ITEMS_BY_ID[itemId] : null;

  const unlockedRecipes = useMemo(
    () => getUnlockedRecipes(unlockedTechIds),
    [unlockedTechIds],
  );
  const miningBonus = useMemo(
    () => getMiningBonusMultiplier(unlockedTechIds),
    [unlockedTechIds],
  );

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
  const isSolidOre = SOLID_ORE_IDS.includes(item.id);
  const handRecipe = getHandCraftRecipeForItem(item.id);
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
                {item.isBuildingMaterial ? (
                  <StateTag tone="teal">工程建材</StateTag>
                ) : null}
                <StateTag tone={item.state === 'fluid' ? 'blue' : 'muted'}>
                  {item.state === 'fluid' ? '流体' : '固体'}
                </StateTag>
                {item.fuelBurnRatePerMin ? (
                  <StateTag tone="orange">火力燃料</StateTag>
                ) : null}
              </div>

              {item.fuelBurnRatePerMin ? (
                <div className="inline-flex items-center gap-1 text-[12px] text-amber tabular-nums">
                  <Flame className="h-3.5 w-3.5" />
                  <span>
                    火力发电厂燃料：消耗 {item.fuelBurnRatePerMin}/m → 输出 +2.16 MW
                  </span>
                </div>
              ) : (
                <div className="text-[12px] text-fg-secondary tabular-nums">
                  堆叠上限 {item.stackSize}/格 · 储物仓在仓：{storageBreakdown.storage}
                  {storageBreakdown.storage > 0 ? '（右键储物仓可取出）' : ''}
                </div>
              )}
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
          ) : isSolidOre ? (
            <div className="flex items-center gap-2 rounded-[3px] border border-subtle bg-panel px-2.5 py-2 text-[12.5px] text-fg-secondary">
              <Pickaxe className="h-4 w-4 shrink-0 text-teal" />
              <span>
                天然原矿无需合成：可在画布对应矿脉节点上直接点击{' '}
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
          {item.category === 'raw' ? (
            <div className="space-y-2">
              {isSolidOre ? (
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
                      [MIN] 采矿机 Mk.I · 自动开采
                    </div>
                    <div className="text-[12px] text-fg-secondary tabular-nums">
                      连接画布上的「{item.name}」矿脉，产出{' '}
                      <strong className="text-teal">
                        {(180 * miningBonus).toFixed(0)}/m
                      </strong>
                      ；也可直接在矿脉节点上点击 [手采 +5]。
                    </div>
                  </div>
                </div>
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
              )}
            </div>
          ) : producedByRecipes.length > 0 ? (
            <div className="space-y-2">
              {producedByRecipes.map((recipe) => {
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
                        <div className="flex items-center gap-1">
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
              })}
            </div>
          ) : null}
        </ModuleBox>

        {/* Section 3: Used In (Downstream Recipes, Buildings & Belts) */}
        {usedInRecipes.length > 0 || usedInBuildings.length > 0 || usedInBelts.length > 0 ? (
          <ModuleBox
            title="USAGE // 下游用途与建造需求"
            status={<Layers className="h-3.5 w-3.5 text-teal" />}
          >
            <div className="space-y-2.5">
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
