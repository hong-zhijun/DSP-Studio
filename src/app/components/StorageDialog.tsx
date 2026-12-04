import { Cloud, Download, HardDrive, RotateCcw, Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import {
  AppButton,
  AppDialog,
  KvRow,
  ModuleBox,
  StateTag,
  toast,
  useConfirm,
} from '@/components/ui';
import { engineClient } from '@/services/engineClient';
import { syncSaveToCloudNow } from '@/services/factoryActions';
import {
  CURRENT_SCHEMA_VERSION,
  SAVE_APP_ID,
  clearWorkspaceFromIndexedDB,
  createSaveEnvelope,
  downloadSaveEnvelopeJson,
  parseImportedSaveJson,
  saveWorkspaceToIndexedDB,
} from '@/services/persistence';
import {
  useAuthStore,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';

export interface StorageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatTimestamp(ts: number | null): string {
  if (!ts) return '尚未落盘';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

export function StorageDialog({ open, onOpenChange }: StorageDialogProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();

  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const lastCloudSyncedAt = useAuthStore((s) => s.lastCloudSyncedAt);
  const boards = useGraphStore((s) => s.boards);
  const graphs = useGraphStore((s) => s.graphs);
  const createdAt = useGraphStore((s) => s.createdAt);
  const lastSavedAt = useGraphStore((s) => s.lastSavedAt);
  const global = useRuntimeStore((s) => s.global);

  const totalNodes = Object.values(graphs).reduce(
    (acc, g) => acc + g.nodes.length,
    0,
  );
  const totalEdges = Object.values(graphs).reduce(
    (acc, g) => acc + g.edges.length,
    0,
  );

  const handleCloudSync = async () => {
    setBusy(true);
    try {
      await syncSaveToCloudNow(false);
    } finally {
      setBusy(false);
    }
  };

  const handleManualSave = async () => {
    if (isVisitor) {
      toast.warning('只读观摩模式不可写入存档');
      return;
    }
    setBusy(true);
    try {
      const engineState = await engineClient.requestSavePayload(1200);
      const payload = useGraphStore
        .getState()
        .toSavePayload(engineState ?? undefined);
      const envelope = await saveWorkspaceToIndexedDB(payload, createdAt);
      useGraphStore.getState().markSaved(envelope.updatedAt);
      toast.success('本地快照已写入 IndexedDB', {
        description: `Schema v${envelope.schemaVersion} · ${boards.length} 星球 / ${totalNodes} 节点`,
      });
    } catch (err) {
      toast.error('写入本地存档失败', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleExportJson = async () => {
    setBusy(true);
    try {
      const engineState = await engineClient.requestSavePayload(1200);
      const payload = useGraphStore
        .getState()
        .toSavePayload(engineState ?? undefined);
      const envelope = createSaveEnvelope(payload, createdAt);
      downloadSaveEnvelopeJson(envelope);
      toast.success('已导出 JSON 存档文件', {
        description: `含 ${boards.length} 个星球、科技树与引擎运行态快照`,
      });
    } catch (err) {
      toast.error('导出失败', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isVisitor) return;

    const text = await file.text();
    const parsed = parseImportedSaveJson(text);
    if (!parsed.ok) {
      toast.error('存档校验失败', { description: parsed.error });
      return;
    }

    const ok = await confirm({
      title: 'IMPORT SNAPSHOT',
      subtitle: '覆盖当前工作区',
      tone: 'warning',
      confirmText: '确认导入并覆盖',
      message: `即将导入 "${file.name}"（v${parsed.envelope.schemaVersion}，含 ${parsed.envelope.payload.boards.length} 个星球）。当前未导出的修改将被替换。`,
    });
    if (!ok) return;

    const { envelope } = parsed;
    useGraphStore.getState().hydrateFromSave(envelope.payload, {
      createdAt: envelope.createdAt,
      updatedAt: envelope.updatedAt,
    });
    await saveWorkspaceToIndexedDB(envelope.payload, envelope.createdAt);

    engineClient.send({
      type: 'INIT_SNAPSHOT',
      snapshot: useGraphStore.getState().toEngineSnapshot(),
      engineState: envelope.payload.engineState,
      speed: usePreferencesStore.getState().simulationSpeed,
      nowMs: Date.now(),
    });

    toast.success('已成功导入存档', {
      description:
        parsed.migratedFrom !== undefined
          ? `自动迁移 v${parsed.migratedFrom} → v${envelope.schemaVersion}`
          : file.name,
    });
    onOpenChange(false);
  };

  const handleResetWorkspace = async () => {
    if (isVisitor) return;
    const ok = await confirm({
      title: 'RESET PLANET',
      subtitle: '重置为初始地中海母星',
      tone: 'danger',
      confirmText: '确认重置',
      message:
        '此操作将清除本地快照并恢复至初始 [01] 地中海母星开局状态（含初始建材与基础工业科技），无法撤销。',
    });
    if (!ok) return;

    await clearWorkspaceFromIndexedDB();
    useGraphStore.getState().resetStarterPlanet();
    engineClient.send({
      type: 'INIT_SNAPSHOT',
      snapshot: useGraphStore.getState().toEngineSnapshot(),
      speed: usePreferencesStore.getState().simulationSpeed,
      nowMs: Date.now(),
    });
    toast.warning('已重置为初始地中海母星');
    onOpenChange(false);
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="STORAGE"
      subtitle="云端快照与本地存档管理"
      description="云端 SQLite 自动 30s 节流同步 + 本地 IndexedDB 兜底 + SaveEnvelope JSON 导出"
      size="md"
      footer={
        <AppButton size="sm" onClick={() => onOpenChange(false)}>
          关闭
        </AppButton>
      }
    >
      <div className="space-y-3">
        <ModuleBox
          title="ENVELOPE // 当前存档信封元数据"
          status={<StateTag tone="teal">v{CURRENT_SCHEMA_VERSION}</StateTag>}
        >
          <KvRow label="应用标识 (app)" value={SAVE_APP_ID} tone="blue" />
          <KvRow
            label="星球 / 节点 / 传送带"
            value={`${boards.length} / ${totalNodes} / ${totalEdges}`}
          />
          <KvRow
            label="科技 / 太阳帆"
            value={`${global.unlockedTechIds.length}/12 · ${global.dysonSolarSails} 枚`}
            tone="orange"
          />
          <KvRow label="最近云端同步" value={formatTimestamp(lastCloudSyncedAt)} tone="teal" />
          <KvRow
            label="最近本地缓存"
            value={formatTimestamp(lastSavedAt)}
            tone={lastSavedAt ? 'blue' : 'muted'}
          />
        </ModuleBox>

        <ModuleBox title="ACTIONS // 持久化操作">
          <div className="grid grid-cols-2 gap-2 pt-1">
            <AppButton
              variant="primary"
              disabled={busy || isVisitor}
              onClick={() => void handleCloudSync()}
            >
              <Cloud className="h-3.5 w-3.5" />
              <span>立即同步云端</span>
            </AppButton>
            <AppButton
              variant="default"
              disabled={busy || isVisitor}
              onClick={() => void handleManualSave()}
            >
              <HardDrive className="h-3.5 w-3.5" />
              <span>写入本地缓存</span>
            </AppButton>
            <AppButton
              variant="default"
              disabled={busy}
              onClick={() => void handleExportJson()}
            >
              <Download className="h-3.5 w-3.5" />
              <span>导出 JSON 备份</span>
            </AppButton>
            <AppButton
              variant="default"
              disabled={busy || isVisitor}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>导入 JSON 存档</span>
            </AppButton>
          </div>
          <div className="mt-2 border-t border-subtle pt-2">
            <AppButton
              variant="danger"
              size="xs"
              disabled={busy || isVisitor}
              onClick={() => void handleResetWorkspace()}
              className="w-full"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>重置为初始地中海母星</span>
            </AppButton>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => void handleImportFile(e)}
          />
        </ModuleBox>
      </div>
    </AppDialog>
  );
}
