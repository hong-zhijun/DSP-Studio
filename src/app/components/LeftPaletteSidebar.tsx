import { Lock, Trash2 } from 'lucide-react';
import { useMemo, useState, type DragEvent } from 'react';
import {
  AppTooltip,
  GameIcon,
  SearchFilterInput,
  StateTag,
} from '@/components/ui';
import {
  BUILDINGS_LIST,
  PALETTE_GROUP_LABELS,
  type BuildingDef,
} from '@/data/buildings';
import { BUILDING_MATERIAL_IDS, ITEMS_BY_ID } from '@/data/items';
import {
  getRequiredTechForBuilding,
  getUnlockedBuildings,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import { tryPlaceBlueprint, tryPlaceBuilding } from '@/services/factoryActions';
import { useAuthStore, useGraphStore, useRuntimeStore } from '@/stores';
import type { BlueprintModuleSpec } from '@/types';

export const DRAG_BUILDING_MIME = 'application/x-dsp-studio-building';
export const DRAG_BLUEPRINT_MIME = 'application/x-dsp-studio-blueprint';

export interface LeftPaletteSidebarProps {
  onOpenTechTree: () => void;
}

function formatPowerHint(powerKw: number): string {
  if (powerKw === 0) return '0 kW';
  const sign = powerKw > 0 ? '+' : '';
  if (Math.abs(powerKw) >= 1000) {
    return `${sign}${(powerKw / 1000).toFixed(2)} MW`;
  }
  return `${sign}${powerKw} kW`;
}

function formatCostSummary(cost: BuildingDef['buildCost']): string {
  const entries = Object.entries(cost).filter(([, amt]) => (amt ?? 0) > 0);
  if (entries.length === 0) return '免建材';
  return entries
    .map(([id, amt]) => `${ITEMS_BY_ID[id as keyof typeof ITEMS_BY_ID].name}×${amt}`)
    .join(' ');
}

interface PaletteUnitItemProps {
  building: BuildingDef;
  unlocked: boolean;
  requiredTechName?: string;
  readOnly: boolean;
  onQuickAdd: (b: BuildingDef) => void;
  onLockedClick: () => void;
}

function PaletteUnitItem({
  building,
  unlocked,
  requiredTechName,
  readOnly,
  onQuickAdd,
  onLockedClick,
}: PaletteUnitItemProps) {
  const handleDragStart = (event: DragEvent<HTMLButtonElement>) => {
    if (!unlocked || readOnly) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(DRAG_BUILDING_MIME, building.id);
    event.dataTransfer.effectAllowed = 'move';
  };

  const tooltipContent = (
    <div className="max-w-[230px] space-y-1">
      <div className="font-bold text-fg-primary">
        [{building.code}] {building.name}
      </div>
      <div className="text-fg-secondary">{building.description}</div>
      <div className="flex items-center justify-between border-t border-subtle pt-1 text-[10px]">
        <span className="text-fg-muted">电力</span>
        <span className={building.powerKw > 0 ? 'text-teal' : 'text-amber'}>
          {formatPowerHint(building.powerKw)}
        </span>
      </div>
      <div className="text-[10px] text-fg-muted">
        造价: {formatCostSummary(building.buildCost)}
      </div>
      {!unlocked && requiredTechName ? (
        <div className="text-[10px] font-semibold text-amber">
          需要解锁科技：{requiredTechName}
        </div>
      ) : null}
    </div>
  );

  return (
    <AppTooltip content={tooltipContent} side="right">
      <button
        type="button"
        draggable={unlocked && !readOnly}
        onDragStart={handleDragStart}
        onClick={() => {
          if (!unlocked) {
            onLockedClick();
            return;
          }
          onQuickAdd(building);
        }}
        className={cn(
          'flex w-full items-center justify-between gap-1.5 rounded-[3px] border border-l-2 bg-header px-2 py-1.5 text-left text-[11.5px] transition-all duration-100',
          unlocked && !readOnly
            ? 'border-subtle border-l-strong text-fg-primary hover:translate-x-[2px] hover:border-teal hover:border-l-teal hover:bg-cell cursor-grab active:cursor-grabbing'
            : 'border-subtle border-l-subtle text-fg-muted opacity-55 cursor-pointer hover:opacity-80',
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <GameIcon
            kind="building"
            id={building.id}
            size={20}
            alt={building.name}
            fallbackCode={building.code}
            fallbackTone={unlocked ? building.accent : 'muted'}
          />
          <span className="truncate">{building.name}</span>
        </span>
        {unlocked ? (
          <span className="shrink-0 rounded-[2px] border border-subtle bg-base px-1 py-[1px] text-[9.5px] font-semibold text-fg-secondary">
            {building.code}
          </span>
        ) : (
          <Lock className="h-3 w-3 shrink-0 text-fg-muted" />
        )}
      </button>
    </AppTooltip>
  );
}

export function LeftPaletteSidebar({ onOpenTechTree }: LeftPaletteSidebarProps) {
  const [query, setQuery] = useState('');
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const materials = useRuntimeStore((s) => s.global.materials);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const savedBlueprints = useGraphStore((s) => s.savedBlueprints);
  const deleteSavedBlueprint = useGraphStore((s) => s.deleteSavedBlueprint);

  const unlockedSet = useMemo(
    () => getUnlockedBuildings(unlockedTechIds),
    [unlockedTechIds],
  );

  const placeableBuildings = useMemo(
    () => BUILDINGS_LIST.filter((b) => b.placeable),
    [],
  );

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? placeableBuildings.filter(
          (b) =>
            b.name.toLowerCase().includes(q) ||
            b.code.toLowerCase().includes(q) ||
            b.description.toLowerCase().includes(q),
        )
      : placeableBuildings;

    return (['01', '02', '03', '04'] as const).map((groupKey) => ({
      key: groupKey,
      title: PALETTE_GROUP_LABELS[groupKey],
      items: filtered.filter((b) => b.group === groupKey),
    }));
  }, [placeableBuildings, query]);

  const filteredBlueprints = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return savedBlueprints;
    return savedBlueprints.filter(
      (bp) =>
        bp.name.toLowerCase().includes(q) || bp.code.toLowerCase().includes(q),
    );
  }, [query, savedBlueprints]);

  const handleDragBlueprint = (
    event: DragEvent<HTMLButtonElement>,
    bp: BlueprintModuleSpec,
  ) => {
    if (isVisitor) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(DRAG_BLUEPRINT_MIME, bp.templateId);
    event.dataTransfer.effectAllowed = 'move';
  };

  return (
    <aside className="flex h-full w-[224px] shrink-0 flex-col border-r border-subtle bg-panel">
      <div className="border-b border-subtle p-2.5 space-y-1.5">
        <SearchFilterInput
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onClear={() => setQuery('')}
          placeholder="搜索建筑或子模块..."
        />
        {isVisitor ? (
          <div className="flex items-center justify-between rounded-[2px] border border-amber/40 bg-amber-soft px-2 py-1 text-[10px] font-semibold text-amber">
            <span>只读观摩模式</span>
            <StateTag tone="orange">LOCKED</StateTag>
          </div>
        ) : null}
      </div>

      <div className="flex-1 space-y-3.5 overflow-y-auto p-2.5">
        {grouped.map((section) => {
          if (section.items.length === 0) return null;
          return (
            <div key={section.key}>
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold tracking-wider text-fg-muted">
                <span>{section.title}</span>
                <span className="tabular-nums">
                  {String(section.items.length).padStart(2, '0')}
                </span>
              </div>
              <div className="space-y-1">
                {section.items.map((b) => {
                  const unlocked = unlockedSet.has(b.id);
                  const reqTech = !unlocked
                    ? getRequiredTechForBuilding(b.id)
                    : undefined;
                  return (
                    <PaletteUnitItem
                      key={b.id}
                      building={b}
                      unlocked={unlocked}
                      requiredTechName={reqTech?.name}
                      readOnly={isVisitor}
                      onQuickAdd={(def) => {
                        tryPlaceBuilding(def.id);
                      }}
                      onLockedClick={onOpenTechTree}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}

        {/* 05 // 封装子模块 */}
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold tracking-wider text-fg-muted">
            <span>{PALETTE_GROUP_LABELS['05']}</span>
            <span className="tabular-nums">
              {String(filteredBlueprints.length).padStart(2, '0')}
            </span>
          </div>
          {filteredBlueprints.length > 0 ? (
            <div className="space-y-1">
              {filteredBlueprints.map((bp) => (
                <div key={bp.templateId} className="group flex items-center gap-1">
                  <button
                    type="button"
                    draggable={!isVisitor}
                    onDragStart={(e) => handleDragBlueprint(e, bp)}
                    onClick={() => tryPlaceBlueprint(bp)}
                    title="点击或拖拽复用封装子模块"
                    className={cn(
                      'flex min-w-0 flex-1 items-center justify-between gap-1.5 rounded-[3px] border border-subtle border-l-2 border-l-quantum bg-header px-2 py-1.5 text-left text-[11px] text-fg-primary transition-all duration-100',
                      !isVisitor
                        ? 'hover:border-quantum hover:bg-cell cursor-grab'
                        : 'opacity-55 cursor-not-allowed',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <GameIcon
                        kind="building"
                        id="blueprint_module"
                        size={18}
                        fallbackCode={bp.code}
                        fallbackTone="purple"
                      />
                      <span className="truncate">{bp.name}</span>
                    </span>
                    <span className="shrink-0 rounded-[2px] border border-quantum/40 bg-quantum-soft px-1 text-[9.5px] font-semibold text-quantum">
                      {bp.code}
                    </span>
                  </button>
                  {!isVisitor ? (
                    <button
                      type="button"
                      aria-label={`删除蓝图模板 ${bp.name}`}
                      onClick={() => deleteSavedBlueprint(bp.templateId)}
                      className="rounded-[2px] p-1 text-fg-muted opacity-50 hover:bg-danger-soft hover:text-danger hover:opacity-100 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-[3px] border border-subtle bg-header px-2 py-2 text-[10.5px] leading-relaxed text-fg-muted">
              按 Shift 框选 ≥2 个节点并点击左下角 [封装子模块] 即可归档复用。
            </div>
          )}
        </div>
      </div>

      {/* Engineering Materials Inventory Strip */}
      <div className="border-t border-subtle bg-header p-2 space-y-1.5">
        <div className="flex items-center justify-between text-[10px] font-semibold tracking-wider text-fg-muted">
          <span>MAT // 工程建材库存</span>
          <span className="text-teal">SYNC</span>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {BUILDING_MATERIAL_IDS.map((matId) => {
            const item = ITEMS_BY_ID[matId];
            const count = materials[matId] ?? 0;
            return (
              <AppTooltip
                key={matId}
                side="top"
                content={`${item.name}：当前库存 ${count}（连入着陆舱或储物仓自动补充）`}
              >
                <div
                  className={cn(
                    'flex items-center justify-between gap-1 rounded-[2px] border bg-base px-1.5 py-1 text-[10.5px] tabular-nums',
                    count <= 5 ? 'border-amber/60 text-amber' : 'border-subtle text-fg-primary',
                  )}
                >
                  <GameIcon
                    kind="item"
                    id={matId}
                    size={14}
                    fallbackCode={item.shortCode}
                    fallbackTone={item.tone}
                  />
                  <span className="font-semibold">{count}</span>
                </div>
              </AppTooltip>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
