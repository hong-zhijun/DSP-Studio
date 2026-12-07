import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';
import type { SemanticTone } from '@/types';
import { AppButton } from './AppButton';
import { SegmentedBar } from './SegmentedBar';
import { StateTag } from './StateTag';

export type SpotlightPlacement = 'top' | 'bottom' | 'left' | 'right' | 'center';

export interface SpotlightTourStep {
  id: string;
  /** CSS selector(s) separated by comma; first visible matching element is used. */
  targetSelector?: string;
  /** Short badge label shown in header (e.g. "01", "PALETTE"). */
  badge?: string;
  /** Semantic accent tone for the step header & progress bar. */
  tone?: SemanticTone;
  /** Concise title shown in the tip box header. */
  title: string;
  /** Plain-language tip body content. */
  content: ReactNode;
  /** Preferred tip card position relative to the highlighted target. */
  placement?: SpotlightPlacement;
  /** Extra padding (px) around the highlighted element cutout. Default 6. */
  padding?: number;
  /** Optional callback triggered when entering this step (e.g. expand a sidebar). */
  onEnter?: () => void;
}

export interface AppSpotlightTourProps {
  open: boolean;
  steps: readonly SpotlightTourStep[];
  stepIndex: number;
  onStepChange: (nextIndex: number) => void;
  onClose: () => void;
  onFinish: () => void;
  /** Optional button on the first step to return to an intro modal. */
  onBackToIntro?: () => void;
  skipLabel?: string;
  prevLabel?: string;
  nextLabel?: string;
  finishLabel?: string;
}

interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

type ResolvedSide = 'top' | 'bottom' | 'left' | 'right' | 'center';

interface CardLayout {
  left: number;
  top: number;
  side: ResolvedSide;
  arrowOffset: number;
}

const VIEWPORT_MARGIN = 12;
const CARD_GAP = 14;
const CARD_DEFAULT_WIDTH = 340;
const CARD_DEFAULT_HEIGHT = 210;

function findVisibleTarget(selector?: string): HTMLElement | null {
  if (!selector || typeof document === 'undefined') return null;
  const parts = selector
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const part of parts) {
    try {
      const candidates = document.querySelectorAll<HTMLElement>(part);
      for (const el of candidates) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          return el;
        }
      }
    } catch {
      // Ignore malformed selectors gracefully
    }
  }
  return null;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

function computeTargetBox(el: HTMLElement, padding: number): RectBox {
  const raw = el.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = clamp(raw.left - padding, 2, vw - 4);
  const top = clamp(raw.top - padding, 2, vh - 4);
  const right = clamp(raw.right + padding, left + 4, vw - 2);
  const bottom = clamp(raw.bottom + padding, top + 4, vh - 2);
  return {
    left,
    top,
    width: Math.max(8, right - left),
    height: Math.max(8, bottom - top),
  };
}

function computeCardLayout(
  target: RectBox | null,
  preferred: SpotlightPlacement,
  cardWidth: number,
  cardHeight: number,
): CardLayout {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(cardWidth, vw - VIEWPORT_MARGIN * 2);
  const h = Math.min(cardHeight, vh - VIEWPORT_MARGIN * 2);

  if (!target || preferred === 'center') {
    if (target) {
      // Place neatly inside the highlighted target (e.g. central canvas)
      const left = clamp(
        target.left + (target.width - w) / 2,
        VIEWPORT_MARGIN,
        vw - w - VIEWPORT_MARGIN,
      );
      const top = clamp(
        target.top + Math.min(target.height * 0.24, (target.height - h) / 2),
        VIEWPORT_MARGIN,
        vh - h - VIEWPORT_MARGIN,
      );
      return { left, top, side: 'center', arrowOffset: 0 };
    }
    return {
      left: clamp((vw - w) / 2, VIEWPORT_MARGIN, vw - w - VIEWPORT_MARGIN),
      top: clamp((vh - h) / 2, VIEWPORT_MARGIN, vh - h - VIEWPORT_MARGIN),
      side: 'center',
      arrowOffset: 0,
    };
  }

  // If the target already occupies most of the viewport, float cleanly inside it
  if (target.width > vw * 0.65 && target.height > vh * 0.65) {
    const left = clamp(
      target.left + (target.width - w) / 2,
      VIEWPORT_MARGIN,
      vw - w - VIEWPORT_MARGIN,
    );
    const top = clamp(
      target.top + Math.max(24, (target.height - h) / 2),
      VIEWPORT_MARGIN,
      vh - h - VIEWPORT_MARGIN,
    );
    return { left, top, side: 'center', arrowOffset: 0 };
  }

  const spaceRight = vw - (target.left + target.width) - VIEWPORT_MARGIN;
  const spaceLeft = target.left - VIEWPORT_MARGIN;
  const spaceBottom = vh - (target.top + target.height) - VIEWPORT_MARGIN;
  const spaceTop = target.top - VIEWPORT_MARGIN;

  const fits: Record<'top' | 'bottom' | 'left' | 'right', boolean> = {
    right: spaceRight >= w + CARD_GAP,
    left: spaceLeft >= w + CARD_GAP,
    bottom: spaceBottom >= h + CARD_GAP,
    top: spaceTop >= h + CARD_GAP,
  };

  const fallbackOrder: Record<
    'top' | 'bottom' | 'left' | 'right',
    Array<'top' | 'bottom' | 'left' | 'right'>
  > = {
    right: ['right', 'left', 'bottom', 'top'],
    left: ['left', 'right', 'bottom', 'top'],
    bottom: ['bottom', 'top', 'right', 'left'],
    top: ['top', 'bottom', 'right', 'left'],
  };

  const order = fallbackOrder[preferred];
  const chosen: ResolvedSide =
    order.find((s) => fits[s]) ??
    (() => {
      // Pick side with largest available room
      const scores: Array<['top' | 'bottom' | 'left' | 'right', number]> = [
        ['right', spaceRight],
        ['left', spaceLeft],
        ['bottom', spaceBottom],
        ['top', spaceTop],
      ];
      scores.sort((a, b) => b[1] - a[1]);
      return scores[0][1] > 120 ? scores[0][0] : 'center';
    })();

  if (chosen === 'center') {
    return {
      left: clamp((vw - w) / 2, VIEWPORT_MARGIN, vw - w - VIEWPORT_MARGIN),
      top: clamp((vh - h) / 2, VIEWPORT_MARGIN, vh - h - VIEWPORT_MARGIN),
      side: 'center',
      arrowOffset: 0,
    };
  }

  const targetCenterX = target.left + target.width / 2;
  const targetCenterY = target.top + target.height / 2;

  if (chosen === 'right') {
    const left = clamp(
      target.left + target.width + CARD_GAP,
      VIEWPORT_MARGIN,
      vw - w - VIEWPORT_MARGIN,
    );
    const isTallTarget = target.height > vh * 0.5;
    const idealTop = isTallTarget ? target.top + 56 : targetCenterY - h / 2;
    const top = clamp(idealTop, VIEWPORT_MARGIN, vh - h - VIEWPORT_MARGIN);
    const arrowAnchorY = isTallTarget ? top + h * 0.36 : targetCenterY;
    const arrowOffset = clamp(arrowAnchorY - top, 24, h - 24);
    return { left, top, side: 'right', arrowOffset };
  }

  if (chosen === 'left') {
    const left = clamp(
      target.left - w - CARD_GAP,
      VIEWPORT_MARGIN,
      vw - w - VIEWPORT_MARGIN,
    );
    const isTallTarget = target.height > vh * 0.5;
    const idealTop = isTallTarget ? target.top + 56 : targetCenterY - h / 2;
    const top = clamp(idealTop, VIEWPORT_MARGIN, vh - h - VIEWPORT_MARGIN);
    const arrowAnchorY = isTallTarget ? top + h * 0.36 : targetCenterY;
    const arrowOffset = clamp(arrowAnchorY - top, 24, h - 24);
    return { left, top, side: 'left', arrowOffset };
  }

  if (chosen === 'bottom') {
    const top = clamp(
      target.top + target.height + CARD_GAP,
      VIEWPORT_MARGIN,
      vh - h - VIEWPORT_MARGIN,
    );
    const left = clamp(
      targetCenterX - w / 2,
      VIEWPORT_MARGIN,
      vw - w - VIEWPORT_MARGIN,
    );
    const arrowOffset = clamp(targetCenterX - left, 22, w - 22);
    return { left, top, side: 'bottom', arrowOffset };
  }

  // chosen === 'top'
  const top = clamp(
    target.top - h - CARD_GAP,
    VIEWPORT_MARGIN,
    vh - h - VIEWPORT_MARGIN,
  );
  const left = clamp(
    targetCenterX - w / 2,
    VIEWPORT_MARGIN,
    vw - w - VIEWPORT_MARGIN,
  );
  const arrowOffset = clamp(targetCenterX - left, 22, w - 22);
  return { left, top, side: 'top', arrowOffset };
}

const ACCENT_BORDER_LEFT: Record<SemanticTone, string> = {
  teal: 'border-l-teal',
  blue: 'border-l-sky',
  orange: 'border-l-amber',
  red: 'border-l-danger',
  purple: 'border-l-quantum',
  muted: 'border-l-strong',
};

export function AppSpotlightTour({
  open,
  steps,
  stepIndex,
  onStepChange,
  onClose,
  onFinish,
  onBackToIntro,
  skipLabel = '跳过引导',
  prevLabel = '上一步',
  nextLabel = '下一步',
  finishLabel = '开始建造',
}: AppSpotlightTourProps) {
  const rawMaskId = useId();
  const maskId = `dsp-tour-mask-${rawMaskId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const cardRef = useRef<HTMLDivElement | null>(null);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [cardSize, setCardSize] = useState<{ width: number; height: number }>({
    width: CARD_DEFAULT_WIDTH,
    height: CARD_DEFAULT_HEIGHT,
  });

  const safeIndex = clamp(stepIndex, 0, Math.max(0, steps.length - 1));
  const currentStep = steps[safeIndex] ?? null;
  const isFirst = safeIndex === 0;
  const isLast = safeIndex >= steps.length - 1;

  // Trigger step entry hook (e.g., auto-expand sidebars)
  useEffect(() => {
    if (!open || !currentStep) return;
    currentStep.onEnter?.();
  }, [open, currentStep]);

  const measureTarget = useCallback(() => {
    if (!open || !currentStep) {
      setTargetRect(null);
      return;
    }
    const el = findVisibleTarget(currentStep.targetSelector);
    if (!el) {
      setTargetRect(null);
      return;
    }
    setTargetRect(computeTargetBox(el, currentStep.padding ?? 6));
  }, [open, currentStep]);

  // Measure target on open/step change and follow layout/resize changes
  useLayoutEffect(() => {
    if (!open || !currentStep) return;
    measureTarget();

    // Also re-measure next frame in case onEnter() just expanded a sidebar
    const rafId = window.requestAnimationFrame(measureTarget);
    const timerId = window.setTimeout(measureTarget, 80);

    const handleRelayout = () => measureTarget();
    window.addEventListener('resize', handleRelayout);
    window.addEventListener('scroll', handleRelayout, true);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(handleRelayout);
      const targetEl = findVisibleTarget(currentStep.targetSelector);
      if (targetEl) {
        resizeObserver.observe(targetEl);
      }
      resizeObserver.observe(document.body);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      window.removeEventListener('resize', handleRelayout);
      window.removeEventListener('scroll', handleRelayout, true);
      resizeObserver?.disconnect();
    };
  }, [open, currentStep, measureTarget]);

  // Keep actual rendered card dimensions up-to-date for exact clamping
  useLayoutEffect(() => {
    if (!open || !cardRef.current) return;
    const el = cardRef.current;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCardSize((prev) =>
          Math.abs(prev.width - rect.width) < 1 &&
          Math.abs(prev.height - rect.height) < 1
            ? prev
            : { width: rect.width, height: rect.height },
        );
      }
    };
    syncSize();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, safeIndex]);

  // Keyboard navigation: Esc closes, ArrowRight/Enter advances, ArrowLeft goes back
  useEffect(() => {
    if (!open || !currentStep) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === 'ArrowRight' || event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        if (isLast) {
          onFinish();
        } else {
          onStepChange(safeIndex + 1);
        }
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        if (!isFirst) {
          onStepChange(safeIndex - 1);
        } else if (onBackToIntro) {
          onBackToIntro();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [
    open,
    currentStep,
    isFirst,
    isLast,
    safeIndex,
    onClose,
    onFinish,
    onStepChange,
    onBackToIntro,
  ]);

  if (!open || !currentStep || typeof document === 'undefined') {
    return null;
  }

  const tone: SemanticTone = currentStep.tone ?? 'teal';
  const layout = computeCardLayout(
    targetRect,
    currentStep.placement ?? 'bottom',
    cardSize.width,
    cardSize.height,
  );
  const progressRatio = (safeIndex + 1) / Math.max(1, steps.length);

  return createPortal(
    <div
      className="fixed inset-0 z-50"
      role="dialog"
      aria-modal="true"
      aria-label={`界面引导：${currentStep.title}`}
    >
      {/* Dimmed overlay with precision SVG cutout around the highlighted target */}
      <svg
        className="pointer-events-auto fixed inset-0 h-full w-full"
        aria-hidden="true"
        onClick={onClose}
      >
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {targetRect ? (
              <rect
                x={targetRect.left}
                y={targetRect.top}
                width={targetRect.width}
                height={targetRect.height}
                rx={4}
                ry={4}
                fill="black"
              />
            ) : null}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          style={{ fill: 'var(--bg-overlay)' }}
          mask={`url(#${maskId})`}
        />
      </svg>

      {/* Precision engineering frame around the spotlight target */}
      {targetRect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-[4px] border-2 border-teal transition-[left,top,width,height] duration-200 ease-out"
          style={{
            left: targetRect.left,
            top: targetRect.top,
            width: targetRect.width,
            height: targetRect.height,
            boxShadow: '0 0 0 3px var(--accent-teal-soft)',
          }}
        />
      ) : null}

      {/* Floating Tip Card */}
      <div
        ref={cardRef}
        onClick={(e) => e.stopPropagation()}
        style={{
          left: layout.left,
          top: layout.top,
        }}
        className={cn(
          'fixed z-10 w-[min(348px,calc(100vw-24px))] rounded-[4px] border border-strong border-l-2 bg-panel text-fg-primary shadow-panel transition-[left,top] duration-200 ease-out select-text',
          ACCENT_BORDER_LEFT[tone],
        )}
      >
        {/* Directional pointer arrow */}
        {layout.side === 'bottom' ? (
          <div
            aria-hidden="true"
            style={{ left: layout.arrowOffset - 6 }}
            className="pointer-events-none absolute -top-[7px] h-3 w-3 rotate-45 border-l border-t border-strong bg-header"
          />
        ) : null}
        {layout.side === 'top' ? (
          <div
            aria-hidden="true"
            style={{ left: layout.arrowOffset - 6 }}
            className="pointer-events-none absolute -bottom-[7px] h-3 w-3 rotate-45 border-b border-r border-strong bg-header"
          />
        ) : null}
        {layout.side === 'right' ? (
          <div
            aria-hidden="true"
            style={{ top: layout.arrowOffset - 6 }}
            className="pointer-events-none absolute -left-[7px] h-3 w-3 rotate-45 border-b border-l border-strong bg-panel"
          />
        ) : null}
        {layout.side === 'left' ? (
          <div
            aria-hidden="true"
            style={{ top: layout.arrowOffset - 6 }}
            className="pointer-events-none absolute -right-[7px] h-3 w-3 rotate-45 border-r border-t border-strong bg-panel"
          />
        ) : null}

        {/* Tip Header */}
        <header className="flex items-center justify-between gap-2 border-b border-subtle bg-header px-3 py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <StateTag tone={tone} bordered>
              {currentStep.badge ??
                `${String(safeIndex + 1).padStart(2, '0')}/${String(
                  steps.length,
                ).padStart(2, '0')}`}
            </StateTag>
            <h3 className="truncate text-[13px] font-bold tracking-wide text-fg-primary">
              {currentStep.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭界面引导"
            className="shrink-0 cursor-pointer rounded-[3px] border border-subtle bg-cell px-1.5 py-0.5 text-[10px] font-semibold text-fg-secondary transition-colors hover:border-teal hover:bg-hover hover:text-fg-primary"
          >
            [ESC]
          </button>
        </header>

        {/* Tip Body */}
        <div className="space-y-2.5 p-3 text-[12px] leading-relaxed text-fg-secondary">
          {currentStep.content}
          <div className="space-y-1 pt-1">
            <div className="flex items-center justify-between text-[10.5px] text-fg-muted tabular-nums">
              <span>
                引导进度 {safeIndex + 1} / {steps.length}
              </span>
              <span>方向键 ← / → 切换</span>
            </div>
            <SegmentedBar
              value={progressRatio}
              segments={steps.length}
              tone={tone}
              ariaLabel="新手引导进度"
            />
          </div>
        </div>

        {/* Tip Footer Controls */}
        <footer className="flex items-center justify-between gap-2 border-t border-subtle bg-header px-3 py-2">
          <AppButton size="xs" variant="ghost" onClick={onClose}>
            {skipLabel}
          </AppButton>

          <div className="flex items-center gap-1.5">
            {isFirst && onBackToIntro ? (
              <AppButton size="xs" variant="default" onClick={onBackToIntro}>
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>看简介</span>
              </AppButton>
            ) : !isFirst ? (
              <AppButton
                size="xs"
                variant="default"
                onClick={() => onStepChange(safeIndex - 1)}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>{prevLabel}</span>
              </AppButton>
            ) : null}

            <AppButton
              size="xs"
              variant="primary"
              onClick={() => {
                if (isLast) {
                  onFinish();
                } else {
                  onStepChange(safeIndex + 1);
                }
              }}
            >
              <span>{isLast ? finishLabel : nextLabel}</span>
              {!isLast ? <ChevronRight className="h-3.5 w-3.5" /> : null}
            </AppButton>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
