import {
  Check,
  Cloud,
  Download,
  Eraser,
  FolderOpen,
  Globe,
  HardDrive,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  AppButton,
  AppDialog,
  AppInput,
  AppTabs,
  AppTabsContent,
  IconButton,
  KvRow,
  ModuleBox,
  StateTag,
  toast,
  useConfirm,
  type AppTabItem,
} from '@/components/ui';
import { STARTER_BOARD_ID } from '@/data/starterPlanet';
import { TECH_TREE_LIST } from '@/data/techTree';
import {
  deleteSaveSlot,
  fetchSaveSlots,
  renameSaveSlot,
  type SaveSlotMeta,
} from '@/services/api/savesApi';
import {
  createCloudSaveSlot,
  exportWorkspaceJsonNow,
  forceClearLocalCacheAndReload,
  loadCloudSaveSlot,
  overwriteCloudSaveSlot,
  rehydrateWorkspaceFromSave,
  resetWorkspaceToStarterPlanet,
  saveWorkspaceLocallyNow,
  syncSaveToCloudNow,
} from '@/services/factoryActions';
import {
  CURRENT_SCHEMA_VERSION,
  SAVE_APP_ID,
  parseImportedSaveJson,
} from '@/services/persistence';
import {
  useAuthStore,
  useGraphStore,
  useRuntimeStore,
} from '@/stores';

export interface StorageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type StorageTab = 'slots' | 'system';

const REGULAR_TECH_COUNT = TECH_TREE_LIST.filter((t) => !t.isInfinite).length;

function formatTimestamp(ts: number | null): string {
  if (!ts) return '尚未落盘';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

function formatCompactTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function buildDefaultSlotName(homePlanetName: string, nextIndex: number): string {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mi = String(now.getMinutes()).padStart(2, '0');
  const base = homePlanetName.trim() || '地中海母星';
  return `${base} #${String(nextIndex).padStart(2, '0')} (${mm}-${dd} ${hh}:${mi})`.slice(
    0,
    40,
  );
}

export function StorageDialog({ open, onOpenChange }: StorageDialogProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<StorageTab>('slots');
  const [busy, setBusy] = useState(false);
  const [slots, setSlots] = useState<SaveSlotMeta[]>([]);
  const [maxSlots, setMaxSlots] = useState(20);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [newSlotName, setNewSlotName] = useState('');
  const [renamingSlotId, setRenamingSlotId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const confirm = useConfirm();

  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const lastCloudSyncedAt = useAuthStore((s) => s.lastCloudSyncedAt);
  const boards = useGraphStore((s) => s.boards);
  const graphs = useGraphStore((s) => s.graphs);
  const lastSavedAt = useGraphStore((s) => s.lastSavedAt);
  const global = useRuntimeStore((s) => s.global);

  const homeBoard =
    boards.find((b) => b.id === STARTER_BOARD_ID || b.planetSlot === 1) ??
    boards[0];
  const homePlanetName = homeBoard?.name?.trim() || '地中海母星';

  const totalNodes = Object.values(graphs).reduce(
    (acc, g) => acc + g.nodes.length,
    0,
  );
  const totalEdges = Object.values(graphs).reduce(
    (acc, g) => acc + g.edges.length,
    0,
  );

  const loadSlotsList = useCallback(async () => {
    setLoadingSlots(true);
    try {
      const res = await fetchSaveSlots();
      setSlots(res.slots);
      setMaxSlots(res.maxSlots);
    } catch (err) {
      toast.error('获取云端存档列表失败', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoadingSlots(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setRenamingSlotId(null);
      setRenameDraft('');
      void loadSlotsList();
    }
  }, [open, loadSlotsList]);

  const defaultSlotName = useMemo(
    () => buildDefaultSlotName(homePlanetName, slots.length + 1),
    [homePlanetName, slots.length],
  );

  const tabItems: AppTabItem[] = useMemo(
    () => [
      {
        value: 'slots',
        label: 'SLOTS // 多存档管理',
        badge: (
          <StateTag tone={slots.length > 0 ? 'teal' : 'muted'}>
            {slots.length}/{maxSlots}
          </StateTag>
        ),
      },
      {
        value: 'system',
        label: 'SYNC & IO // 同步与导入导出',
      },
    ],
    [slots.length, maxSlots],
  );

  const handleCreateSlot = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy || isVisitor) return;

    const targetName = (newSlotName.trim() || defaultSlotName).trim();
    if (Array.from(targetName).length > 40) {
      toast.error('存档名称长度不能超过 40 个字符');
      return;
    }

    setBusy(true);
    try {
      const created = await createCloudSaveSlot(targetName);
      if (created) {
        setSlots((prev) => [created, ...prev]);
        setNewSlotName('');
        toast.success('已保存为新存档', {
          description: `「${created.name}」已写入云端存档库`,
        });
      }
    } catch (err) {
      toast.error('保存新存档失败', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleLoadSlot = async (slot: SaveSlotMeta) => {
    if (busy || isVisitor) return;
    const ok = await confirm({
      title: 'LOAD SAVE SLOT',
      subtitle: '读取存档并覆盖当前进度',
      tone: 'warning',
      confirmText: '确认读取存档',
      message: `即将读取存档「${slot.name}」（更新于 ${formatCompactTime(slot.updatedAt)}）。当前正在运行的工厂进度将被替换，建议先保存当前进度为新存档。确定继续吗？`,
    });
    if (!ok) return;

    setBusy(true);
    try {
      const loaded = await loadCloudSaveSlot(slot.id);
      if (loaded) {
        toast.success(`已读取存档「${slot.name}」`, {
          description: '工厂拓扑与仿真状态已恢复并同步至云端。',
        });
        onOpenChange(false);
      }
    } catch (err) {
      toast.error('读取存档失败', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleOverwriteSlot = async (slot: SaveSlotMeta) => {
    if (busy || isVisitor) return;
    const ok = await confirm({
      title: 'OVERWRITE SAVE SLOT',
      subtitle: '用当前进度覆盖此存档',
      tone: 'warning',
      confirmText: '确认覆盖',
      message: `确定使用当前母星「${homePlanetName}」的最新进度覆盖存档「${slot.name}」吗？该存档原有数据将被替换。`,
    });
    if (!ok) return;

    setBusy(true);
    try {
      const updated = await overwriteCloudSaveSlot(slot.id);
      if (updated) {
        setSlots((prev) => [
          updated,
          ...prev.filter((item) => item.id !== updated.id),
        ]);
        toast.success(`已覆盖存档「${updated.name}」`, {
          description: '当前工厂进度已更新至该存档槽位。',
        });
      }
    } catch (err) {
      toast.error('覆盖存档失败', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStartRename = (slot: SaveSlotMeta) => {
    setRenamingSlotId(slot.id);
    setRenameDraft(slot.name);
  };

  const handleCommitRename = async (slotId: number) => {
    if (busy) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      toast.error('存档名称不能为空');
      return;
    }
    if (Array.from(trimmed).length > 40) {
      toast.error('存档名称长度不能超过 40 个字符');
      return;
    }

    setBusy(true);
    try {
      const updated = await renameSaveSlot(slotId, trimmed);
      setSlots((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setRenamingSlotId(null);
      setRenameDraft('');
      toast.success('存档已重命名', { description: `新名称：${updated.name}` });
    } catch (err) {
      toast.error('重命名失败', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSlot = async (slot: SaveSlotMeta) => {
    if (busy || isVisitor) return;
    const ok = await confirm({
      title: 'DELETE SAVE SLOT',
      subtitle: '永久删除云端存档',
      tone: 'danger',
      confirmText: '确认删除',
      message: `确定永久删除存档「${slot.name}」吗？此操作无法撤销（不影响你当前正在运行的工厂进度）。`,
    });
    if (!ok) return;

    setBusy(true);
    try {
      await deleteSaveSlot(slot.id);
      setSlots((prev) => prev.filter((item) => item.id !== slot.id));
      toast.warning(`已删除存档「${slot.name}」`);
    } catch (err) {
      toast.error('删除存档失败', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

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
      const saved = await saveWorkspaceLocallyNow();
      if (saved) {
        toast.success('本地快照已写入 IndexedDB', {
          description: `Schema v${CURRENT_SCHEMA_VERSION} · ${boards.length} 星球 / ${totalNodes} 节点`,
        });
      }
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
      const exported = await exportWorkspaceJsonNow();
      if (exported) {
        toast.success('已导出 JSON 存档文件', {
          description: `含 ${boards.length} 个星球、科技树与引擎运行态快照`,
        });
      }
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
    await rehydrateWorkspaceFromSave(envelope.payload, {
      createdAt: envelope.createdAt,
      updatedAt: envelope.updatedAt,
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
        '此操作将清除本地快照并恢复至初始 [01] 地中海母星开局状态（含初始建材与基础工业科技），无法撤销（已保存在多存档槽位中的云端存档不受影响）。',
    });
    if (!ok) return;

    await resetWorkspaceToStarterPlanet();
    toast.warning('已重置为初始地中海母星');
    onOpenChange(false);
  };

  const handleForceClearCache = async () => {
    const ok = await confirm({
      title: 'PURGE LOCAL CACHE',
      subtitle: '强制清空本机全部缓存并刷新',
      tone: 'danger',
      confirmText: '立即清空并刷新',
      message:
        '将彻底清除本机 IndexedDB（全账号及旧版本快照）、localStorage、sessionStorage 与浏览器缓存，并禁止退出自动回写旧状态，随后强制刷新页面以拉取服务端最新数据。',
    });
    if (!ok) return;

    setBusy(true);
    await forceClearLocalCacheAndReload();
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="STORAGE"
      subtitle="多存档槽位与云端持久化"
      description="支持每人保存多个独立云端存档并随时切换回档，同时提供自动同步与 JSON 离线导入导出。"
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[11px] text-fg-muted tabular-nums">
            {isVisitor
              ? 'READ-ONLY // 只读观摩期间已锁定存档写入与读档'
              : `CURRENT // ${homePlanetName} · ${boards.length} 星 · ${totalNodes} 节点`}
          </span>
          <AppButton size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </AppButton>
        </div>
      }
    >
      <AppTabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v === 'system' ? 'system' : 'slots')}
        items={tabItems}
        listClassName="w-full grid grid-cols-2"
      >
        {/* ============== TAB 1: MULTI-SAVE SLOTS ============== */}
        <AppTabsContent value="slots" className="mt-3 space-y-3 outline-none">
          <ModuleBox
            title="NEW SAVE // 保存当前进度为新存档"
            status={
              <StateTag tone={slots.length >= maxSlots ? 'orange' : 'teal'}>
                {slots.length}/{maxSlots} SLOTS
              </StateTag>
            }
            bodyClassName="space-y-2"
          >
            <form
              onSubmit={(e) => void handleCreateSlot(e)}
              className="flex flex-col gap-2 sm:flex-row sm:items-center"
            >
              <AppInput
                prefix="SAVE:"
                value={newSlotName}
                onChange={(e) => setNewSlotName(e.target.value)}
                placeholder={`留空默认：${defaultSlotName}`}
                maxLength={48}
                disabled={busy || isVisitor || slots.length >= maxSlots}
                containerClassName="flex-1"
              />
              <AppButton
                type="submit"
                size="md"
                variant="primary"
                disabled={busy || isVisitor || slots.length >= maxSlots}
                className="shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>保存新存档</span>
              </AppButton>
            </form>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg-muted tabular-nums">
              <span>
                当前进度：母星「{homePlanetName}」· {boards.length} 星 ·{' '}
                {totalNodes} 节点 · 科技 {global.unlockedTechIds.length}/
                {REGULAR_TECH_COUNT}
              </span>
              {slots.length >= maxSlots ? (
                <span className="text-amber">
                  已达 {maxSlots} 个存档上限，可覆盖或删除旧存档
                </span>
              ) : null}
            </div>
          </ModuleBox>

          <ModuleBox
            title="CLOUD SLOTS // 我的云端存档列表"
            status={
              <IconButton
                size="xs"
                variant="ghost"
                tooltip="刷新存档列表"
                disabled={loadingSlots}
                onClick={() => void loadSlotsList()}
                aria-label="刷新存档列表"
              >
                <RefreshCw
                  className={
                    loadingSlots ? 'h-3 w-3 animate-spin' : 'h-3 w-3'
                  }
                />
              </IconButton>
            }
          >
            {loadingSlots && slots.length === 0 ? (
              <div className="py-6 text-center text-[11.5px] text-fg-muted">
                正在读取云端存档列表...
              </div>
            ) : slots.length === 0 ? (
              <div className="space-y-1.5 py-6 text-center text-[11.5px] text-fg-muted">
                <Save className="mx-auto h-5 w-5 opacity-60" />
                <div>暂无手动存档记录</div>
                <div className="text-[10.5px]">
                  在上方输入存档名称并点击「保存新存档」，即可保留多个节点进度随时回档切换。
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {slots.map((slot) => {
                  const isRenaming = renamingSlotId === slot.id;
                  const slotPlanetName =
                    slot.summary.homePlanetName?.trim() || '地中海母星';
                  const powerGen = slot.summary.powerGenMW ?? 0;
                  const dysonPower = slot.summary.dysonPowerMW ?? 0;
                  const techUnlocked = slot.summary.techUnlocked ?? 1;
                  const nodeCount = slot.summary.nodeCount ?? 0;
                  const boardCount = slot.summary.boardCount ?? 1;

                  return (
                    <div
                      key={slot.id}
                      className="space-y-1.5 rounded-[4px] border border-subtle border-l-2 border-l-teal bg-panel p-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        {isRenaming ? (
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <AppInput
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleCommitRename(slot.id);
                                } else if (e.key === 'Escape') {
                                  setRenamingSlotId(null);
                                }
                              }}
                              maxLength={48}
                              autoFocus
                              disabled={busy}
                              containerClassName="h-7 flex-1 px-2"
                              className="text-[12px]"
                            />
                            <AppButton
                              size="xs"
                              variant="primary"
                              disabled={busy}
                              onClick={() => void handleCommitRename(slot.id)}
                            >
                              <Check className="h-3 w-3" />
                              <span>保存</span>
                            </AppButton>
                            <AppButton
                              size="xs"
                              disabled={busy}
                              onClick={() => setRenamingSlotId(null)}
                              aria-label="取消重命名"
                            >
                              <X className="h-3 w-3" />
                            </AppButton>
                          </div>
                        ) : (
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[12.5px] font-bold text-fg-primary">
                                {slot.name}
                              </span>
                              <StateTag tone="blue">
                                v{slot.schemaVersion}
                              </StateTag>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10.5px] text-fg-secondary tabular-nums">
                              <span className="inline-flex items-center gap-1 text-teal">
                                <Globe className="h-3 w-3 shrink-0" />
                                {slotPlanetName}
                              </span>
                              <span>
                                {boardCount} 星 · {nodeCount} 节点
                              </span>
                              <span>发电 {powerGen.toFixed(2)} MW</span>
                              <span>
                                科技 {techUnlocked}/{REGULAR_TECH_COUNT}
                              </span>
                              {dysonPower > 0 ? (
                                <span className="text-amber">
                                  戴森 {dysonPower.toFixed(1)} MW
                                </span>
                              ) : null}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-subtle pt-1.5">
                        <span className="text-[10.5px] text-fg-muted tabular-nums">
                          保存于 {formatCompactTime(slot.updatedAt)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <AppButton
                            size="xs"
                            variant="primary"
                            disabled={busy || isVisitor || isRenaming}
                            onClick={() => void handleLoadSlot(slot)}
                          >
                            <FolderOpen className="h-3 w-3" />
                            <span>读取</span>
                          </AppButton>
                          <AppButton
                            size="xs"
                            disabled={busy || isVisitor || isRenaming}
                            onClick={() => void handleOverwriteSlot(slot)}
                          >
                            <Save className="h-3 w-3" />
                            <span>覆盖</span>
                          </AppButton>
                          <IconButton
                            size="xs"
                            tooltip="重命名存档"
                            disabled={busy || isVisitor || isRenaming}
                            onClick={() => handleStartRename(slot)}
                            aria-label={`重命名存档 ${slot.name}`}
                          >
                            <Pencil className="h-3 w-3" />
                          </IconButton>
                          <IconButton
                            size="xs"
                            variant="danger"
                            tooltip="删除此存档"
                            disabled={busy || isVisitor || isRenaming}
                            onClick={() => void handleDeleteSlot(slot)}
                            aria-label={`删除存档 ${slot.name}`}
                          >
                            <Trash2 className="h-3 w-3" />
                          </IconButton>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </ModuleBox>
        </AppTabsContent>

        {/* ============== TAB 2: SYNC & IMPORT/EXPORT ============== */}
        <AppTabsContent value="system" className="mt-3 space-y-3 outline-none">
          <ModuleBox
            title="ENVELOPE // 当前实时存档元数据"
            status={<StateTag tone="teal">v{CURRENT_SCHEMA_VERSION}</StateTag>}
          >
            <KvRow label="应用标识 (app)" value={SAVE_APP_ID} tone="blue" />
            <KvRow label="母星名称" value={homePlanetName} tone="teal" />
            <KvRow
              label="星球 / 节点 / 传送带"
              value={`${boards.length} / ${totalNodes} / ${totalEdges}`}
            />
            <KvRow
              label="科技 / 太阳帆"
              value={`${global.unlockedTechIds.length}/${TECH_TREE_LIST.length} · ${global.dysonSolarSails} 枚`}
              tone="orange"
            />
            <KvRow
              label="最近云端同步"
              value={formatTimestamp(lastCloudSyncedAt)}
              tone="teal"
            />
            <KvRow
              label="最近本地缓存"
              value={formatTimestamp(lastSavedAt)}
              tone={lastSavedAt ? 'blue' : 'muted'}
            />
          </ModuleBox>

          <ModuleBox title="ACTIONS // 同步与离线备份">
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
            <div className="mt-2 grid grid-cols-2 gap-2 border-t border-subtle pt-2">
              <AppButton
                variant="danger"
                size="xs"
                disabled={busy}
                onClick={() => void handleForceClearCache()}
                className="w-full"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>强制清空本地缓存</span>
              </AppButton>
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
        </AppTabsContent>
      </AppTabs>
    </AppDialog>
  );
}
