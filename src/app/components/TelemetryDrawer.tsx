import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BatteryCharging,
  FlaskConical,
  Globe,
  Infinity as InfinityIcon,
  Layers,
  Orbit,
  Plane,
  Rocket,
  Sun,
  Trophy,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  AppButton,
  AppDrawer,
  AppTabs,
  AppTabsContent,
  GameIcon,
  KvRow,
  ModuleBox,
  SearchFilterInput,
  SegmentedBar,
  StateTag,
} from '@/components/ui';
import { BUILDINGS_BY_ID } from '@/data/buildings';
import { ITEMS_BY_ID, ITEMS_LIST, type ItemId } from '@/data/items';
import {
  TECH_BY_ID,
  TECH_TREE_LIST,
  getEffectiveMiningMultiplier,
  getInfiniteTechLevel,
  getLogisticsBonusMultiplier,
  getLogisticsCarrierMultiplier,
  getRayTransmissionEfficiency,
  getResearchSpeedMultiplier,
  isVictoryUnlocked,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import { useGraphStore, useRuntimeStore } from '@/stores';
import type { LogisticsMode } from '@/types';

export interface TelemetryDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type TelemetryTab = 'production' | 'logistics' | 'grid';
type ProductionScope = 'galaxy' | 'board';
type ProductionFilter = 'active' | 'deficit' | 'all';

interface StationItemSlotEntry {
  nodeId: string;
  boardId: string;
  boardCode: string;
  boardName: string;
  buildingId:
    | 'planetary_logistics_station'
    | 'interstellar_logistics_station'
    | 'orbital_collector';
  nodeLabel: string;
  itemId: ItemId;
  localMode: LogisticsMode | null;
  remoteMode: LogisticsMode | null;
  stock: number;
  maxQuota: number;
  droneCount: number;
  activeDrones: number;
  vesselCount: number;
  activeVessels: number;
}

function renderModeTag(
  prefix: string,
  mode: LogisticsMode | null | undefined,
) {
  if (!mode) return null;
  if (mode === 'supply') {
    return <StateTag tone="teal">{prefix}供应</StateTag>;
  }
  if (mode === 'demand') {
    return <StateTag tone="orange">{prefix}需求</StateTag>;
  }
  return <StateTag tone="muted">{prefix}仓储</StateTag>;
}

function formatMw(kw: number): string {
  return `${(kw / 1000).toFixed(2)} MW`;
}

export function TelemetryDrawer({ open, onOpenChange }: TelemetryDrawerProps) {
  const [activeTab, setActiveTab] = useState<TelemetryTab>('production');
  const [prodScope, setProdScope] = useState<ProductionScope>('galaxy');
  const [prodFilter, setProdFilter] = useState<ProductionFilter>('active');
  const [prodQuery, setProdQuery] = useState('');
  const [logisticsQuery, setLogisticsQuery] = useState('');

  const boards = useGraphStore((s) => s.boards);
  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const graphs = useGraphStore((s) => s.graphs);
  const setActiveBoard = useGraphStore((s) => s.setActiveBoard);

  const workerConnected = useRuntimeStore((s) => s.workerConnected);
  const tickCount = useRuntimeStore((s) => s.tickCount);
  const simTimeSec = useRuntimeStore((s) => s.simTimeSec);
  const tickRateHz = useRuntimeStore((s) => s.tickRateHz);
  const lastTickDurationMs = useRuntimeStore((s) => s.lastTickDurationMs);
  const nodesById = useRuntimeStore((s) => s.nodesById);
  const global = useRuntimeStore((s) => s.global);

  // Vanilla DSP "P" shortcut to toggle production/telemetry dashboard
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key !== 'p' && event.key !== 'P') return;
      if (!open && document.querySelector('[role="dialog"]')) {
        return;
      }
      event.preventDefault();
      onOpenChange(!open);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onOpenChange, open]);

  const activeBoard = useMemo(
    () => boards.find((b) => b.id === activeBoardId) ?? boards[0],
    [activeBoardId, boards],
  );

  const boardById = useMemo(
    () => Object.fromEntries(boards.map((b) => [b.id, b])),
    [boards],
  );

  // Lookup node labels across all boards for flight routes
  const nodeLabelById = useMemo(() => {
    const map: Record<string, { label: string; code: string }> = {};
    for (const graph of Object.values(graphs)) {
      for (const node of graph.nodes) {
        const def = BUILDINGS_BY_ID[node.data.buildingId];
        map[node.id] = {
          label: node.data.label,
          code: def?.code ?? 'NOD',
        };
      }
    }
    return map;
  }, [graphs]);

  // --- Tab 1: Production & Consumption Rows ---
  const rateSource =
    prodScope === 'galaxy' ? global.itemRates : global.boardItemRates;

  const { productionRows, activeItemCount, deficitItemCount } = useMemo(() => {
    const q = prodQuery.trim().toLowerCase();
    let activeCount = 0;
    let deficitCount = 0;

    const allRows = ITEMS_LIST.map((item) => {
      const entry = rateSource?.[item.id];
      const prod = entry?.prodPerMin ?? 0;
      const cons = entry?.consPerMin ?? 0;
      const net = prod - cons;
      const isActive = prod > 0.05 || cons > 0.05;
      const isDeficit = cons > prod + 0.1;
      if (isActive) activeCount += 1;
      if (isDeficit) deficitCount += 1;
      return {
        item,
        prod,
        cons,
        net,
        isActive,
        isDeficit,
      };
    });

    const filtered = allRows.filter((row) => {
      if (prodFilter === 'active' && !row.isActive) return false;
      if (prodFilter === 'deficit' && !row.isDeficit) return false;
      if (!q) return true;
      return (
        row.item.name.toLowerCase().includes(q) ||
        row.item.shortCode.toLowerCase().includes(q) ||
        row.item.id.toLowerCase().includes(q)
      );
    });

    filtered.sort((a, b) => {
      if (a.isDeficit !== b.isDeficit) return Number(b.isDeficit) - Number(a.isDeficit);
      const aActivity = a.prod + a.cons;
      const bActivity = b.prod + b.cons;
      if (Math.abs(bActivity - aActivity) > 0.01) return bActivity - aActivity;
      return a.item.name.localeCompare(b.item.name, 'zh-CN');
    });

    return {
      productionRows: filtered,
      activeItemCount: activeCount,
      deficitItemCount: deficitCount,
    };
  }, [prodFilter, prodQuery, rateSource]);

  // --- Tab 2: Interstellar Logistics Pub/Sub Aggregation ---
  const logisticsSummary = useMemo(() => {
    const entries: StationItemSlotEntry[] = [];
    let plsCount = 0;
    let ilsCount = 0;
    let orbCount = 0;

    for (const board of boards) {
      const graph = graphs[board.id];
      if (!graph) continue;
      for (const node of graph.nodes) {
        const bId = node.data.buildingId;
        if (
          bId !== 'planetary_logistics_station' &&
          bId !== 'interstellar_logistics_station' &&
          bId !== 'orbital_collector'
        ) {
          continue;
        }
        if (bId === 'planetary_logistics_station') plsCount += 1;
        if (bId === 'interstellar_logistics_station') ilsCount += 1;
        if (bId === 'orbital_collector') orbCount += 1;

        const runtime = nodesById[node.id];
        const storage = runtime?.logisticsStorage ?? {};
        const droneCount = runtime?.droneCount ?? node.data.droneCount ?? 0;
        const activeDrones = runtime?.activeDrones ?? 0;
        const vesselCount = runtime?.vesselCount ?? node.data.vesselCount ?? 0;
        const activeVessels = runtime?.activeVessels ?? 0;

        if (bId === 'orbital_collector') {
          const orbItems: ItemId[] = ['hydrogen', 'deuterium'];
          for (const itemId of orbItems) {
            entries.push({
              nodeId: node.id,
              boardId: board.id,
              boardCode: board.code,
              boardName: board.name,
              buildingId: bId,
              nodeLabel: node.data.label,
              itemId,
              localMode: null,
              remoteMode: 'supply',
              stock: Math.floor(storage[itemId] ?? 0),
              maxQuota: 5000,
              droneCount: 0,
              activeDrones: 0,
              vesselCount: 0,
              activeVessels: 0,
            });
          }
          continue;
        }

        const slots = node.data.logisticsSlots ?? [];
        const coveredItems = new Set<ItemId>();
        for (const slot of slots) {
          if (!slot.itemId) continue;
          coveredItems.add(slot.itemId);
          entries.push({
            nodeId: node.id,
            boardId: board.id,
            boardCode: board.code,
            boardName: board.name,
            buildingId: bId,
            nodeLabel: node.data.label,
            itemId: slot.itemId,
            localMode: slot.localMode,
            remoteMode:
              bId === 'interstellar_logistics_station'
                ? (slot.remoteMode ?? 'storage')
                : null,
            stock: Math.floor(storage[slot.itemId] ?? 0),
            maxQuota:
              slot.maxQuota ?? (bId === 'interstellar_logistics_station' ? 10000 : 5000),
            droneCount,
            activeDrones,
            vesselCount,
            activeVessels,
          });
        }

        // Also surface any residual tower inventory not currently assigned to a slot
        for (const [rawId, rawAmt] of Object.entries(storage)) {
          const itemId = rawId as ItemId;
          if (coveredItems.has(itemId) || typeof rawAmt !== 'number' || rawAmt < 1) {
            continue;
          }
          entries.push({
            nodeId: node.id,
            boardId: board.id,
            boardCode: board.code,
            boardName: board.name,
            buildingId: bId,
            nodeLabel: node.data.label,
            itemId,
            localMode: 'storage',
            remoteMode:
              bId === 'interstellar_logistics_station' ? 'storage' : null,
            stock: Math.floor(rawAmt),
            maxQuota: bId === 'interstellar_logistics_station' ? 10000 : 5000,
            droneCount,
            activeDrones,
            vesselCount,
            activeVessels,
          });
        }
      }
    }

    const byItemMap = new Map<ItemId, StationItemSlotEntry[]>();
    for (const entry of entries) {
      const list = byItemMap.get(entry.itemId) ?? [];
      list.push(entry);
      byItemMap.set(entry.itemId, list);
    }

    const q = logisticsQuery.trim().toLowerCase();
    const groups = Array.from(byItemMap.entries())
      .map(([itemId, list]) => {
        const item = ITEMS_BY_ID[itemId];
        const supplyList = list.filter(
          (e) => e.localMode === 'supply' || e.remoteMode === 'supply',
        );
        const demandList = list.filter(
          (e) => e.localMode === 'demand' || e.remoteMode === 'demand',
        );
        const storageOnlyList = list.filter(
          (e) =>
            e.localMode !== 'supply' &&
            e.remoteMode !== 'supply' &&
            e.localMode !== 'demand' &&
            e.remoteMode !== 'demand',
        );
        const totalStock = list.reduce((sum, e) => sum + e.stock, 0);
        const seenEntryKeys = new Set<string>();
        const uniqueEntries: StationItemSlotEntry[] = [];
        for (const entry of [...supplyList, ...demandList, ...storageOnlyList]) {
          const dedupKey = `${entry.nodeId}-${entry.itemId}`;
          if (seenEntryKeys.has(dedupKey)) continue;
          seenEntryKeys.add(dedupKey);
          uniqueEntries.push(entry);
        }
        return {
          item,
          supplyList,
          demandList,
          storageOnlyList,
          uniqueEntries,
          totalStock,
          stationCount: uniqueEntries.length,
        };
      })
      .filter((g) => {
        if (!q) return true;
        return (
          g.item.name.toLowerCase().includes(q) ||
          g.item.shortCode.toLowerCase().includes(q) ||
          g.uniqueEntries.some((s) => s.nodeLabel.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.stationCount - a.stationCount || b.totalStock - a.totalStock);

    return {
      plsCount,
      ilsCount,
      orbCount,
      totalStations: plsCount + ilsCount + orbCount,
      groups,
    };
  }, [boards, graphs, logisticsQuery, nodesById]);

  const dysonShellCapacity = Math.max(0, global.dysonStructurePoints * 20);
  const dysonCellFillRatio =
    dysonShellCapacity > 0
      ? Math.min(1, global.dysonCellSails / dysonShellCapacity)
      : 0;
  const dysonLuminosity = global.dysonLuminosityMultiplier ?? 1;
  const dysonLayers = global.dysonLayers ?? [];
  const enabledDysonLayers = dysonLayers.filter((l) => l.enabled);
  const dysonAbsorbRate = global.dysonAbsorbRatePerMin ?? 15;
  const dysonStructPowerKw = global.dysonStructurePoints * 96 * dysonLuminosity;
  const dysonCellPowerKw = global.dysonCellSails * 36 * dysonLuminosity;
  const dysonSwarmPowerKw = global.dysonSolarSails * 36 * dysonLuminosity;
  const victoryUnlocked = isVictoryUnlocked(global.unlockedTechIds);
  const activeTech = global.activeTechId
    ? TECH_BY_ID[global.activeTechId]
    : null;
  const regularTechCount = TECH_TREE_LIST.filter((t) => !t.isInfinite).length;
  const infiniteLevels = global.infiniteTechLevels ?? {};
  const veinLv = getInfiniteTechLevel(infiniteLevels, 'inf_vein_utilization');
  const rayLv = getInfiniteTechLevel(infiniteLevels, 'inf_ray_transmission');
  const carrierLv = getInfiniteTechLevel(infiniteLevels, 'inf_logistics_carrier');
  const researchLv = getInfiniteTechLevel(infiniteLevels, 'inf_research_speed');
  const effectiveMining = getEffectiveMiningMultiplier(
    global.unlockedTechIds,
    infiniteLevels,
  );
  const rayTransmissionEff = getRayTransmissionEfficiency(infiniteLevels);
  const totalLogisticsMul =
    getLogisticsBonusMultiplier(global.unlockedTechIds) *
    getLogisticsCarrierMultiplier(infiniteLevels);
  const researchSpeedMul = getResearchSpeedMultiplier(infiniteLevels);
  const totalWhiteUploaded = Math.floor(global.totalUniverseMatrixUploaded ?? 0);
  const maxBeltStack = global.maxBeltStack ?? 1;

  return (
    <AppDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="TELEMETRY BUS"
      subtitle="全局产耗统计 [P] · 星际物流与电网"
      side="right"
      widthClassName="w-[540px] max-w-[95vw]"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[11px] text-fg-muted">
            按键盘 <strong className="text-teal">[P]</strong> 随时一键呼出 / 关闭统计面板
          </span>
          <AppButton size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </AppButton>
        </div>
      }
    >
      <AppTabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as TelemetryTab)}
        listClassName="grid w-full grid-cols-3"
        items={[
          {
            value: 'production',
            label: '产耗统计 [P]',
            badge:
              deficitItemCount > 0 ? (
                <StateTag tone="red">{deficitItemCount}</StateTag>
              ) : null,
          },
          {
            value: 'logistics',
            label: '星际物流',
            badge:
              global.logisticsFlights.length > 0 ? (
                <StateTag tone="teal">{global.logisticsFlights.length}</StateTag>
              ) : null,
          },
          {
            value: 'grid',
            label: '电网 & 戴森',
            badge:
              Object.values(global.boardsPower).some(
                (p) => p.powerReqKw > 0 && p.powerSatisfaction < 0.99,
              ) ? (
                <StateTag tone="orange">告警</StateTag>
              ) : null,
          },
        ]}
      >
        {/* ================= TAB 1: PRODUCTION // 产耗统计 [P] ================= */}
        <AppTabsContent value="production" className="mt-3 space-y-3 focus:outline-none">
          {/* Scope & Matrix Summary Strip */}
          <div className="grid grid-cols-2 gap-2">
            <AppButton
              size="sm"
              active={prodScope === 'galaxy'}
              onClick={() => setProdScope('galaxy')}
              className="w-full"
            >
              <Globe className="h-3.5 w-3.5 text-teal" />
              <span>全星系汇总 ({boards.length} 星)</span>
            </AppButton>
            <AppButton
              size="sm"
              active={prodScope === 'board'}
              onClick={() => setProdScope('board')}
              className="w-full"
            >
              <Activity className="h-3.5 w-3.5 text-sky" />
              <span className="truncate">
                当前星球 [{activeBoard?.code ?? '01'}]
              </span>
            </AppButton>
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-3 gap-2 tabular-nums">
            <div className="rounded-[3px] border border-subtle bg-header px-2.5 py-2">
              <div className="text-[10.5px] text-fg-muted">活跃物料</div>
              <div className="text-[15px] font-bold text-teal">
                {activeItemCount}
                <span className="ml-1 text-[10.5px] font-normal text-fg-muted">
                  / {ITEMS_LIST.length}
                </span>
              </div>
            </div>
            <div
              className={cn(
                'rounded-[3px] border bg-header px-2.5 py-2',
                deficitItemCount > 0 ? 'border-danger/60' : 'border-subtle',
              )}
            >
              <div className="text-[10.5px] text-fg-muted">缺料瓶颈</div>
              <div
                className={cn(
                  'text-[15px] font-bold',
                  deficitItemCount > 0 ? 'text-danger' : 'text-teal',
                )}
              >
                {deficitItemCount}
                <span className="ml-1 text-[10.5px] font-normal text-fg-muted">
                  项赤字
                </span>
              </div>
            </div>
            <div
              className={cn(
                'rounded-[3px] border bg-header px-2.5 py-2',
                victoryUnlocked ? 'border-teal/60' : 'border-subtle',
              )}
            >
              <div className="flex items-center justify-between gap-1 text-[10.5px] text-fg-muted">
                <span>星际科技</span>
                {victoryUnlocked ? (
                  <StateTag tone="teal">★ 通关</StateTag>
                ) : null}
              </div>
              <div className="text-[15px] font-bold text-sky">
                {global.unlockedTechIds.length}
                <span className="ml-1 text-[10.5px] font-normal text-fg-muted">
                  / {regularTechCount}
                </span>
              </div>
              {activeTech && !victoryUnlocked ? (
                <div className="truncate text-[9.5px] text-fg-muted">
                  研: {activeTech.name}
                </div>
              ) : null}
            </div>
          </div>

          {/* 6-Color Matrix Live Telemetry & Victory Banner */}
          <div
            className={cn(
              'space-y-1.5 rounded-[3px] border bg-header px-2.5 py-2 tabular-nums',
              victoryUnlocked ? 'border-teal/60' : 'border-subtle',
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px]">
              <span className="inline-flex items-center gap-1 font-semibold tracking-wider text-fg-muted">
                <FlaskConical className="h-3 w-3 text-sky" />
                <span>SIX-COLOR MATRIX // 六色矩阵实时产速 (/m)</span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-[2px] border border-sky/40 bg-sky-soft px-1.5 py-[1px] text-[10px] font-bold text-sky">
                  <GameIcon
                    kind="item"
                    id="universe_matrix"
                    size={11}
                    fallbackCode="WHT"
                    fallbackTone="blue"
                  />
                  <span>累计上传白糖 {totalWhiteUploaded.toLocaleString()}</span>
                </span>
                {victoryUnlocked ? (
                  <span className="inline-flex items-center gap-1 rounded-[2px] border border-teal/50 bg-teal-soft px-1.5 py-[1px] text-[10px] font-bold text-teal">
                    <Trophy className="h-3 w-3 shrink-0" />
                    <span>★ MISSION COMPLETE</span>
                  </span>
                ) : null}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5 text-[11px] font-semibold sm:grid-cols-6">
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-subtle bg-panel px-1.5 py-1 text-sky">
                <GameIcon
                  kind="item"
                  id="em_matrix"
                  size={13}
                  fallbackCode="BLU"
                  fallbackTone="blue"
                />
                <span>{global.blueRatePerMin.toFixed(1)}</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-subtle bg-panel px-1.5 py-1 text-danger">
                <GameIcon
                  kind="item"
                  id="energy_matrix"
                  size={13}
                  fallbackCode="RED"
                  fallbackTone="red"
                />
                <span>{global.redRatePerMin.toFixed(1)}</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-subtle bg-panel px-1.5 py-1 text-amber">
                <GameIcon
                  kind="item"
                  id="structure_matrix"
                  size={13}
                  fallbackCode="YLW"
                  fallbackTone="orange"
                />
                <span>{(global.yellowRatePerMin ?? 0).toFixed(1)}</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-subtle bg-panel px-1.5 py-1 text-quantum">
                <GameIcon
                  kind="item"
                  id="information_matrix"
                  size={13}
                  fallbackCode="PRP"
                  fallbackTone="purple"
                />
                <span>{(global.purpleRatePerMin ?? 0).toFixed(1)}</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-subtle bg-panel px-1.5 py-1 text-teal">
                <GameIcon
                  kind="item"
                  id="gravity_matrix"
                  size={13}
                  fallbackCode="GRN"
                  fallbackTone="teal"
                />
                <span>{(global.greenRatePerMin ?? 0).toFixed(1)}</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-subtle bg-panel px-1.5 py-1 text-fg-primary">
                <GameIcon
                  kind="item"
                  id="universe_matrix"
                  size={13}
                  fallbackCode="WHT"
                  fallbackTone="blue"
                />
                <span>{(global.whiteRatePerMin ?? 0).toFixed(1)}</span>
              </span>
            </div>
          </div>

          {/* Infinite Tech Multipliers & Belt Stacking Telemetry */}
          <div className="space-y-1.5 rounded-[3px] border border-subtle bg-header px-2.5 py-2 tabular-nums">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px]">
              <span className="inline-flex items-center gap-1 font-semibold tracking-wider text-fg-muted">
                <InfinityIcon className="h-3 w-3 text-quantum" />
                <span>GLOBAL MULTIPLIERS // 集装带宽与无限科技倍率</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-sky/40 bg-sky-soft px-1.5 py-[1px] text-[10px] font-semibold text-sky">
                <Layers className="h-2.5 w-2.5" />
                <span>
                  集装 ×{maxBeltStack} 层 (蓝带 {1800 * maxBeltStack}/m)
                </span>
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              <div className="rounded-[2px] border border-subtle bg-panel px-2 py-1">
                <div className="text-[9.5px] text-fg-muted">
                  采集倍率 {veinLv > 0 ? `(∞Lv.${veinLv})` : ''}
                </div>
                <div className="text-[12px] font-bold text-teal">
                  ×{effectiveMining.toFixed(2)}
                </div>
              </div>
              <div className="rounded-[2px] border border-subtle bg-panel px-2 py-1">
                <div className="text-[9.5px] text-fg-muted">
                  射线效率 {rayLv > 0 ? `(∞Lv.${rayLv})` : ''}
                </div>
                <div className="text-[12px] font-bold text-quantum">
                  {(rayTransmissionEff * 100).toFixed(1)}%
                </div>
              </div>
              <div className="rounded-[2px] border border-subtle bg-panel px-2 py-1">
                <div className="text-[9.5px] text-fg-muted">
                  物流运力 {carrierLv > 0 ? `(∞Lv.${carrierLv})` : ''}
                </div>
                <div className="text-[12px] font-bold text-sky">
                  ×{totalLogisticsMul.toFixed(2)}
                </div>
              </div>
              <div className="rounded-[2px] border border-subtle bg-panel px-2 py-1">
                <div className="text-[9.5px] text-fg-muted">
                  科研算力 {researchLv > 0 ? `(∞Lv.${researchLv})` : ''}
                </div>
                <div className="text-[12px] font-bold text-amber">
                  ×{researchSpeedMul.toFixed(2)}
                </div>
              </div>
            </div>
          </div>

          {/* Search + Active / Deficit Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[180px] flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[3px] border border-subtle bg-header px-2.5 py-1.5 text-[11px] tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-fg-secondary">
              <Layers className="h-3.5 w-3.5 text-sky" />
              <span>物流塔出货集装等级</span>
            </span>
            <StateTag tone="blue">
              ×{maxBeltStack} 层 · 蓝带上限 {1800 * maxBeltStack}/m
            </StateTag>
          </div>

          <SearchFilterInput
                value={prodQuery}
                onChange={(e) => setProdQuery(e.target.value)}
                onClear={() => setProdQuery('')}
                placeholder="筛选物料名称或代号..."
              />
            </div>
            <div className="flex items-center gap-1">
              <AppButton
                size="xs"
                active={prodFilter === 'active'}
                onClick={() => setProdFilter('active')}
              >
                仅看活跃 ({activeItemCount})
              </AppButton>
              <AppButton
                size="xs"
                active={prodFilter === 'deficit'}
                onClick={() => setProdFilter('deficit')}
                className={
                  deficitItemCount > 0 && prodFilter !== 'deficit'
                    ? 'border-danger/50 text-danger'
                    : undefined
                }
              >
                仅看赤字 ({deficitItemCount})
              </AppButton>
              <AppButton
                size="xs"
                active={prodFilter === 'all'}
                onClick={() => setProdFilter('all')}
              >
                全部
              </AppButton>
            </div>
          </div>

          {/* Production / Consumption Table */}
          <ModuleBox
            title={
              prodScope === 'galaxy'
                ? 'PRODUCTION // 全星系实时产耗表'
                : `PRODUCTION // [${activeBoard?.code ?? '01'}] ${activeBoard?.name ?? '当前星球'} 产耗`
            }
            status={
              <span className="text-[10.5px] text-fg-muted">
                {productionRows.length} ITEMS
              </span>
            }
          >
            {/* Column Headers */}
            <div className="grid grid-cols-[minmax(0,1.4fr)_82px_82px_88px] items-center gap-2 border-b border-subtle pb-1.5 text-[10.5px] font-bold text-fg-muted">
              <span>物料</span>
              <span className="text-right text-teal">产出 /m</span>
              <span className="text-right text-sky">消耗 /m</span>
              <span className="text-right">净速率差</span>
            </div>

            {productionRows.length > 0 ? (
              <div className="max-h-[420px] space-y-1 overflow-y-auto pr-0.5">
                {productionRows.map(({ item, prod, cons, net, isDeficit }) => {
                  const isSurplus = net > 0.1;
                  return (
                    <div
                      key={item.id}
                      className={cn(
                        'grid grid-cols-[minmax(0,1.4fr)_82px_82px_88px] items-center gap-2 rounded-[3px] border border-l-2 px-2 py-1.5 text-[11.5px] tabular-nums',
                        isDeficit
                          ? 'border-danger/50 border-l-danger bg-danger-soft'
                          : isSurplus
                            ? 'border-subtle border-l-teal bg-panel'
                            : 'border-subtle border-l-strong bg-panel',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <GameIcon
                          kind="item"
                          id={item.id}
                          size={18}
                          alt={item.name}
                          fallbackCode={item.shortCode}
                          fallbackTone={item.tone}
                        />
                        <span className="truncate font-semibold text-fg-primary">
                          {item.name}
                        </span>
                        {isDeficit ? (
                          <AlertTriangle className="h-3 w-3 shrink-0 text-danger" />
                        ) : null}
                      </div>

                      <div
                        className={cn(
                          'text-right font-semibold',
                          prod > 0.05 ? 'text-teal' : 'text-fg-muted',
                        )}
                      >
                        {prod.toFixed(1)}
                      </div>

                      <div
                        className={cn(
                          'text-right font-semibold',
                          cons > 0.05 ? 'text-sky' : 'text-fg-muted',
                        )}
                      >
                        {cons.toFixed(1)}
                      </div>

                      <div className="flex items-center justify-end gap-1">
                        <span
                          className={cn(
                            'font-bold',
                            isDeficit
                              ? 'text-danger'
                              : isSurplus
                                ? 'text-teal'
                                : 'text-fg-muted',
                          )}
                        >
                          {net > 0.05
                            ? `+${net.toFixed(1)}`
                            : net < -0.05
                              ? net.toFixed(1)
                              : '0.0'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-6 text-center text-[11.5px] text-fg-muted">
                {prodFilter === 'deficit'
                  ? '当前视角下暂无缺料赤字项，所有产线供需平衡。'
                  : '当前视角暂无活跃产耗记录；连接产线或切换 [全部] 查看全物料列表。'}
              </div>
            )}
          </ModuleBox>
        </AppTabsContent>

        {/* ================= TAB 2: LOGISTICS // 星际物流供需大表 ================= */}
        <AppTabsContent value="logistics" className="mt-3 space-y-3 focus:outline-none">
          {/* Fleet & Station Summary */}
          <div className="grid grid-cols-4 gap-2 tabular-nums">
            <div className="rounded-[3px] border border-subtle bg-header px-2 py-1.5 text-center">
              <div className="text-[10px] text-fg-muted">行星站 PLS</div>
              <div className="text-[14px] font-bold text-teal">
                {logisticsSummary.plsCount}
              </div>
            </div>
            <div className="rounded-[3px] border border-subtle bg-header px-2 py-1.5 text-center">
              <div className="text-[10px] text-fg-muted">星际站 ILS</div>
              <div className="text-[14px] font-bold text-quantum">
                {logisticsSummary.ilsCount}
              </div>
            </div>
            <div className="rounded-[3px] border border-subtle bg-header px-2 py-1.5 text-center">
              <div className="text-[10px] text-fg-muted">轨道采集器</div>
              <div className="text-[14px] font-bold text-sky">
                {logisticsSummary.orbCount}
              </div>
            </div>
            <div className="rounded-[3px] border border-subtle bg-header px-2 py-1.5 text-center">
              <div className="text-[10px] text-fg-muted">活跃航线</div>
              <div className="text-[14px] font-bold text-amber">
                {global.logisticsFlights.length}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[3px] border border-subtle bg-header px-2.5 py-1.5 text-[11px] tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-fg-secondary">
              <Layers className="h-3.5 w-3.5 text-sky" />
              <span>物流塔出货集装等级</span>
            </span>
            <StateTag tone="blue">
              ×{maxBeltStack} 层 · 蓝带上限 {1800 * maxBeltStack}/m
            </StateTag>
          </div>

          <SearchFilterInput
            value={logisticsQuery}
            onChange={(e) => setLogisticsQuery(e.target.value)}
            onClear={() => setLogisticsQuery('')}
            placeholder="搜索物流物料或站点名称..."
          />

          <ModuleBox
            title="LOGISTICS PUB/SUB // 全星系物流供需大表"
            status={
              <StateTag tone="blue">
                {logisticsSummary.groups.length} ITEMS
              </StateTag>
            }
          >
            {logisticsSummary.groups.length > 0 ? (
              <div className="max-h-[340px] space-y-2.5 overflow-y-auto pr-0.5">
                {logisticsSummary.groups.map((group) => (
                  <div
                    key={group.item.id}
                    className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2"
                  >
                    {/* Item Header */}
                    <div className="flex items-center justify-between gap-2 border-b border-subtle pb-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <GameIcon
                          kind="item"
                          id={group.item.id}
                          size={20}
                          alt={group.item.name}
                          fallbackCode={group.item.shortCode}
                          fallbackTone={group.item.tone}
                        />
                        <span className="truncate text-[12.5px] font-bold text-fg-primary">
                          {group.item.name}
                        </span>
                        <StateTag tone="teal">
                          供 {group.supplyList.length}
                        </StateTag>
                        <StateTag tone="orange">
                          需 {group.demandList.length}
                        </StateTag>
                      </div>
                      <span className="shrink-0 text-[11px] font-semibold text-sky tabular-nums">
                        总存 {group.totalStock.toLocaleString()}
                      </span>
                    </div>

                    {/* Station Entries (deduplicated so bidirectional transit stations render once) */}
                    <div className="space-y-1">
                      {group.uniqueEntries.map((st) => {
                        const def = BUILDINGS_BY_ID[st.buildingId];
                        const fillRatio =
                          st.maxQuota > 0
                            ? Math.min(1, st.stock / st.maxQuota)
                            : 0;
                        const isSupply =
                          st.localMode === 'supply' || st.remoteMode === 'supply';
                        const isDemand =
                          st.localMode === 'demand' || st.remoteMode === 'demand';
                        return (
                          <div
                            key={`${st.nodeId}-${st.itemId}`}
                            className={cn(
                              'space-y-1 rounded-[2px] border border-subtle border-l-2 bg-header px-2 py-1.5 text-[11px]',
                              isSupply && isDemand
                                ? 'border-l-sky'
                                : isSupply
                                  ? 'border-l-teal'
                                  : isDemand
                                    ? 'border-l-amber'
                                    : 'border-l-strong',
                            )}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span className="rounded-[2px] border border-subtle bg-base px-1 text-[9.5px] font-bold text-fg-secondary tabular-nums">
                                  [{st.boardCode}]
                                </span>
                                <span className="truncate font-semibold text-fg-primary">
                                  [{def.code}] {st.nodeLabel}
                                </span>
                              </div>
                              <div className="flex items-center gap-1">
                                {renderModeTag('本:', st.localMode)}
                                {renderModeTag('星:', st.remoteMode)}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-fg-secondary tabular-nums">
                              <span>
                                存量{' '}
                                <strong className="text-fg-primary">
                                  {st.stock.toLocaleString()}
                                </strong>{' '}
                                / {st.maxQuota.toLocaleString()}
                              </span>
                              <div className="flex items-center gap-2">
                                {st.buildingId !== 'orbital_collector' ? (
                                  <span className="text-teal">
                                    机 {st.activeDrones > 0 ? `${st.activeDrones}/` : ''}
                                    {st.droneCount}
                                  </span>
                                ) : (
                                  <span className="text-quantum">气巨星际直供</span>
                                )}
                                {st.buildingId ===
                                'interstellar_logistics_station' ? (
                                  <span className="text-quantum">
                                    船 {st.activeVessels > 0 ? `${st.activeVessels}/` : ''}
                                    {st.vesselCount}
                                  </span>
                                ) : null}
                              </div>
                            </div>

                            <SegmentedBar
                              value={fillRatio}
                              tone={isDemand ? 'orange' : 'teal'}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-5 text-center text-[11.5px] text-fg-muted">
                {logisticsSummary.totalStations === 0
                  ? '全星系尚未部署行星内物流站 (PLS)、星际物流站 (ILS) 或轨道采集器。'
                  : '已部署物流塔暂未配置物料槽或未匹配当前筛选关键词。'}
              </div>
            )}
          </ModuleBox>

          {/* Active Flights */}
          <ModuleBox
            title="ACTIVE FLIGHTS // 实时飞行活跃航线"
            status={
              <StateTag
                tone={global.logisticsFlights.length > 0 ? 'teal' : 'muted'}
              >
                {global.logisticsFlights.length} ROUTES
              </StateTag>
            }
          >
            {global.logisticsFlights.length > 0 ? (
              <div className="max-h-[200px] space-y-1.5 overflow-y-auto pr-0.5">
                {global.logisticsFlights.map((flight, idx) => {
                  const item = ITEMS_BY_ID[flight.itemId];
                  const srcBoard = boardById[flight.sourceBoardId];
                  const tgtBoard = boardById[flight.targetBoardId];
                  const srcNode = nodeLabelById[flight.sourceNodeId];
                  const tgtNode = nodeLabelById[flight.targetNodeId];
                  const isVessel = flight.kind === 'vessel';

                  return (
                    <div
                      key={`${flight.kind}-${flight.sourceNodeId}-${flight.targetNodeId}-${flight.itemId}-${idx}`}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-[3px] border border-subtle border-l-2 bg-panel px-2 py-1.5 text-[11px] tabular-nums',
                        isVessel ? 'border-l-quantum' : 'border-l-teal',
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        {isVessel ? (
                          <Rocket className="h-3.5 w-3.5 shrink-0 text-quantum" />
                        ) : (
                          <Plane className="h-3.5 w-3.5 shrink-0 text-teal" />
                        )}
                        <GameIcon
                          kind="item"
                          id={item.id}
                          size={16}
                          alt={item.name}
                          fallbackCode={item.shortCode}
                          fallbackTone={item.tone}
                        />
                        <div className="min-w-0 truncate">
                          <span className="font-semibold text-fg-primary">
                            {item.name}
                          </span>
                          <span className="ml-1.5 text-[10.5px] text-fg-muted">
                            [{srcBoard?.code ?? '??'}]{' '}
                            {srcNode?.label ?? flight.sourceNodeId}
                          </span>
                          <ArrowRight className="mx-1 inline h-3 w-3 text-fg-muted" />
                          <span className="text-[10.5px] text-fg-muted">
                            [{tgtBoard?.code ?? '??'}]{' '}
                            {tgtNode?.label ?? flight.targetNodeId}
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <StateTag tone={isVessel ? 'purple' : 'teal'}>
                          {isVessel ? '星际船' : '无人机'}
                        </StateTag>
                        <span className="font-bold text-sky">
                          {flight.ratePerMin.toFixed(1)}/m
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-4 text-center text-[11.5px] text-fg-muted">
                当前暂无执行中的物流运输航线（确保供需模式匹配且塔内装填无人机/星际船）。
              </div>
            )}
          </ModuleBox>
        </AppTabsContent>

        {/* ================= TAB 3: GRID & DYSON // 分星电网与戴森壳 ================= */}
        <AppTabsContent value="grid" className="mt-3 space-y-3 focus:outline-none">
          {/* Per-Planet Power Grid Diagnostics */}
          <ModuleBox
            title="PLANETARY GRIDS // 分星独立电网与储能"
            status={
              <span className="text-[10.5px] text-fg-muted">
                {boards.length} PLANETS
              </span>
            }
          >
            <div className="space-y-2">
              {boards.map((board) => {
                const power = global.boardsPower[board.id];
                const g = graphs[board.id];
                const isActive = board.id === activeBoardId;
                const genKw = power?.powerGenKw ?? 0;
                const reqKw = power?.powerReqKw ?? 0;
                const sat = power?.powerSatisfaction ?? 1;
                const satPct = Math.round(sat * 100);
                const accStoredMj = (power?.accumulatorStoredKj ?? 0) / 1000;
                const accCapMj = (power?.accumulatorCapacityKj ?? 0) / 1000;
                const accNetKw = power?.accumulatorNetKw ?? 0;
                const isGasGiant = board.planetKind === 'gas_giant';

                const satTone =
                  reqKw <= 0.1
                    ? 'teal'
                    : sat >= 0.99
                      ? 'teal'
                      : sat >= 0.6
                        ? 'orange'
                        : 'red';

                return (
                  <div
                    key={board.id}
                    className={cn(
                      'space-y-1.5 rounded-[3px] border border-l-2 bg-panel p-2.5',
                      satTone === 'red'
                        ? 'border-danger/60 border-l-danger'
                        : satTone === 'orange'
                          ? 'border-amber/60 border-l-amber'
                          : isActive
                            ? 'border-teal/50 border-l-teal'
                            : 'border-subtle border-l-sky',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-[12px] font-bold text-fg-primary">
                          [{board.code}] {board.name}
                        </span>
                        {isGasGiant ? (
                          <StateTag tone="purple">气态巨星</StateTag>
                        ) : typeof board.solarMultiplier === 'number' ? (
                          <StateTag tone="orange">
                            光照 {board.solarMultiplier.toFixed(2)}x
                          </StateTag>
                        ) : null}
                        {board.starSystem === 'volcanic' ? (
                          <StateTag tone="orange">✦ 熔岩系</StateTag>
                        ) : board.starSystem === 'blue_giant' ? (
                          <StateTag tone="blue">✦ 蓝巨星系</StateTag>
                        ) : null}
                        {isActive ? <StateTag tone="teal">当前</StateTag> : null}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="text-[10.5px] text-fg-muted tabular-nums">
                          {g?.nodes.length ?? 0}N / {g?.edges.length ?? 0}E
                        </span>
                        {!isActive ? (
                          <AppButton
                            size="xs"
                            onClick={() => setActiveBoard(board.id)}
                          >
                            切换
                          </AppButton>
                        ) : null}
                      </div>
                    </div>

                    {isGasGiant ? (
                      <div className="text-[11px] text-fg-secondary">
                        赤道轨道采集器免电独立运行，无需星球电网供电。
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                          <KvRow
                            label="发电 / 负载"
                            value={`${formatMw(genKw)} / ${formatMw(reqKw)}`}
                            tone={satTone}
                          />
                          <KvRow
                            label="供电满足率"
                            value={`${satPct}%`}
                            tone={satTone}
                          />
                        </div>
                        <SegmentedBar value={sat} tone={satTone} />

                        {accCapMj > 0 ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-subtle pt-1.5 text-[11px] tabular-nums">
                            <span className="inline-flex items-center gap-1 text-fg-secondary">
                              <BatteryCharging className="h-3.5 w-3.5 text-teal" />
                              <span>
                                蓄电储能{' '}
                                <strong className="text-fg-primary">
                                  {accStoredMj.toFixed(1)}
                                </strong>{' '}
                                / {accCapMj.toFixed(1)} MJ
                              </span>
                            </span>
                            {accNetKw < -0.1 ? (
                              <span className="font-semibold text-sky">
                                充电 -{formatMw(Math.abs(accNetKw))}
                              </span>
                            ) : accNetKw > 0.1 ? (
                              <span className="font-semibold text-amber">
                                放电 +{formatMw(accNetKw)}
                              </span>
                            ) : (
                              <span className="text-fg-muted">待机平衡</span>
                            )}
                          </div>
                        ) : (
                          <div className="text-[10.5px] text-fg-muted">
                            蓄电器储能：0.0 MJ（未部署蓄电器阵列）
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </ModuleBox>

          {/* Dyson Sphere & Multi-Layer Permanent Shell Diagnostics */}
          <ModuleBox
            title="DYSON SPHERE // 多层戴森球壳与轨道能量"
            status={
              <div className="flex items-center gap-1">
                <StateTag tone={dysonLuminosity > 1.01 ? 'blue' : 'teal'}>
                  ×{dysonLuminosity.toFixed(2)} 光度
                </StateTag>
                <StateTag
                  tone={
                    global.dysonStructurePoints > 0
                      ? 'purple'
                      : global.dysonSolarSails > 0
                        ? 'orange'
                        : 'muted'
                  }
                >
                  {formatMw(global.dysonOrbitPowerKw)}
                </StateTag>
              </div>
            }
          >
            <div className="grid grid-cols-2 gap-2 pb-1 tabular-nums">
              <div className="rounded-[3px] border border-subtle bg-panel p-2">
                <div className="flex items-center gap-1 text-[10.5px] text-fg-muted">
                  <Sun className="h-3 w-3 text-quantum" />
                  <span>永久结构点 ({enabledDysonLayers.length}/4 层启用)</span>
                </div>
                <div className="mt-0.5 text-[15px] font-bold text-quantum">
                  {Math.floor(global.dysonStructurePoints).toLocaleString()}
                </div>
                <div className="text-[10px] text-fg-muted">
                  永久 +{formatMw(dysonStructPowerKw)}
                </div>
              </div>

              <div className="rounded-[3px] border border-subtle bg-panel p-2">
                <div className="flex items-center gap-1 text-[10.5px] text-fg-muted">
                  <Zap className="h-3 w-3 text-teal" />
                  <span>永久壳帆 (不衰减)</span>
                </div>
                <div className="mt-0.5 text-[15px] font-bold text-teal">
                  {Math.floor(global.dysonCellSails).toLocaleString()}
                  <span className="ml-1 text-[10.5px] font-normal text-fg-muted">
                    / {Math.floor(dysonShellCapacity).toLocaleString()}
                  </span>
                </div>
                <div className="text-[10px] text-fg-muted">
                  永久 +{formatMw(dysonCellPowerKw)}
                </div>
              </div>
            </div>

            {dysonShellCapacity > 0 ? (
              <div className="space-y-1 pb-1">
                <div className="flex items-center justify-between text-[10.5px] text-fg-muted tabular-nums">
                  <span>戴森壳面吸附进度</span>
                  <span className="text-teal">
                    {Math.round(dysonCellFillRatio * 100)}%
                  </span>
                </div>
                <SegmentedBar value={dysonCellFillRatio} tone="purple" />
              </div>
            ) : null}

            <KvRow
              label="动态吸帆上限"
              value={`${dysonAbsorbRate.toFixed(1)} /m`}
              tone="orange"
            />
            <KvRow
              label="衰减在轨太阳帆"
              value={`${Math.floor(global.dysonSolarSails).toLocaleString()} 帆 (+${formatMw(dysonSwarmPowerKw)})`}
              tone="orange"
            />
            <KvRow
              label="戴森总轨道发电"
              value={formatMw(global.dysonOrbitPowerKw)}
              tone="teal"
            />
            <KvRow
              label={`射线接收站并网 (${(rayTransmissionEff * 100).toFixed(1)}%效)`}
              value={formatMw(global.rayReceivedKw)}
              tone="purple"
            />

            {dysonLayers.length > 0 ? (
              <div className="mt-1.5 space-y-1 border-t border-subtle pt-1.5">
                <div className="flex items-center gap-1 text-[10px] font-semibold text-fg-muted">
                  <Orbit className="h-3 w-3 text-quantum" />
                  <span>多层壳面明细 (SHELL 01 ~ 04)</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 tabular-nums">
                  {dysonLayers.map((layer) => {
                    const pct =
                      layer.targetStructurePoints > 0
                        ? Math.min(
                            100,
                            Math.round(
                              (layer.structurePoints / layer.targetStructurePoints) * 100,
                            ),
                          )
                        : 0;
                    return (
                      <div
                        key={layer.layerIndex}
                        className={cn(
                          'rounded-[2px] border bg-panel px-2 py-1 text-[10px]',
                          layer.enabled
                            ? 'border-subtle border-l-2 border-l-quantum'
                            : 'border-subtle opacity-55',
                        )}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-fg-primary">
                            L0{layer.layerIndex} · {layer.orbitRadiusAu.toFixed(2)}AU
                          </span>
                          <span className="text-fg-muted">
                            {layer.inclinationDeg}°
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between text-fg-secondary">
                          <span>
                            {Math.floor(layer.structurePoints)}/{layer.targetStructurePoints}
                          </span>
                          <span className={layer.enabled ? 'font-semibold text-teal' : 'text-fg-muted'}>
                            {layer.enabled ? `${pct}% · ${Math.floor(layer.cellPoints)}帆` : 'OFF'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </ModuleBox>

          {/* Engine Telemetry */}
          <ModuleBox
            title="WORKER ENGINE // 仿真计算引擎"
            status={
              <StateTag tone={workerConnected ? 'teal' : 'red'}>
                {workerConnected ? 'ONLINE' : 'OFFLINE'}
              </StateTag>
            }
          >
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <KvRow label="调度频率" value={`${tickRateHz.toFixed(1)} Hz`} />
              <KvRow
                label="单帧耗时"
                value={`${lastTickDurationMs.toFixed(2)} ms`}
              />
              <KvRow label="累计 Tick" value={tickCount.toLocaleString()} />
              <KvRow
                label="仿真时钟"
                value={`${simTimeSec.toFixed(1)} s`}
                tone="blue"
              />
            </div>
          </ModuleBox>
        </AppTabsContent>
      </AppTabs>
    </AppDrawer>
  );
}
