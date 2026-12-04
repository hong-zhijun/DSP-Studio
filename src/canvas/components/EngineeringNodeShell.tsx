import { Anchor } from 'lucide-react';
import type { ReactNode } from 'react';
import { SegmentedBar, StateTag } from '@/components/ui';
import type { BuildingId } from '@/data/buildings';
import { cn } from '@/lib/cn';
import type { SemanticTone } from '@/types';

export type NodeContourVariant =
  | 'vein'
  | 'splitter'
  | 'power_compact'
  | 'power_heavy'
  | 'tower'
  | 'processor_extract'
  | 'processor_craft'
  | 'wide_complex'
  | 'command_pod';

export interface NodeContourSpec {
  sizeClass: string;
  shapeClass: string;
  compactDock: boolean;
  headerPadClass: string;
  bodyPadClass: string;
  footerPadClass: string;
  topCrownBar: boolean;
  bottomTrimBar: boolean;
  leftStripe: boolean;
  towerTicks: boolean;
}

export const NODE_CONTOUR_SPECS: Record<NodeContourVariant, NodeContourSpec> = {
  vein: {
    sizeClass: 'w-[196px] h-[122px]',
    shapeClass: 'dsp-shape-vein',
    compactDock: true,
    headerPadClass: 'px-3 py-1',
    bodyPadClass: 'px-2.5 py-1',
    footerPadClass: 'px-3 pb-1.5 pt-0.5',
    topCrownBar: false,
    bottomTrimBar: false,
    leftStripe: false,
    towerTicks: false,
  },
  splitter: {
    sizeClass: 'w-[180px] h-[120px]',
    shapeClass: 'dsp-shape-splitter',
    compactDock: true,
    headerPadClass: 'px-2.5 py-1',
    bodyPadClass: 'px-2 py-1',
    footerPadClass: 'px-2.5 pb-1.5 pt-0.5',
    topCrownBar: false,
    bottomTrimBar: false,
    leftStripe: false,
    towerTicks: false,
  },
  power_compact: {
    sizeClass: 'w-[184px] h-[120px]',
    shapeClass: 'dsp-shape-power-compact',
    compactDock: true,
    headerPadClass: 'px-2.5 py-1',
    bodyPadClass: 'px-2.5 py-1',
    footerPadClass: 'px-2 pb-1.5 pt-0.5',
    topCrownBar: true,
    bottomTrimBar: false,
    leftStripe: false,
    towerTicks: false,
  },
  power_heavy: {
    sizeClass: 'w-[220px] h-[128px]',
    shapeClass: 'dsp-shape-power-heavy',
    compactDock: true,
    headerPadClass: 'px-3 py-1',
    bodyPadClass: 'px-2.5 py-1',
    footerPadClass: 'px-2.5 pb-1.5 pt-0.5',
    topCrownBar: true,
    bottomTrimBar: false,
    leftStripe: false,
    towerTicks: false,
  },
  tower: {
    sizeClass: 'w-[212px] h-[150px]',
    shapeClass: 'dsp-shape-tower',
    compactDock: false,
    headerPadClass: 'pl-2.5 pr-3 py-1.5',
    bodyPadClass: 'pl-2.5 pr-3.5 py-1.5',
    footerPadClass: 'pl-2.5 pr-3 pb-2 pt-0.5',
    topCrownBar: false,
    bottomTrimBar: false,
    leftStripe: false,
    towerTicks: true,
  },
  processor_extract: {
    sizeClass: 'w-[220px] h-[128px]',
    shapeClass: 'dsp-shape-processor',
    compactDock: false,
    headerPadClass: 'pl-2.5 pr-3 py-1',
    bodyPadClass: 'pl-3 pr-2.5 py-1',
    footerPadClass: 'pl-3 pr-2.5 pb-1.5 pt-0.5',
    topCrownBar: false,
    bottomTrimBar: false,
    leftStripe: true,
    towerTicks: false,
  },
  processor_craft: {
    sizeClass: 'w-[238px] h-[130px]',
    shapeClass: 'dsp-shape-processor',
    compactDock: false,
    headerPadClass: 'pl-2.5 pr-3 py-1',
    bodyPadClass: 'pl-3 pr-2.5 py-1',
    footerPadClass: 'pl-3 pr-2.5 pb-1.5 pt-0.5',
    topCrownBar: false,
    bottomTrimBar: false,
    leftStripe: true,
    towerTicks: false,
  },
  wide_complex: {
    sizeClass: 'w-[266px] h-[136px]',
    shapeClass: 'dsp-shape-wide-complex',
    compactDock: false,
    headerPadClass: 'pl-2.5 pr-3.5 py-1',
    bodyPadClass: 'pl-3 pr-2.5 py-1',
    footerPadClass: 'pl-3 pr-2.5 pb-1.5 pt-0.5',
    topCrownBar: false,
    bottomTrimBar: false,
    leftStripe: true,
    towerTicks: false,
  },
  command_pod: {
    sizeClass: 'w-[256px] h-[138px]',
    shapeClass: 'dsp-shape-command-pod',
    compactDock: false,
    headerPadClass: 'pl-3.5 pr-4 py-1',
    bodyPadClass: 'pl-3 pr-3.5 py-1',
    footerPadClass: 'pl-3.5 pr-4 pb-1.5 pt-0.5',
    topCrownBar: true,
    bottomTrimBar: true,
    leftStripe: false,
    towerTicks: false,
  },
};

export function getBuildingContour(buildingId: BuildingId): NodeContourVariant {
  switch (buildingId) {
    case 'ore_vein':
      return 'vein';
    case 'splitter':
      return 'splitter';
    case 'wind_turbine':
    case 'solar_panel':
      return 'power_compact';
    case 'thermal_power_plant':
    case 'ray_receiver':
      return 'power_heavy';
    case 'matrix_lab':
    case 'storage_mk1':
    case 'em_rail_ejector':
      return 'tower';
    case 'miner_mk1':
    case 'water_pump':
    case 'oil_extractor':
      return 'processor_extract';
    case 'arc_smelter':
    case 'assembler_mk1':
    case 'assembler_mk2':
      return 'processor_craft';
    case 'oil_refinery':
    case 'chemical_plant':
    case 'blueprint_module':
      return 'wide_complex';
    case 'landing_pod':
      return 'command_pod';
  }
}

const ACCENT_BG_CLASS: Record<SemanticTone, string> = {
  teal: 'bg-teal',
  blue: 'bg-sky',
  orange: 'bg-amber',
  red: 'bg-danger',
  purple: 'bg-quantum',
  muted: 'bg-fg-muted',
};

const META_TEXT_CLASS: Record<SemanticTone, string> = {
  teal: 'text-teal',
  blue: 'text-sky',
  orange: 'text-amber',
  red: 'text-danger',
  purple: 'text-quantum',
  muted: 'text-fg-muted',
};

export interface EngineeringNodeShellProps {
  /** Geometric CAD contour & fixed pixel dimensions */
  contour: NodeContourVariant;
  /** Building identity accent tone for crown bar / left engineering stripe */
  accentTone?: SemanticTone;
  /** Building GameIcon rendered inside the independent top-left stamp dock */
  icon?: ReactNode;
  /** Short bracket code displayed in header sub-bar, e.g. "SML", "REF" */
  code: string;
  /** Node title */
  title: string;
  /** Optional parallel/stack multiplier shown as ×N when > 1 */
  parallelCount?: number;
  /** Secondary telemetry shown on header row 2 right side (e.g. "-720 kW", "∞ 储量") */
  headerMeta?: ReactNode;
  /** Semantic tone for headerMeta */
  headerMetaTone?: SemanticTone;
  /** Status tag text in header row 1 right slot */
  statusLabel: string;
  /** Semantic tone for status tag and segmented bar */
  statusTone?: SemanticTone;
  /** Fault highlight driving outer chamfered alert border & macro surface tint */
  faultTone?: 'none' | 'red' | 'orange';
  /** Normalized buffer/load ratio [0, 1] rendered in 10-segment footer bar */
  bufferRatio: number;
  /** Selected visual state (teal border + soft outer halo) */
  selected?: boolean;
  /** Disabled / halted dimming state */
  disabled?: boolean;
  /** Fixed terrain/base anchor that cannot be dragged on canvas */
  locked?: boolean;
  /** Handle elements rendered on the outermost unclipped positioning shell */
  handles?: ReactNode;
  /** Tactical macro card rendered via pure CSS when canvas zoom < 50% */
  macroContent: ReactNode;
  /** Near-view 1B detail body */
  children: ReactNode;
  className?: string;
}

export function EngineeringNodeShell({
  contour,
  accentTone = 'teal',
  icon,
  code,
  title,
  parallelCount = 1,
  headerMeta,
  headerMetaTone = 'muted',
  statusLabel,
  statusTone = 'teal',
  faultTone = 'none',
  bufferRatio,
  selected = false,
  disabled = false,
  locked = false,
  handles,
  macroContent,
  children,
  className,
}: EngineeringNodeShellProps) {
  const spec = NODE_CONTOUR_SPECS[contour];
  const barTone: SemanticTone =
    faultTone === 'red'
      ? 'red'
      : faultTone === 'orange'
        ? 'orange'
        : accentTone;
  const activeTowerTicks = Math.min(5, Math.max(1, parallelCount));

  return (
    <div
      className={cn(
        'dsp-node-root relative font-mono text-[11.5px] text-fg-primary select-none',
        spec.sizeClass,
        locked && 'cursor-default',
        disabled && 'opacity-70',
        className,
      )}
    >
      {/* Handles sit on the unclipped outer container so 8x8 square terminals never get cropped */}
      {handles}

      {/* Contour-following drop-shadow + double-layer clip-path chamfered border */}
      <div
        data-selected={selected ? 'true' : 'false'}
        data-fault={faultTone}
        className="dsp-node-halo relative z-10 h-full w-full"
      >
        <div
          data-selected={selected ? 'true' : 'false'}
          data-fault={faultTone}
          className={cn('dsp-node-frame', spec.shapeClass)}
        >
          <div className="dsp-node-surface">
            {/* Signature CAD decorative trims per contour */}
            {spec.topCrownBar ? (
              <div
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute inset-x-0 top-0 z-20 h-[3px]',
                  ACCENT_BG_CLASS[barTone],
                )}
              />
            ) : null}

            {spec.bottomTrimBar ? (
              <div
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[2px] opacity-80',
                  ACCENT_BG_CLASS[barTone],
                )}
              />
            ) : null}

            {spec.leftStripe ? (
              <div
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute inset-y-0 left-0 z-20 w-[2.5px]',
                  ACCENT_BG_CLASS[barTone],
                )}
              />
            ) : null}

            {spec.towerTicks ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-[52px] right-1 bottom-[18px] z-20 flex flex-col justify-between py-0.5"
              >
                {[5, 4, 3, 2, 1].map((level) => (
                  <span
                    key={level}
                    className={cn(
                      'block h-[3px] w-[5px] rounded-[1px]',
                      level <= activeTowerTicks
                        ? ACCENT_BG_CLASS[barTone]
                        : 'bg-subtle',
                    )}
                  />
                ))}
              </div>
            ) : null}

            {/* ====== NEAR-VIEW 1B DETAIL MODE (zoom >= 50%) ====== */}
            <div
              className={cn(
                'dsp-node-detail h-full w-full flex-col',
                spec.topCrownBar && 'pt-[3px]',
                spec.bottomTrimBar && 'pb-[2px]',
              )}
            >
              {/* Section 1: Two-row independent stamp dock header */}
              <div
                className={cn(
                  'flex shrink-0 items-center gap-2 border-b border-subtle bg-header',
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

                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  {/* Row 1: Title + compact lock + StateTag */}
                  <div className="flex min-w-0 items-center justify-between gap-1">
                    <div className="flex min-w-0 items-center gap-1">
                      <span className="truncate text-[11.5px] font-bold leading-tight text-fg-primary">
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

                  {/* Row 2: [CODE×N] + secondary telemetry (power / capacity) */}
                  <div className="flex min-w-0 items-center justify-between gap-1 text-[10px] leading-tight tabular-nums">
                    <span className="shrink-0 font-semibold text-fg-secondary">
                      [{code}
                      {parallelCount > 1 ? (
                        <span className="text-teal">×{parallelCount}</span>
                      ) : null}
                      ]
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

              {/* Section 2: 1B Chamber Body */}
              <div
                className={cn(
                  'flex min-h-0 flex-1 items-center',
                  spec.bodyPadClass,
                )}
              >
                {children}
              </div>

              {/* Section 3: Compact 10-Segment Buffer / Load Bar */}
              <div className={cn('shrink-0', spec.footerPadClass)}>
                <SegmentedBar
                  value={bufferRatio}
                  segments={10}
                  tone={disabled ? 'muted' : statusTone}
                  ariaLabel={`${title} 缓冲水位`}
                />
              </div>
            </div>

            {/* ====== MACRO TACTICAL CARD MODE (zoom < 50%, pure CSS) ====== */}
            <div
              className={cn(
                'dsp-node-macro h-full w-full items-center justify-between gap-2 px-3 py-2',
                spec.topCrownBar && 'pt-[5px]',
                spec.leftStripe && 'pl-3.5',
                spec.towerTicks && 'pr-3.5',
              )}
            >
              {macroContent}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
