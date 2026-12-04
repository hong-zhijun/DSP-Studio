import { useReactFlow, useViewport } from '@xyflow/react';
import {
  Grid3X3,
  Maximize2,
  Minus,
  Package,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { PackBlueprintDialog } from '@/app/components/PackBlueprintDialog';
import { AppButton, IconButton, toast } from '@/components/ui';
import { useAuthStore, useGraphStore, usePreferencesStore } from '@/stores';

export function CanvasToolbar() {
  const { zoomIn, zoomOut, fitView, setViewport } = useReactFlow();
  const { zoom } = useViewport();
  const showGrid = usePreferencesStore((s) => s.showGrid);
  const setShowGrid = usePreferencesStore((s) => s.setShowGrid);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const activeGraph = useGraphStore((s) => s.graphs[s.activeBoardId]);
  const selectedNodeIds = useMemo(
    () => (activeGraph?.nodes ?? []).filter((n) => n.selected).map((n) => n.id),
    [activeGraph?.nodes],
  );

  const [packOpen, setPackOpen] = useState(false);

  const handleResetZoom = () => {
    void setViewport({ x: 40, y: 20, zoom: 1 }, { duration: 180 });
  };

  const handleOpenPack = () => {
    if (isVisitor) {
      toast.warning('只读观摩模式不可封装子模块');
      return;
    }
    if (selectedNodeIds.length < 2) {
      toast.info('请先框选至少 2 个加工/物流节点', {
        description: '按住 Shift 拖动框选或 Shift+点击多个节点，再点击封装为子模块。',
      });
      return;
    }
    setPackOpen(true);
  };

  return (
    <>
      <div
        className="pointer-events-auto absolute bottom-3.5 left-3.5 z-20 flex items-center gap-1 rounded-[4px] border border-subtle bg-panel p-1 shadow-panel"
        onContextMenu={(e) => e.stopPropagation()}
      >
        <IconButton
          size="xs"
          tooltip="放大视口"
          tooltipSide="top"
          shortcut="+"
          onClick={() => void zoomIn({ duration: 150 })}
          aria-label="放大视口"
        >
          <Plus className="h-3.5 w-3.5" />
        </IconButton>

        <IconButton
          size="xs"
          tooltip="缩小视口"
          tooltipSide="top"
          shortcut="-"
          onClick={() => void zoomOut({ duration: 150 })}
          aria-label="缩小视口"
        >
          <Minus className="h-3.5 w-3.5" />
        </IconButton>

        <AppButton
          size="xs"
          onClick={handleResetZoom}
          title="重置缩放至 100%"
          className="min-w-[52px] tabular-nums"
        >
          {Math.round(zoom * 100)}%
        </AppButton>

        <IconButton
          size="xs"
          tooltip="自适应居中全图"
          tooltipSide="top"
          shortcut="F"
          onClick={() => void fitView({ padding: 0.16, duration: 220 })}
          aria-label="自适应视口"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </IconButton>

        <IconButton
          size="xs"
          tooltip="重置坐标原点"
          tooltipSide="top"
          onClick={handleResetZoom}
          aria-label="重置坐标原点"
        >
          <RotateCcw className="h-3 w-3" />
        </IconButton>

        <div className="mx-0.5 h-4 w-px bg-subtle" />

        <IconButton
          size="xs"
          active={showGrid}
          tooltip={showGrid ? '隐藏 CAD 网格' : '显示 CAD 网格'}
          tooltipSide="top"
          onClick={() => setShowGrid(!showGrid)}
          aria-label="切换 CAD 网格"
        >
          <Grid3X3 className="h-3.5 w-3.5" />
        </IconButton>

        <AppButton
          size="xs"
          variant={selectedNodeIds.length >= 2 && !isVisitor ? 'primary' : 'default'}
          disabled={isVisitor}
          onClick={handleOpenPack}
          className="gap-1"
        >
          <Package className="h-3 w-3 text-quantum" />
          <span>
            [封装子模块
            {selectedNodeIds.length >= 2 ? ` · ${selectedNodeIds.length}` : ''}]
          </span>
        </AppButton>
      </div>

      <PackBlueprintDialog
        open={packOpen}
        onOpenChange={setPackOpen}
        selectedNodeIds={selectedNodeIds}
      />
    </>
  );
}
