import { useEffect, useRef } from 'react';
import { toast } from '@/components/ui';
import { getSolarSystemPlanetById } from '@/data/starterPlanet';
import { TECH_BY_ID, type TechId } from '@/data/techTree';
import type { EngineStateSnapshot } from '@/engine/protocol';
import {
  fetchMySave,
  uploadMySave,
  uploadMySaveKeepalive,
} from '@/services/api/savesApi';
import { engineClient } from '@/services/engineClient';
import { saveActiveCloudSlotNow } from '@/services/factoryActions';
import {
  bumpLocalDirtyGeneration,
  createDebouncedSaver,
  createSaveEnvelope,
  getLocalDirtyGeneration,
  loadWorkspaceFromIndexedDB,
  loadWorkspaceWithMetaFromIndexedDB,
  markCloudSyncConfirmed,
  migrateAndValidateEnvelope,
  saveWorkspaceToIndexedDB,
  setActiveStorageUserId,
  shouldPreferLocalOverCloud,
  withCloudSyncLock,
} from '@/services/persistence';
import {
  computeSaveSummary,
  useAuthStore,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';

const LOCAL_AUTOSAVE_DEBOUNCE_MS = 300;
const CLOUD_EDIT_DEBOUNCE_MS = 2_000;
const CLOUD_ERROR_RETRY_MS = 5_000;
const CLOUD_SYNC_INTERVAL_MS = 30_000;
const RUNNING_AUTOSAVE_INTERVAL_MS = 18_000;
const SNAPSHOT_CACHE_INTERVAL_MS = 5_000;

/**
 * Coordinates lifecycle between Web Worker simulation engine,
 * Zustand stores (graph / runtime / preferences / auth),
 * debounced IndexedDB cache, fast edit-triggered cloud sync, and 30s periodic backup.
 */
export function useEngineSync(): void {
  const activeUserId = useAuthStore((s) => s.user?.id ?? null);
  const hydratedRef = useRef(false);
  const dirtyForCloudRef = useRef(false);
  const dirtyForSlotRef = useRef(false);
  const cloudOverwriteProtectedRef = useRef(false);
  const lastObservedTechCountRef = useRef(1);
  const lastObservedSailsRef = useRef(0);
  const lastObservedStructurePointsRef = useRef(0);
  const lastObservedCellSailsRef = useRef(0);
  const lastObservedInfiniteLevelSumRef = useRef(0);
  const lastObservedResearchQueueKeyRef = useRef('');
  const lastSyncedTechKeyRef = useRef('');

  useEffect(() => {
    let disposed = false;
    hydratedRef.current = false;
    dirtyForCloudRef.current = false;
    dirtyForSlotRef.current = false;
    cloudOverwriteProtectedRef.current = false;
    lastSyncedTechKeyRef.current = '';

    setActiveStorageUserId(activeUserId);
    engineClient.start();
    const debouncedLocalSaver = createDebouncedSaver(LOCAL_AUTOSAVE_DEBOUNCE_MS);
    const debouncedCloudSaver = createDebouncedSaver(CLOUD_EDIT_DEBOUNCE_MS);
    const cloudErrorRetrySaver = createDebouncedSaver(CLOUD_ERROR_RETRY_MS);

    const getFreshOrCachedEngineState = async (
      timeoutMs: number,
    ): Promise<EngineStateSnapshot | null> => {
      const live = await engineClient.requestSavePayload(timeoutMs);
      if (live) return live;
      return engineClient.getLastKnownEngineState();
    };

    const seedObservedTelemetryRefs = (state?: EngineStateSnapshot | null) => {
      lastObservedTechCountRef.current = state?.unlockedTechIds?.length ?? 1;
      lastObservedSailsRef.current = Math.floor(state?.solarSails ?? 0);
      lastObservedStructurePointsRef.current = Math.floor(
        state?.dysonStructurePoints ?? 0,
      );
      lastObservedCellSailsRef.current = Math.floor(
        state?.dysonCellSails ?? 0,
      );
      lastObservedInfiniteLevelSumRef.current = Object.values(
        state?.infiniteTechLevels ?? {},
      ).reduce((acc, v) => acc + (typeof v === 'number' ? v : 0), 0);
      const queue =
        state?.researchQueue ??
        (state?.activeTechId ? [state.activeTechId] : []);
      lastObservedResearchQueueKeyRef.current = queue.join(',');
    };

    const scheduleLocalSnapshotSave = () => {
      debouncedLocalSaver.schedule(async () => {
        if (disposed || useAuthStore.getState().visitorMode.active) {
          return;
        }
        try {
          const engineState = await getFreshOrCachedEngineState(1000);
          if (disposed || useAuthStore.getState().visitorMode.active) {
            return;
          }
          if (!engineState) {
            if (!cloudOverwriteProtectedRef.current) {
              dirtyForCloudRef.current = true;
            }
            return;
          }
          const currentGraph = useGraphStore.getState();
          const payload = currentGraph.toSavePayload(engineState);
          const envelope = await saveWorkspaceToIndexedDB(
            payload,
            currentGraph.createdAt,
            { mode: 'dirty' },
          );
          if (!disposed) {
            currentGraph.markSaved(envelope.updatedAt);
          }
        } catch {
          // Silent fallback
        }
      });
    };

    const scheduleCloudEditSync = () => {
      if (
        disposed ||
        !hydratedRef.current ||
        cloudOverwriteProtectedRef.current
      ) {
        return;
      }
      const auth = useAuthStore.getState();
      if (auth.visitorMode.active || auth.status !== 'authenticated') {
        return;
      }
      debouncedCloudSaver.schedule(() => {
        if (
          disposed ||
          !hydratedRef.current ||
          !dirtyForCloudRef.current ||
          cloudOverwriteProtectedRef.current
        ) {
          return;
        }
        void flushToCloudAsync(1200);
      });
    };

    const markWorkspaceDirtyAndSchedule = (options?: {
      triggerFastCloudSync?: boolean;
    }) => {
      bumpLocalDirtyGeneration();
      if (!cloudOverwriteProtectedRef.current) {
        dirtyForCloudRef.current = true;
        dirtyForSlotRef.current = true;
      }
      scheduleLocalSnapshotSave();
      if (options?.triggerFastCloudSync !== false) {
        scheduleCloudEditSync();
      }
    };

    const syncUnlockedPlanetsForTechs = (unlockedTechIds: readonly TechId[]) => {
      if (useAuthStore.getState().visitorMode.active) {
        lastSyncedTechKeyRef.current = '';
        return;
      }
      const addedBoardIds = useGraphStore
        .getState()
        .syncUnlockedPlanets(unlockedTechIds);
      if (addedBoardIds.length > 0) {
        markWorkspaceDirtyAndSchedule({ triggerFastCloudSync: true });
        const labels = addedBoardIds
          .map((id) => {
            const tpl = getSolarSystemPlanetById(id);
            return tpl ? `[${tpl.code}] ${tpl.name}` : id;
          })
          .join('、');
        toast.success('已解锁新行星航线', {
          description: `现可在顶栏切换前往：${labels}`,
        });
      }
    };

    const unsubscribeWorker = engineClient.subscribe((event) => {
      if (disposed) return;
      const runtime = useRuntimeStore.getState();
      switch (event.type) {
        case 'WORKER_READY':
          runtime.setWorkerConnected(true);
          break;
        case 'TICK_TELEMETRY': {
          runtime.applyTelemetry(event.telemetry);
          const isVisitor = useAuthStore.getState().visitorMode.active;
          if (isVisitor) {
            lastSyncedTechKeyRef.current = '';
          } else {
            const global = event.telemetry.global;
            const techIds = global.unlockedTechIds;
            const techKey = techIds.join(',');
            if (techKey !== lastSyncedTechKeyRef.current) {
              lastSyncedTechKeyRef.current = techKey;
              syncUnlockedPlanetsForTechs(techIds);
            }

            const queueKey = (global.researchQueue ?? []).join(',');
            const structurePoints = Math.floor(global.dysonStructurePoints ?? 0);
            const cellSails = Math.floor(global.dysonCellSails ?? 0);
            const sails = Math.floor(global.dysonSolarSails ?? 0);
            const infiniteLevelSum = Object.values(
              global.infiniteTechLevels ?? {},
            ).reduce((acc, v) => acc + (typeof v === 'number' ? v : 0), 0);

            const techCountChanged =
              techIds.length !== lastObservedTechCountRef.current;
            const sailsChanged =
              Math.abs(sails - lastObservedSailsRef.current) >= 5;
            const queueChanged =
              queueKey !== lastObservedResearchQueueKeyRef.current;
            const structureChanged =
              structurePoints !== lastObservedStructurePointsRef.current;
            const cellSailsChanged =
              cellSails !== lastObservedCellSailsRef.current;
            const infiniteChanged =
              infiniteLevelSum !== lastObservedInfiniteLevelSumRef.current;

            if (
              techCountChanged ||
              sailsChanged ||
              queueChanged ||
              structureChanged ||
              cellSailsChanged ||
              infiniteChanged
            ) {
              lastObservedTechCountRef.current = techIds.length;
              if (sailsChanged) lastObservedSailsRef.current = sails;
              lastObservedResearchQueueKeyRef.current = queueKey;
              lastObservedStructurePointsRef.current = structurePoints;
              lastObservedCellSailsRef.current = cellSails;
              lastObservedInfiniteLevelSumRef.current = infiniteLevelSum;

              if (hydratedRef.current) {
                markWorkspaceDirtyAndSchedule({
                  triggerFastCloudSync: techCountChanged || queueChanged,
                });
              }
            }
          }
          break;
        }
        case 'TECH_UNLOCKED':
          if (!useAuthStore.getState().visitorMode.active) {
            const currentUnlocked =
              useRuntimeStore.getState().global.unlockedTechIds;
            const unlockedTechDef = TECH_BY_ID[event.notice.techId];
            if (!unlockedTechDef?.isInfinite) {
              const merged = currentUnlocked.includes(event.notice.techId)
                ? currentUnlocked
                : [...currentUnlocked, event.notice.techId];
              lastSyncedTechKeyRef.current = merged.join(',');
              syncUnlockedPlanetsForTechs(merged);
            }
            markWorkspaceDirtyAndSchedule({ triggerFastCloudSync: true });
            if (unlockedTechDef?.isInfinite) {
              const lv = event.notice.infiniteLevel ?? 1;
              toast.success(`∞ 无限科技升级：${event.notice.techName} Lv.${lv}`, {
                description: event.notice.nextTechName
                  ? `全局增益已即时生效，队列已切换至：${event.notice.nextTechName}。`
                  : '全局星系增益已即时生效，可继续重复研究提升等级。',
              });
            } else if (unlockedTechDef?.isVictoryTech) {
              toast.success(`★ ${event.notice.techName}`, {
                description:
                  '恭喜完成主脑戴森球终极工程使命！全星系采集 2.5× 与物流机船运力 2.0× 已全面激活！',
              });
            } else if (event.notice.nextTechName) {
              toast.success(`科技研究完成：${event.notice.techName}`, {
                description: `已解锁全新建筑与配方，队列已自动切入下一项研究：${event.notice.nextTechName}。`,
              });
            } else {
              toast.success(`科技研究完成：${event.notice.techName}`, {
                description: '已解锁全新建筑与配方，可在科技树中选择下一项研究。',
              });
            }
          }
          break;
        case 'ENGINE_ERROR':
          runtime.setEngineError(event.message);
          toast.error('仿真引擎异常', { description: event.message });
          break;
        default:
          break;
      }
    });

    const unsubscribeDirty = engineClient.subscribePersistenceDirty(() => {
      if (
        disposed ||
        !hydratedRef.current ||
        useAuthStore.getState().visitorMode.active
      ) {
        return;
      }
      markWorkspaceDirtyAndSchedule({ triggerFastCloudSync: true });
    });

    const hydrateIntoEngine = async (
      payload: Parameters<ReturnType<typeof useGraphStore.getState>['hydrateFromSave']>[0],
      meta: { createdAt?: number; updatedAt?: number },
      speed: number,
    ): Promise<EngineStateSnapshot | null> => {
      engineClient.setLastKnownEngineState(payload.engineState ?? null);
      engineClient.withSuppressedGraphPatch(() => {
        useGraphStore.getState().hydrateFromSave(payload, meta);
      });
      useRuntimeStore.getState().resetRuntime();
      engineClient.send({
        type: 'INIT_SNAPSHOT',
        snapshot: useGraphStore.getState().toEngineSnapshot(),
        engineState: payload.engineState,
        speed,
        nowMs: Date.now(),
      });
      let baseline: EngineStateSnapshot | null = payload.engineState ?? null;
      if (!baseline) {
        baseline = await engineClient.requestSavePayload(1000);
      }
      if (!disposed) {
        seedObservedTelemetryRefs(baseline);
      }
      return baseline;
    };

    // Hydrate workspace: Cloud (/api/saves/me, with 1 transient retry) vs confirmed-newer local IndexedDB -> Fresh Starter Planet
    void (async () => {
      const speed = 1;
      let loadedFromCloud = false;
      let recoveredUnsyncedLocal = false;
      let cloudReachable = false;
      let cloudInvalidProtected = false;

      const fetchCloudWithRetry = async () => {
        try {
          return await fetchMySave();
        } catch {
          if (disposed) return undefined;
          await new Promise((resolve) => setTimeout(resolve, 1200));
          if (disposed) return undefined;
          return await fetchMySave();
        }
      };

      const localPromise = loadWorkspaceWithMetaFromIndexedDB().catch(() => ({
        parsed: null,
        syncMeta: null,
      }));

      try {
        const cloudRecord = await fetchCloudWithRetry();
        if (disposed) return;
        cloudReachable = true;

        if (cloudRecord && cloudRecord.envelope) {
          const parsed = migrateAndValidateEnvelope(cloudRecord.envelope);
          if (parsed.ok) {
            const localBundle = await localPromise;
            if (disposed) return;

            const preferLocal =
              localBundle.parsed !== null &&
              localBundle.parsed.ok &&
              shouldPreferLocalOverCloud({
                localEnvelope: localBundle.parsed.envelope,
                localMeta: localBundle.syncMeta,
                cloudUpdatedAt: cloudRecord.updatedAt,
              });

            if (preferLocal && localBundle.parsed && localBundle.parsed.ok) {
              await hydrateIntoEngine(
                localBundle.parsed.envelope.payload,
                {
                  createdAt: localBundle.parsed.envelope.createdAt,
                  updatedAt: localBundle.parsed.envelope.updatedAt,
                },
                speed,
              );
              if (disposed) return;
              loadedFromCloud = true;
              recoveredUnsyncedLocal = true;
              dirtyForCloudRef.current = true;
              bumpLocalDirtyGeneration();
              useAuthStore.getState().setCloudSyncStatus('syncing');
              toast.info('已恢复本地未同步的最新改动，正在补传云端');
            } else {
              const baseline = await hydrateIntoEngine(
                parsed.envelope.payload,
                {
                  createdAt: parsed.envelope.createdAt,
                  updatedAt: cloudRecord.updatedAt,
                },
                speed,
              );
              if (disposed) return;
              useAuthStore
                .getState()
                .setCloudSyncStatus('synced', cloudRecord.updatedAt);
              loadedFromCloud = true;
              if (baseline) {
                const payloadToCache = useGraphStore
                  .getState()
                  .toSavePayload(baseline);
                await saveWorkspaceToIndexedDB(
                  payloadToCache,
                  parsed.envelope.createdAt,
                  {
                    mode: 'synced',
                    cloudUpdatedAt: cloudRecord.updatedAt,
                  },
                ).catch(() => undefined);
              }
            }
          } else {
            // Cloud save exists but failed migration/validation -> NEVER clear local or overwrite cloud!
            cloudInvalidProtected = true;
            cloudOverwriteProtectedRef.current = true;
            useAuthStore.getState().setCloudSyncStatus('error');
            toast.error('云端存档版本或格式异常，已保护原云端数据未覆盖', {
              description: parsed.error,
            });
            const stored = await loadWorkspaceFromIndexedDB().catch(() => null);
            if (disposed) return;
            if (stored && stored.ok) {
              await hydrateIntoEngine(
                stored.envelope.payload,
                {
                  createdAt: stored.envelope.createdAt,
                  updatedAt: stored.envelope.updatedAt,
                },
                speed,
              );
            } else {
              engineClient.withSuppressedGraphPatch(() => {
                useGraphStore.getState().resetStarterPlanet();
              });
              useRuntimeStore.getState().resetRuntime();
              engineClient.send({
                type: 'INIT_SNAPSHOT',
                snapshot: useGraphStore.getState().toEngineSnapshot(),
                speed,
                nowMs: Date.now(),
              });
              const baseline = await engineClient.requestSavePayload(1000);
              if (!disposed) seedObservedTelemetryRefs(baseline);
            }
          }
        }
      } catch {
        // Cloud unreachable (e.g. network drop or server restarting during deploy)
        // Protect cloud save from ever being overwritten by an offline fallback or fresh planet!
        cloudOverwriteProtectedRef.current = true;
        useAuthStore.getState().setCloudSyncStatus('error');
        toast.warning('暂时无法连接云端存档服务，已暂停自动云端覆盖', {
          description: '当前已优先加载本地缓存；服务恢复后请刷新页面重新同步。',
        });
      }

      if (disposed) return;

      if (!loadedFromCloud && !cloudInvalidProtected) {
        try {
          const localBundle = await localPromise;
          const stored = localBundle.parsed;
          if (disposed) return;
          if (stored && stored.ok) {
            await hydrateIntoEngine(
              stored.envelope.payload,
              {
                createdAt: stored.envelope.createdAt,
                updatedAt: stored.envelope.updatedAt,
              },
              speed,
            );
          } else {
            engineClient.withSuppressedGraphPatch(() => {
              useGraphStore.getState().resetStarterPlanet();
            });
            useRuntimeStore.getState().resetRuntime();
            engineClient.send({
              type: 'INIT_SNAPSHOT',
              snapshot: useGraphStore.getState().toEngineSnapshot(),
              speed,
              nowMs: Date.now(),
            });
          }

          if (disposed) return;

          // Build baseline snapshot and persist/upload ONLY when engineState is non-null
          const engineState = await getFreshOrCachedEngineState(1000);
          if (disposed) return;
          seedObservedTelemetryRefs(engineState);

          if (engineState) {
            const graphState = useGraphStore.getState();
            const payload = graphState.toSavePayload(engineState);
            const envelope = createSaveEnvelope(payload, graphState.createdAt);
            if (cloudReachable || (stored && stored.ok)) {
              await saveWorkspaceToIndexedDB(payload, graphState.createdAt, {
                mode: 'dirty',
              }).catch(() => undefined);
            }
            if (disposed) return;
            if (cloudReachable && !cloudOverwriteProtectedRef.current) {
              const summary = computeSaveSummary(
                graphState.boards,
                graphState.graphs,
                useRuntimeStore.getState().global,
              );
              const genBefore = getLocalDirtyGeneration();
              await withCloudSyncLock(() => uploadMySave(envelope, summary))
                .then(async (saved) => {
                  if (disposed) return;
                  const hasNewerDirty = getLocalDirtyGeneration() !== genBefore;
                  await markCloudSyncConfirmed(
                    saved.updatedAt,
                    envelope.updatedAt,
                    hasNewerDirty,
                  );
                  useAuthStore
                    .getState()
                    .setCloudSyncStatus('synced', saved.updatedAt);
                  graphState.markSaved(saved.updatedAt);
                })
                .catch(() => {
                  if (!disposed) dirtyForCloudRef.current = true;
                });
            }
          } else if (cloudReachable && !cloudOverwriteProtectedRef.current) {
            dirtyForCloudRef.current = true;
          }
        } catch {
          if (disposed) return;
          engineClient.send({
            type: 'INIT_SNAPSHOT',
            snapshot: useGraphStore.getState().toEngineSnapshot(),
            speed,
            nowMs: Date.now(),
          });
          if (cloudReachable && !cloudOverwriteProtectedRef.current) {
            dirtyForCloudRef.current = true;
          }
        }
      }

      if (!disposed) {
        hydratedRef.current = true;
        if (recoveredUnsyncedLocal) {
          void flushToCloudAsync(1200);
        }
      }
    })();

    // Subscribe to graph topology revisions -> patch Worker & schedule debounced local + cloud save
    const unsubscribeGraph = useGraphStore.subscribe((state, prev) => {
      if (
        disposed ||
        !hydratedRef.current ||
        engineClient.isGraphPatchSuppressed()
      ) {
        return;
      }
      const revChanged = state.revision !== prev.revision;
      const boardChanged = state.activeBoardId !== prev.activeBoardId;
      if (revChanged || boardChanged) {
        const isVisitor = useAuthStore.getState().visitorMode.active;
        const needsWorkerPatch =
          boardChanged ||
          (revChanged && state.skipSimPatchRevision !== state.revision);

        if (needsWorkerPatch) {
          const snapshot = state.toEngineSnapshot();
          engineClient.send({
            type: 'PATCH_GRAPH',
            activeBoardId: snapshot.activeBoardId,
            boards: snapshot.boards,
            boardStarSystems: snapshot.boardStarSystems,
            nodes: snapshot.nodes,
            edges: snapshot.edges,
            refundRemovedNodes: !isVisitor,
          });
        }

        if (revChanged && !isVisitor) {
          markWorkspaceDirtyAndSchedule({ triggerFastCloudSync: true });
        }
      }
    });

    // Subscribe to simulation speed preference -> push SET_SPEED to Worker
    const unsubscribePrefs = usePreferencesStore.subscribe((state, prev) => {
      if (disposed) return;
      if (state.simulationSpeed !== prev.simulationSpeed) {
        engineClient.send({
          type: 'SET_SPEED',
          speed: state.simulationSpeed,
        });
      }
    });

    async function flushToCloudAsync(timeoutMs = 1200): Promise<void> {
      if (
        disposed ||
        !hydratedRef.current ||
        cloudOverwriteProtectedRef.current
      ) {
        return;
      }
      const auth = useAuthStore.getState();
      if (auth.visitorMode.active || auth.status !== 'authenticated') return;

      await withCloudSyncLock(async () => {
        if (
          disposed ||
          !hydratedRef.current ||
          cloudOverwriteProtectedRef.current
        ) {
          return;
        }
        const currentAuth = useAuthStore.getState();
        if (
          currentAuth.visitorMode.active ||
          currentAuth.status !== 'authenticated'
        ) {
          return;
        }

        const genBefore = getLocalDirtyGeneration();
        dirtyForCloudRef.current = false;
        currentAuth.setCloudSyncStatus('syncing');

        try {
          const engineState = await getFreshOrCachedEngineState(timeoutMs);
          if (disposed || useAuthStore.getState().visitorMode.active) return;
          if (!engineState) {
            dirtyForCloudRef.current = true;
            useAuthStore.getState().setCloudSyncStatus('error');
            return;
          }
          const graphState = useGraphStore.getState();
          const global = useRuntimeStore.getState().global;
          const payload = graphState.toSavePayload(engineState);
          const envelope = createSaveEnvelope(payload, graphState.createdAt);
          const summary = computeSaveSummary(
            graphState.boards,
            graphState.graphs,
            global,
          );
          await saveWorkspaceToIndexedDB(payload, graphState.createdAt, {
            mode: 'dirty',
          }).catch(() => undefined);
          const saved = await uploadMySave(envelope, summary);
          if (disposed) return;
          const hasNewerDirty = getLocalDirtyGeneration() !== genBefore;
          await markCloudSyncConfirmed(
            saved.updatedAt,
            envelope.updatedAt,
            hasNewerDirty,
          );
          graphState.markSaved(saved.updatedAt);
          if (hasNewerDirty) {
            dirtyForCloudRef.current = true;
            useAuthStore.getState().setCloudSyncStatus('synced', saved.updatedAt);
            scheduleCloudEditSync();
          } else {
            useAuthStore.getState().setCloudSyncStatus('synced', saved.updatedAt);
          }
        } catch {
          if (!disposed) {
            dirtyForCloudRef.current = true;
            useAuthStore.getState().setCloudSyncStatus('error');
            cloudErrorRetrySaver.schedule(() => {
              if (
                disposed ||
                !hydratedRef.current ||
                !dirtyForCloudRef.current ||
                cloudOverwriteProtectedRef.current
              ) {
                return;
              }
              void flushToCloudAsync(1200);
            });
          }
        }
      });
    }

    // 30s periodic save-slot auto-save (auto-creates a save slot if none exists yet)
    const cloudTimer = setInterval(() => {
      if (
        disposed ||
        !hydratedRef.current ||
        cloudOverwriteProtectedRef.current
      ) {
        return;
      }
      const auth = useAuthStore.getState();
      if (auth.visitorMode.active || auth.status !== 'authenticated') return;

      const needsAutoSave =
        dirtyForSlotRef.current ||
        dirtyForCloudRef.current ||
        auth.activeSaveSlotId === null ||
        usePreferencesStore.getState().simulationSpeed > 0;
      if (!needsAutoSave) return;

      dirtyForSlotRef.current = false;
      dirtyForCloudRef.current = false;
      void saveActiveCloudSlotNow(true).then((savedSlot) => {
        if (!savedSlot && !disposed) {
          dirtyForSlotRef.current = true;
          dirtyForCloudRef.current = true;
        }
      });
    }, CLOUD_SYNC_INTERVAL_MS);

    // Periodic running autosave (18s) to capture continuous production / matrix / dyson progress
    const runningAutosaveTimer = setInterval(() => {
      if (
        disposed ||
        !hydratedRef.current ||
        useAuthStore.getState().visitorMode.active ||
        usePreferencesStore.getState().simulationSpeed <= 0
      ) {
        return;
      }
      void (async () => {
        const engineState = await getFreshOrCachedEngineState(1000);
        if (
          disposed ||
          !engineState ||
          useAuthStore.getState().visitorMode.active
        ) {
          return;
        }
        const graphState = useGraphStore.getState();
        const payload = graphState.toSavePayload(engineState);
        await saveWorkspaceToIndexedDB(payload, graphState.createdAt).catch(
          () => undefined,
        );
        if (!disposed && !cloudOverwriteProtectedRef.current) {
          dirtyForCloudRef.current = true;
        }
      })();
    }, RUNNING_AUTOSAVE_INTERVAL_MS);

    // Refresh cached EngineStateSnapshot periodically so tab-close flush has fresh data
    const cacheTimer = setInterval(() => {
      if (
        disposed ||
        !hydratedRef.current ||
        useAuthStore.getState().visitorMode.active
      ) {
        return;
      }
      void engineClient.requestSavePayload(800);
    }, SNAPSHOT_CACHE_INTERVAL_MS);

    // Flush via regular async PUT (no 64KiB keepalive cap) when tab becomes hidden
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'hidden') return;
      if (
        disposed ||
        !hydratedRef.current ||
        cloudOverwriteProtectedRef.current
      ) {
        return;
      }
      const auth = useAuthStore.getState();
      if (auth.visitorMode.active || auth.status !== 'authenticated') return;
      void flushToCloudAsync(1000);
    };

    // Halt production immediately and flush final snapshot when the browser tab closes
    let unloadHandled = false;
    const handleTabClose = () => {
      if (unloadHandled) return;
      unloadHandled = true;

      engineClient.send({ type: 'SET_SPEED', speed: 0 });

      const auth = useAuthStore.getState();
      if (
        hydratedRef.current &&
        !cloudOverwriteProtectedRef.current &&
        !auth.visitorMode.active &&
        auth.status === 'authenticated'
      ) {
        const cached = engineClient.getLastKnownEngineState();
        // NEVER overwrite cloud or local storage when valid engineState is unavailable
        if (cached) {
          const graphState = useGraphStore.getState();
          const global = useRuntimeStore.getState().global;
          const engineState: EngineStateSnapshot = {
            ...cached,
            savedAtMs: Date.now(),
          };
          const payload = graphState.toSavePayload(engineState);
          const envelope = createSaveEnvelope(payload, graphState.createdAt);
          const summary = computeSaveSummary(
            graphState.boards,
            graphState.graphs,
            global,
          );
          uploadMySaveKeepalive(envelope, summary);
          void saveWorkspaceToIndexedDB(payload, graphState.createdAt, {
            mode: 'dirty',
          }).catch(() => undefined);
        }
      }

      engineClient.dispose();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handleTabClose);
    window.addEventListener('beforeunload', handleTabClose);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handleTabClose);
      window.removeEventListener('beforeunload', handleTabClose);
      clearInterval(runningAutosaveTimer);
      clearInterval(cacheTimer);
      clearInterval(cloudTimer);
      debouncedLocalSaver.cancel();
      debouncedCloudSaver.cancel();
      cloudErrorRetrySaver.cancel();
      unsubscribeDirty();
      unsubscribeGraph();
      unsubscribePrefs();
      unsubscribeWorker();
      engineClient.dispose();
      useRuntimeStore.getState().setWorkerConnected(false);
    };
  }, [activeUserId]);
}
