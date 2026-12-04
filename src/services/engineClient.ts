import type {
  EngineCommand,
  EngineEvent,
  EngineStateSnapshot,
} from '@/engine/protocol';

export type EngineEventListener = (event: EngineEvent) => void;

export class EngineWorkerClient {
  private worker: Worker | null = null;
  private listeners = new Set<EngineEventListener>();
  private pendingSaveRequests = new Map<
    string,
    (payload: EngineStateSnapshot) => void
  >();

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
      if (msg.type === 'SAVE_PAYLOAD_READY') {
        const resolver = this.pendingSaveRequests.get(msg.requestId);
        if (resolver) {
          this.pendingSaveRequests.delete(msg.requestId);
          resolver(msg.payload);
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
    this.worker?.postMessage(command);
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

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.pendingSaveRequests.has(requestId)) {
          this.pendingSaveRequests.delete(requestId);
          resolve(null);
        }
      }, timeoutMs);

      this.pendingSaveRequests.set(requestId, (payload) => {
        clearTimeout(timer);
        resolve(payload);
      });

      this.send({ type: 'REQUEST_SAVE_PAYLOAD', requestId });
    });
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.pendingSaveRequests.clear();
    this.listeners.clear();
  }
}

export const engineClient = new EngineWorkerClient();
