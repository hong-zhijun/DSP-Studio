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
import {
  clearWorkspaceFromIndexedDB,
  createDebouncedSaver,
  createSaveEnvelope,
  loadWorkspaceFromIndexedDB,
  migrateAndValidateEnvelope,
  saveWorkspaceToIndexedDB,
} from '@/services/persistence';
import {
  computeSaveSummary,
  useAuthStore,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';

const CLOUD_SYNC_INTERVAL_MS = 30_000;
const SNAPSHOT_CACHE_INTERVAL_MS = 5_000;

/**
 * Coordinates lifecycle between Web Worker simulation engine,
 * Zustand stores (graph / runtime / preferences / auth),
 * debounced IndexedDB cache, and 30s throttled cloud snapshot sync.
 */
export function useEngineSync(): void {
  const hydratedRef = useRef(false);
  const dirtyForCloudRef = useRef(false);
  const lastCloudTechCountRef = useRef(1);
  const lastCloudSailsRef = useRef(0);
  const lastSyncedTechKeyRef = useRef('');
  const latestEngineStateRef = useRef<EngineStateSnapshot | null>(null);

  useEffect(() => {
    engineClient.start();
    const debouncedSaver = createDebouncedSaver(900);

    const syncUnlockedPlanetsForTechs = (unlockedTechIds: readonly TechId[]) => {
      if (useAuthStore.getState().visitorMode.active) {
        lastSyncedTechKeyRef.current = '';
        return;
      }
      const addedBoardIds = useGraphStore
        .getState()
        .syncUnlockedPlanets(unlockedTechIds);
      if (addedBoardIds.length > 0) {
        dirtyForCloudRef.current = true;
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
            const techIds = event.telemetry.global.unlockedTechIds;
            const techKey = techIds.join(',');
            if (techKey !== lastSyncedTechKeyRef.current) {
              lastSyncedTechKeyRef.current = techKey;
              syncUnlockedPlanetsForTechs(techIds);
            }
            if (
              techIds.length !== lastCloudTechCountRef.current ||
              Math.abs(
                event.telemetry.global.dysonSolarSails -
                  lastCloudSailsRef.current,
              ) >= 5
            ) {
              dirtyForCloudRef.current = true;
            }
          }
          break;
        }
        case 'TECH_UNLOCKED':
          if (!useAuthStore.getState().visitorMode.active) {
            dirtyForCloudRef.current = true;
            const currentUnlocked = useRuntimeStore.getState().global.unlockedTechIds;
            const merged = currentUnlocked.includes(event.notice.techId)
              ? currentUnlocked
              : [...currentUnlocked, event.notice.techId];
            lastSyncedTechKeyRef.current = merged.join(',');
            syncUnlockedPlanetsForTechs(merged);
            const unlockedTechDef = TECH_BY_ID[event.notice.techId];
            if (unlockedTechDef?.isVictoryTech) {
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

    // Hydrate workspace: Cloud (/api/saves/me) -> (Offline only: IndexedDB) -> Fresh Starter Planet
    void (async () => {
      const speed = 1;
      let loadedFromCloud = false;
      let cloudReachable = false;

      try {
        const cloudRecord = await fetchMySave();
        cloudReachable = true;
        if (cloudRecord && cloudRecord.envelope) {
          const parsed = migrateAndValidateEnvelope(cloudRecord.envelope);
          if (parsed.ok) {
            useGraphStore.getState().hydrateFromSave(parsed.envelope.payload, {
              createdAt: parsed.envelope.createdAt,
              updatedAt: cloudRecord.updatedAt,
            });
            engineClient.send({
              type: 'INIT_SNAPSHOT',
              snapshot: useGraphStore.getState().toEngineSnapshot(),
              engineState: parsed.envelope.payload.engineState,
              speed,
              nowMs: Date.now(),
            });
            useAuthStore
              .getState()
              .setCloudSyncStatus('synced', cloudRecord.updatedAt);
            lastCloudTechCountRef.current =
              parsed.envelope.payload.engineState?.unlockedTechIds?.length ?? 1;
            lastCloudSailsRef.current =
              parsed.envelope.payload.engineState?.solarSails ?? 0;
            loadedFromCloud = true;
            await saveWorkspaceToIndexedDB(
              parsed.envelope.payload,
              parsed.envelope.createdAt,
            ).catch(() => undefined);
          }
        }
      } catch {
        // Cloud unreachable or offline -> fall back to local IndexedDB
      }

      if (!loadedFromCloud) {
        try {
          // If the server explicitly responded with { save: null } (e.g. new account or
          // DB reset migration), clear stale local IndexedDB and regenerate a fresh planet
          // instead of re-uploading an outdated local cache back to the server.
          if (cloudReachable) {
            await clearWorkspaceFromIndexedDB().catch(() => undefined);
            useGraphStore.getState().resetStarterPlanet();
            engineClient.send({
              type: 'INIT_SNAPSHOT',
              snapshot: useGraphStore.getState().toEngineSnapshot(),
              speed,
              nowMs: Date.now(),
            });
          } else {
            const stored = await loadWorkspaceFromIndexedDB();
            if (stored && stored.ok) {
              useGraphStore.getState().hydrateFromSave(stored.envelope.payload, {
                createdAt: stored.envelope.createdAt,
                updatedAt: stored.envelope.updatedAt,
              });
              engineClient.send({
                type: 'INIT_SNAPSHOT',
                snapshot: useGraphStore.getState().toEngineSnapshot(),
                engineState: stored.envelope.payload.engineState,
                speed,
                nowMs: Date.now(),
              });
            } else {
              useGraphStore.getState().resetStarterPlanet();
              engineClient.send({
                type: 'INIT_SNAPSHOT',
                snapshot: useGraphStore.getState().toEngineSnapshot(),
                speed,
                nowMs: Date.now(),
              });
            }
          }

          // New or reset account without cloud save -> persist & upload fresh starter planet snapshot
          const graphState = useGraphStore.getState();
          const engineState = await engineClient.requestSavePayload(1000);
          if (engineState) latestEngineStateRef.current = engineState;
          const payload = graphState.toSavePayload(engineState ?? undefined);
          const envelope = createSaveEnvelope(payload, graphState.createdAt);
          await saveWorkspaceToIndexedDB(payload, graphState.createdAt).catch(
            () => undefined,
          );
          const summary = computeSaveSummary(
            graphState.boards,
            graphState.graphs,
            useRuntimeStore.getState().global,
          );
          await uploadMySave(envelope, summary)
            .then((saved) => {
              useAuthStore.getState().setCloudSyncStatus('synced', saved.updatedAt);
              graphState.markSaved(saved.updatedAt);
            })
            .catch(() => undefined);
        } catch {
          engineClient.send({
            type: 'INIT_SNAPSHOT',
            snapshot: useGraphStore.getState().toEngineSnapshot(),
            speed,
            nowMs: Date.now(),
          });
        }
      }

      hydratedRef.current = true;
    })();

    // Subscribe to graph topology revisions -> patch Worker & schedule debounced IndexedDB save
    const unsubscribeGraph = useGraphStore.subscribe((state, prev) => {
      if (!hydratedRef.current) return;
      if (
        state.revision !== prev.revision ||
        state.activeBoardId !== prev.activeBoardId
      ) {
        const snapshot = state.toEngineSnapshot();
        engineClient.send({
          type: 'PATCH_GRAPH',
          activeBoardId: snapshot.activeBoardId,
          boards: snapshot.boards,
          nodes: snapshot.nodes,
          edges: snapshot.edges,
        });

        const isVisitor = useAuthStore.getState().visitorMode.active;
        if (state.revision !== prev.revision && !isVisitor) {
          dirtyForCloudRef.current = true;
          debouncedSaver.schedule(async () => {
            if (useAuthStore.getState().visitorMode.active) return;
            try {
              const engineState = await engineClient.requestSavePayload(1000);
              if (engineState) latestEngineStateRef.current = engineState;
              const currentGraph = useGraphStore.getState();
              const payload = currentGraph.toSavePayload(
                engineState ?? undefined,
              );
              const envelope = await saveWorkspaceToIndexedDB(
                payload,
                currentGraph.createdAt,
              );
              currentGraph.markSaved(envelope.updatedAt);
            } catch {
              // Silent fallback
            }
          });
        }
      }
    });

    // Subscribe to simulation speed preference -> push SET_SPEED to Worker
    const unsubscribePrefs = usePreferencesStore.subscribe((state, prev) => {
      if (state.simulationSpeed !== prev.simulationSpeed) {
        engineClient.send({
          type: 'SET_SPEED',
          speed: state.simulationSpeed,
        });
      }
    });

    // 30s throttled cloud snapshot auto-sync
    const cloudTimer = setInterval(() => {
      if (!hydratedRef.current || !dirtyForCloudRef.current) return;
      const auth = useAuthStore.getState();
      if (auth.visitorMode.active || auth.status !== 'authenticated') return;

      dirtyForCloudRef.current = false;
      auth.setCloudSyncStatus('syncing');

      void (async () => {
        try {
          const engineState = await engineClient.requestSavePayload(1200);
          if (engineState) latestEngineStateRef.current = engineState;
          if (useAuthStore.getState().visitorMode.active) return;
          const graphState = useGraphStore.getState();
          const global = useRuntimeStore.getState().global;
          const payload = graphState.toSavePayload(engineState ?? undefined);
          const envelope = createSaveEnvelope(payload, graphState.createdAt);
          const summary = computeSaveSummary(
            graphState.boards,
            graphState.graphs,
            global,
          );
          const saved = await uploadMySave(envelope, summary);
          graphState.markSaved(saved.updatedAt);
          useAuthStore.getState().setCloudSyncStatus('synced', saved.updatedAt);
          lastCloudTechCountRef.current = global.unlockedTechIds.length;
          lastCloudSailsRef.current = global.dysonSolarSails;
        } catch {
          dirtyForCloudRef.current = true;
          useAuthStore.getState().setCloudSyncStatus('error');
        }
      })();
    }, CLOUD_SYNC_INTERVAL_MS);

    // Refresh cached EngineStateSnapshot periodically so tab-close flush has fresh data
    const cacheTimer = setInterval(() => {
      if (!hydratedRef.current || useAuthStore.getState().visitorMode.active) return;
      void engineClient.requestSavePayload(800).then((state) => {
        if (state) latestEngineStateRef.current = state;
      });
    }, SNAPSHOT_CACHE_INTERVAL_MS);

    // Halt production immediately and flush final snapshot when the browser tab closes
    let unloadHandled = false;
    const handleTabClose = () => {
      if (unloadHandled) return;
      unloadHandled = true;

      engineClient.send({ type: 'SET_SPEED', speed: 0 });

      const auth = useAuthStore.getState();
      if (
        hydratedRef.current &&
        !auth.visitorMode.active &&
        auth.status === 'authenticated'
      ) {
        const graphState = useGraphStore.getState();
        const global = useRuntimeStore.getState().global;
        const cached = latestEngineStateRef.current;
        const engineState: EngineStateSnapshot | undefined = cached
          ? {
              ...cached,
              savedAtMs: Date.now(),
            }
          : undefined;
        const payload = graphState.toSavePayload(engineState);
        const envelope = createSaveEnvelope(payload, graphState.createdAt);
        const summary = computeSaveSummary(
          graphState.boards,
          graphState.graphs,
          global,
        );
        uploadMySaveKeepalive(envelope, summary);
        void saveWorkspaceToIndexedDB(payload, graphState.createdAt).catch(
          () => undefined,
        );
      }

      engineClient.dispose();
    };

    window.addEventListener('pagehide', handleTabClose);
    window.addEventListener('beforeunload', handleTabClose);

    return () => {
      window.removeEventListener('pagehide', handleTabClose);
      window.removeEventListener('beforeunload', handleTabClose);
      clearInterval(cacheTimer);
      clearInterval(cloudTimer);
      debouncedSaver.cancel();
      unsubscribeGraph();
      unsubscribePrefs();
      unsubscribeWorker();
      engineClient.dispose();
      useRuntimeStore.getState().setWorkerConnected(false);
    };
  }, []);
}
