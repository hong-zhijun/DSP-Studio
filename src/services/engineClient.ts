import type {
  EngineCommand,
  EngineEvent,
  EngineStateSnapshot,
} from '@/engine/protocol';

export type EngineEventListener = (event: EngineEvent) => void;
export type PersistenceDirtyListener = () => void;

interface PendingSaveRequest {
  resolve: (payload: EngineStateSnapshot | null) => void;
  timer: ReturnType<typeof setTimeout>;
  epoch: number;
}

const MUTATING_ENGINE_COMMANDS = new Set<EngineCommand['type']>([
  'SET_ACTIVE_TECH',
  'ENQUEUE_TECH',
  'REMOVE_TECH_FROM_QUEUE',
  'REORDER_RESEARCH_QUEUE',
  'CLEAR_RESEARCH_QUEUE',
  'ADJUST_MATERIALS',
  'HAND_MINE',
  'ENQUEUE_CRAFT',
  'CANCEL_CRAFT',
  'TRANSFER_STORAGE_TO_BACKPACK',
  'TRANSFER_BACKPACK_TO_STORAGE',
  'EXTRACT_EDGE_TO_BACKPACK',
  'DISCARD_BACKPACK_ITEM',
  'SET_LOGISTICS_VEHICLES',
  'SET_BACKPACK_QUOTA',
  'UPDATE_DYSON_CONFIG',
]);

export class EngineWorkerClient {
  private worker: Worker | null = null;
  private listeners = new Set<EngineEventListener>();
  private persistenceDirtyListeners = new Set<PersistenceDirtyListener>();
  private pendingSaveRequests = new Map<string, PendingSaveRequest>();
  private currentEpoch = 0;
  private lastKnownEngineState: EngineStateSnapshot | null = null;
  private lastKnownEngineStateEpoch = 0;
  private suppressGraphPatchCount = 0;

  getCurrentEpoch(): number {
    return this.currentEpoch;
  }

  setLastKnownEngineState(
    state: EngineStateSnapshot | null,
    epoch: number = this.currentEpoch,
  ): void {
    this.lastKnownEngineState = state;
    this.lastKnownEngineStateEpoch = state ? epoch : 0;
  }

  getLastKnownEngineState(): EngineStateSnapshot | null {
    if (!this.lastKnownEngineState) return null;
    if (this.lastKnownEngineStateEpoch !== this.currentEpoch) {
      return null;
    }
    return this.lastKnownEngineState;
  }

  isGraphPatchSuppressed(): boolean {
    return this.suppressGraphPatchCount > 0;
  }

  withSuppressedGraphPatch<T>(fn: () => T): T {
    this.suppressGraphPatchCount += 1;
    try {
      return fn();
    } finally {
      this.suppressGraphPatchCount = Math.max(
        0,
        this.suppressGraphPatchCount - 1,
      );
    }
  }

  subscribePersistenceDirty(listener: PersistenceDirtyListener): () => void {
    this.persistenceDirtyListeners.add(listener);
    return () => {
      this.persistenceDirtyListeners.delete(listener);
    };
  }

  markPersistenceDirty(): void {
    for (const listener of this.persistenceDirtyListeners) {
      listener();
    }
  }

  private flushStaleSaveRequests(minEpoch: number): void {
    for (const [requestId, pending] of this.pendingSaveRequests.entries()) {
      if (pending.epoch < minEpoch) {
        this.pendingSaveRequests.delete(requestId);
        clearTimeout(pending.timer);
        pending.resolve(null);
      }
    }
  }

  start(): void {
    if (this.worker) return;
    this.worker = new Worker(
      new URL('../engine/engine.worker.ts', import.meta.url),
      {
        type: 'module',
      },
    );

    this.worker.onmessage = (event: MessageEvent<EngineEvent>) => {
      const msg = event.data;

      if (
        (msg.type === 'TICK_TELEMETRY' ||
          msg.type === 'TECH_UNLOCKED' ||
          msg.type === 'SAVE_PAYLOAD_READY') &&
        msg.epoch !== undefined &&
        msg.epoch !== this.currentEpoch
      ) {
        if (msg.type === 'SAVE_PAYLOAD_READY') {
          const stalePending = this.pendingSaveRequests.get(msg.requestId);
          if (stalePending) {
            this.pendingSaveRequests.delete(msg.requestId);
            clearTimeout(stalePending.timer);
            stalePending.resolve(null);
          }
        }
        return;
      }

      if (msg.type === 'SAVE_PAYLOAD_READY') {
        this.lastKnownEngineState = msg.payload;
        this.lastKnownEngineStateEpoch = this.currentEpoch;
        const pending = this.pendingSaveRequests.get(msg.requestId);
        if (pending) {
          this.pendingSaveRequests.delete(msg.requestId);
          clearTimeout(pending.timer);
          pending.resolve(msg.payload);
        }
      }
      for (const listener of this.listeners) {
        listener(msg);
      }
    };

    this.worker.onerror = (error) => {
      const errEvent: EngineEvent = {
        type: 'ENGINE_ERROR',
        code: 'WORKER_RUNTIME_ERROR',
        message: error.message || 'Simulation worker encountered an error.',
        recoverable: true,
      };
      for (const listener of this.listeners) {
        listener(errEvent);
      }
    };
  }

  send(command: EngineCommand): void {
    if (command.type === 'INIT_SNAPSHOT') {
      let epoch: number;
      if (command.epoch !== undefined) {
        this.currentEpoch = Math.max(this.currentEpoch, command.epoch);
        epoch = command.epoch;
      } else {
        this.currentEpoch += 1;
        epoch = this.currentEpoch;
      }
      this.flushStaleSaveRequests(epoch);
      this.lastKnownEngineState = command.engineState ?? null;
      this.lastKnownEngineStateEpoch = command.engineState ? epoch : 0;
      this.worker?.postMessage({ ...command, epoch });
      return;
    }

    if (command.type === 'PATCH_GRAPH') {
      const epoch = command.epoch ?? this.currentEpoch;
      this.worker?.postMessage({ ...command, epoch });
      return;
    }

    this.worker?.postMessage(command);

    if (MUTATING_ENGINE_COMMANDS.has(command.type)) {
      this.markPersistenceDirty();
    }
  }

  subscribe(listener: EngineEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  requestSavePayload(timeoutMs = 1500): Promise<EngineStateSnapshot | null> {
    if (!this.worker) return Promise.resolve(null);
    const requestId = `save_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const epoch = this.currentEpoch;

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const pending = this.pendingSaveRequests.get(requestId);
        if (pending) {
          this.pendingSaveRequests.delete(requestId);
          pending.resolve(null);
        }
      }, timeoutMs);

      this.pendingSaveRequests.set(requestId, {
        resolve,
        timer,
        epoch,
      });

      this.send({ type: 'REQUEST_SAVE_PAYLOAD', requestId });
    });
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const pending of this.pendingSaveRequests.values()) {
      clearTimeout(pending.timer);
      pending.resolve(null);
    }
    this.pendingSaveRequests.clear();
    this.listeners.clear();
    this.persistenceDirtyListeners.clear();
    this.lastKnownEngineState = null;
    this.lastKnownEngineStateEpoch = 0;
  }
}

export const engineClient = new EngineWorkerClient();
