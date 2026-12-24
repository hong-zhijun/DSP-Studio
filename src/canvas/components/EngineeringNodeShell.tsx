import { Anchor } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import { SegmentedBar, StateTag } from '@/components/ui';
import type { BuildingId } from '@/data/buildings';
import { cn } from '@/lib/cn';
import type { SemanticTone } from '@/types';

/**
 * Content-driven size tiers:
 * - xs (176px): 0-port passive generators (wind, solar) — minimal single-metric readout
 * - sm (192px): 4-way splitter & natural ore veins — compact routing / deposit card
 * - md (210px): storage, extractors, thermal, ejector, ray receiver — single icon + 2-line stat, no recipe selector
 * - pod (226px): Icarus landing pod — core base station
 * - lg (248px): smelter, assemblers, matrix lab — interactive recipe dropdown + 48x48 product bay + ingredients row
 * - xl (256px): oil refinery, chemical plant, blueprint module, logistics stations — dual-product bay or multi-port hub
 */
export type NodeSizeTier = 'xs' | 'sm' | 'md' | 'pod' | 'lg' | 'xl';

export interface NodeTierSpec {
  widthPx: number;
  widthClass: string;
  compactDock: boolean;
  headerPadClass: string;
  bodyPadClass: string;
  footerPadClass: string;
}

export const NODE_TIER_SPECS: Record<NodeSizeTier, NodeTierSpec> = {
  xs: {
    widthPx: 180,
    widthClass: 'w-[180px]',
    compactDock: true,
    headerPadClass: 'px-2 py-1.5',
    bodyPadClass: 'px-2.5 py-1.5',
    footerPadClass: 'px-2.5 pb-1.5',
  },
  sm: {
    widthPx: 200,
    widthClass: 'w-[200px]',
    compactDock: true,
    headerPadClass: 'px-2 py-1.5',
    bodyPadClass: 'px-2.5 py-2',
    footerPadClass: 'px-2.5 pb-2',
  },
  md: {
    widthPx: 220,
    widthClass: 'w-[220px]',
    compactDock: true,
    headerPadClass: 'px-2.5 py-1.5',
    bodyPadClass: 'px-2.5 py-2',
    footerPadClass: 'px-2.5 pb-2',
  },
  pod: {
    widthPx: 220,
    widthClass: 'w-[220px]',
    compactDock: false,
    headerPadClass: 'px-2.5 py-1.5',
    bodyPadClass: 'px-2.5 py-2',
    footerPadClass: 'px-2.5 pb-2',
  },
  lg: {
    widthPx: 240,
    widthClass: 'w-[240px]',
    compactDock: false,
    headerPadClass: 'px-2.5 py-1.5',
    bodyPadClass: 'px-2.5 py-2',
    footerPadClass: 'px-2.5 pb-2',
  },
  xl: {
    widthPx: 260,
    widthClass: 'w-[260px]',
    compactDock: false,
    headerPadClass: 'px-2.5 py-1.5',
    bodyPadClass: 'px-2.5 py-2',
    footerPadClass: 'px-2.5 pb-2',
  },
};

export function getBuildingSizeTier(buildingId: BuildingId): NodeSizeTier {
  switch (buildingId) {
    case 'wind_turbine':
    case 'solar_panel':
    case 'accumulator_node':
    case 'underground_tunnel':
    case 'belt_junction':
    case 'spray_coater':
    case 'storage_mini':
      return 'xs';
    case 'splitter':
    case 'traffic_monitor':
    case 'ore_vein':
    case 'magma_fissure':
      return 'sm';
    case 'storage_mk1':
    case 'storage_mk2':
    case 'fluid_tank':
    case 'miner_mk1':
    case 'miner_mk2':
    case 'water_pump':
    case 'oil_extractor':
    case 'orbital_collector':
    case 'geothermal_power_plant':
    case 'thermal_power_plant':
    case 'mini_fusion_plant':
    case 'artificial_star':
    case 'energy_exchanger':
    case 'em_rail_ejector':
    case 'ray_receiver':
    case 'vertical_launching_silo':
    case 'automatic_piler':
      return 'md';
    case 'landing_pod':
      return 'pod';
    case 'arc_smelter':
    case 'plane_smelter':
    case 'assembler_mk1':
    case 'assembler_mk2':
    case 'assembler_mk3':
    case 'fractionator':
      return 'lg';
    case 'oil_refinery':
    case 'chemical_plant':
    case 'chemical_plant_mk2':
    case 'particle_collider':
    case 'matrix_lab':
    case 'matrix_lab_mk2':
    case 'planetary_logistics_station':
    case 'interstellar_logistics_station':
    case 'blueprint_module':
      return 'xl';
  }
}

const META_TEXT_CLASS: Record<SemanticTone, string> = {
  teal: 'text-teal',
  blue: 'text-sky',
  orange: 'text-amber',
  red: 'text-danger',
  purple: 'text-quantum',
  muted: 'text-fg-muted',
};

const LEFT_ACCENT_BORDER_CLASS: Record<SemanticTone, string> = {
  teal: 'border-l-teal',
  blue: 'border-l-sky',
  orange: 'border-l-amber',
  red: 'border-l-danger',
  purple: 'border-l-quantum',
  muted: 'border-l-strong',
};

const TOWER_FILL_CLASS: Record<SemanticTone, string> = {
  teal: 'bg-teal',
  blue: 'bg-sky',
  orange: 'bg-amber',
  red: 'bg-danger',
  purple: 'bg-quantum',
  muted: 'bg-fg-muted',
};

export interface VerticalStackMeterSpec {
  /** Number of vertically stacked floors (rendered when > 1) */
  floors: number;
  /** Optional bottom-to-top per-floor CSS color expressions (e.g. active matrix tokens) */
  cellColors?: readonly string[];
  /** Normalized bottom-up fill ratio [0, 1] when `cellColors` is omitted */
  fillRatio?: number;
  /** Semantic tone for lit cells and floor label */
  tone?: SemanticTone;
  /** Hover tooltip describing vertical stack state */
  title?: string;
}

export interface EngineeringNodeShellProps {
  /** Content-driven width & density tier */
  sizeTier: NodeSizeTier;
  /** Building identity accent tone */
  accentTone?: SemanticTone;
  /** Building GameIcon rendered inside the independent top-left stamp dock */
  icon?: ReactNode;
  /** Short bracket code displayed in header sub-bar, e.g. "SML", "REF" */
  code: string;
  /** Node title */
  title: string;
  /** Optional parallel/stack multiplier shown as ×N when > 1 */
  parallelCount?: number;
  /** Optional internal vertical tower meter for vertically stacked buildings (storage / fluid tank / matrix lab) */
  verticalStack?: VerticalStackMeterSpec;
  /** Optional flow direction arrow indicator (→ / ↓ / ← / ↑) */
  flowArrow?: string;
  /** Highlight flow arrow when node is rotated away from default 0° */
  flowRotated?: boolean;
  /** Optional compact badge displayed next to [CODE] in header row 2 (e.g. active spray tier) */
  headerBadge?: ReactNode;
  /** Secondary telemetry shown on header row 2 right side (e.g. "-720 kW", "∞ 储量") */
  headerMeta?: ReactNode;
  /** Semantic tone for headerMeta */
  headerMetaTone?: SemanticTone;
  /** Status tag text in header row 1 right slot */
  statusLabel: string;
  /** Semantic tone for status tag and segmented bar */
  statusTone?: SemanticTone;
  /** Fault highlight driving outer alert border */
  faultTone?: 'none' | 'red' | 'orange';
  /** Normalized buffer/load ratio [0, 1] rendered in 10-segment footer bar */
  bufferRatio: number;
  /** Hide footer bar on passive nodes with no meaningful buffer (veins, clean generators, pod) */
  showBufferBar?: boolean;
  /** Selected visual state (teal border + soft outer halo) */
  selected?: boolean;
  /** Drag-collision conflict state (red alert ring & border) */
  conflicting?: boolean;
  /** Disabled / halted dimming state */
  disabled?: boolean;
  /** Fixed terrain/base anchor that cannot be dragged on canvas */
  locked?: boolean;
  /** Max port count on any single side (ensures sufficient height for 4-6 handles) */
  maxSidePorts?: number;
  /** Handle elements rendered around the shell */
  handles?: ReactNode;
  /** Node body content */
  children: ReactNode;
  className?: string;
}

export const EngineeringNodeShell = memo(function EngineeringNodeShell({
  sizeTier,
  accentTone = 'teal',
  icon,
  code,
  title,
  parallelCount = 1,
  verticalStack,
  flowArrow,
  flowRotated = false,
  headerBadge,
  headerMeta,
  headerMetaTone = 'muted',
  statusLabel,
  statusTone = 'teal',
  faultTone = 'none',
  bufferRatio,
  showBufferBar = true,
  selected = false,
  conflicting = false,
  disabled = false,
  locked = false,
  maxSidePorts = 1,
  handles,
  children,
  className,
}: EngineeringNodeShellProps) {
  const spec = NODE_TIER_SPECS[sizeTier];
  const minHeightClass =
    maxSidePorts >= 6
      ? 'min-h-[160px]'
      : maxSidePorts >= 3
        ? 'min-h-[140px]'
        : 'min-h-[80px]';
  const stripeTone: SemanticTone =
    conflicting
      ? 'red'
      : faultTone === 'red'
        ? 'red'
        : faultTone === 'orange'
          ? 'orange'
          : accentTone;

  return (
    <div
      className={cn(
        'relative flex flex-col rounded-[4px] border border-l-[3px] bg-panel font-mono text-[12.5px] text-fg-primary shadow-panel transition-colors duration-100 select-none',
        spec.widthClass,
        minHeightClass,
        LEFT_ACCENT_BORDER_CLASS[stripeTone],
        locked && 'cursor-default',
        conflicting
          ? 'border-danger ring-2 ring-danger/55'
          : selected
            ? 'border-teal shadow-node-selected'
            : faultTone === 'red'
              ? 'border-danger'
              : faultTone === 'orange'
                ? 'border-amber'
                : 'border-strong hover:border-teal/70',
        disabled && 'opacity-70',
        className,
      )}
    >
      {handles}

      {/* Section 1: Two-row independent stamp dock header */}
      <div
        className={cn(
          'flex items-center gap-2 rounded-tr-[3px] border-b border-subtle bg-header',
          spec.headerPadClass,
        )}
      >
        {icon ? (
          <div
            className={cn(
              'flex shrink-0 items-center justify-center rounded-[3px] border border-strong bg-cell',
              spec.compactDock ? 'h-8 w-8' : 'h-9 w-9',
            )}
          >
            {icon}
          </div>
        ) : null}

        {verticalStack && verticalStack.floors > 1 ? (
          (() => {
            const cellCount = Math.min(verticalStack.floors, 6);
            const hasExplicitColors = Boolean(
              verticalStack.cellColors && verticalStack.cellColors.length > 0,
            );
            const clampedFill = Math.max(
              0,
              Math.min(1, verticalStack.fillRatio ?? 0),
            );
            const litCount =
              !disabled && !hasExplicitColors && clampedFill > 0.001
                ? Math.max(1, Math.round(clampedFill * cellCount))
                : 0;
            const meterTone: SemanticTone = disabled
              ? 'muted'
              : (verticalStack.tone ?? accentTone);
            const labelColor =
              !disabled && hasExplicitColors
                ? verticalStack.cellColors![0]
                : undefined;

            return (
              <div
                title={verticalStack.title ?? `垂直叠塔 ${verticalStack.floors} 层`}
                aria-label={verticalStack.title ?? `垂直叠塔 ${verticalStack.floors} 层`}
                className="flex shrink-0 flex-col items-center gap-[2px]"
              >
                <div
                  className={cn(
                    'flex w-[7px] flex-col-reverse gap-[1.5px] rounded-[2px] border border-subtle bg-base p-[1px]',
                    spec.compactDock ? 'h-[22px]' : 'h-[25px]',
                  )}
                >
                  {Array.from({ length: cellCount }).map((_, idx) => {
                    const explicitColor =
                      !disabled && hasExplicitColors
                        ? verticalStack.cellColors![
                            idx % verticalStack.cellColors!.length
                          ]
                        : undefined;
                    const isLit = !disabled && !hasExplicitColors && idx < litCount;
                    return (
                      <span
                        key={idx}
                        style={
                          explicitColor
                            ? { backgroundColor: explicitColor }
                            : undefined
                        }
                        className={cn(
                          'w-full flex-1 rounded-[1px]',
                          explicitColor
                            ? undefined
                            : isLit
                              ? TOWER_FILL_CLASS[meterTone]
                              : 'bg-cell',
                        )}
                      />
                    );
                  })}
                </div>
                <span
                  style={labelColor ? { color: labelColor } : undefined}
                  className={cn(
                    'text-[8.5px] font-extrabold leading-none tabular-nums',
                    !labelColor && META_TEXT_CLASS[meterTone],
                  )}
                >
                  {verticalStack.floors}F
                </span>
              </div>
            );
          })()
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {/* Row 1: Title + compact lock + StateTag */}
          <div className="flex min-w-0 items-center justify-between gap-1">
            <div className="flex min-w-0 items-center gap-1">
              <span className="truncate text-[12.5px] font-bold leading-tight text-fg-primary">
                {title}
              </span>
              {locked ? (
                <span
                  title="固定地形坐标 · 不可拖动"
                  className="inline-flex shrink-0 items-center text-fg-muted"
                >
                  <Anchor className="h-2.5 w-2.5" />
                </span>
              ) : null}
            </div>
            <StateTag tone={statusTone} className="shrink-0">
              {statusLabel}
            </StateTag>
          </div>

          {/* Row 2: [CODE×N] + flow arrow + secondary telemetry (power / capacity) */}
          <div className="flex min-w-0 items-center justify-between gap-1 text-[11px] leading-tight tabular-nums">
            <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-fg-secondary">
              <span>
                [{code}
                {parallelCount > 1 ? (
                  <span className="text-teal">×{parallelCount}</span>
                ) : null}
                ]
              </span>
              {flowArrow ? (
                <span
                  title="端口流向（按 R 旋转 90°）"
                  className={cn(
                    'text-[10px] leading-none',
                    flowRotated ? 'font-bold text-teal' : 'text-fg-muted',
                  )}
                >
                  {flowArrow}
                </span>
              ) : null}
              {headerBadge}
            </span>
            {headerMeta ? (
              <span
                className={cn(
                  'truncate font-semibold tabular-nums',
                  META_TEXT_CLASS[headerMetaTone],
                )}
              >
                {headerMeta}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {/* Section 2: 1B Chamber Body (auto-sized to actual content, zero dead space) */}
      <div className={cn('flex flex-1 items-center', spec.bodyPadClass)}>
        {children}
      </div>

      {/* Section 3: Compact 10-Segment Buffer / Load Bar */}
      {showBufferBar ? (
        <div className={spec.footerPadClass}>
          <SegmentedBar
            value={bufferRatio}
            segments={10}
            tone={disabled ? 'muted' : statusTone}
            ariaLabel={`${title} 缓冲水位`}
          />
        </div>
      ) : null}
    </div>
  );
});
