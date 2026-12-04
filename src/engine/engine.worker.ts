/**
 * Dedicated Web Worker entry for DSP-Studio simulation engine.
 * STRICT RULE: Zero imports from React, @xyflow/react, window, or document.
 */

import { FixedTimestepEngine } from './loop';
import type { EngineCommand, EngineEvent } from './protocol';

const TICK_RATE_HZ = 60;
const TELEMETRY_INTERVAL_MS = 50; // 20Hz throttled telemetry push to UI store

const engine = new FixedTimestepEngine({ tickRateHz: TICK_RATE_HZ });

let lastFrameMs = performance.now();
let lastTelemetryMs = 0;

function emit(event: EngineEvent): void {
  self.postMessage(event);
}

function flushTechNotices(): void {
  const notices = engine.drainTechUnlockNotices();
  for (const notice of notices) {
    emit({ type: 'TECH_UNLOCKED', notice });
  }
}

function handleCommand(cmd: EngineCommand): void {
  try {
    switch (cmd.type) {
      case 'INIT_SNAPSHOT': {
        engine.initFromSnapshot(
          cmd.snapshot,
          cmd.engineState,
          cmd.speed,
          cmd.nowMs ?? Date.now(),
        );
        flushTechNotices();
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'PATCH_GRAPH': {
        engine.patchGraph(cmd.activeBoardId, cmd.nodes, cmd.edges, cmd.boards);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'SET_SPEED': {
        engine.setSpeed(cmd.speed);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'SET_ACTIVE_TECH': {
        engine.setActiveTech(cmd.techId);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'ENQUEUE_TECH': {
        engine.enqueueTech(cmd.techId, cmd.mode);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'REMOVE_TECH_FROM_QUEUE': {
        engine.removeTechFromQueue(cmd.techId);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'REORDER_RESEARCH_QUEUE': {
        engine.reorderResearchQueue(cmd.techId, cmd.direction);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'CLEAR_RESEARCH_QUEUE': {
        engine.clearResearchQueue();
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'ADJUST_MATERIALS': {
        engine.adjustMaterials(cmd.deltas);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'HAND_MINE': {
        engine.handMine(cmd.itemId, cmd.amount);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'ENQUEUE_CRAFT': {
        engine.enqueueCraft(cmd.recipeId, cmd.count);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'CANCEL_CRAFT': {
        engine.cancelCraft(cmd.jobId);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'TRANSFER_STORAGE_TO_BACKPACK': {
        engine.transferStorageToBackpack(cmd.nodeId, cmd.itemId, cmd.amount);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'TRANSFER_BACKPACK_TO_STORAGE': {
        engine.transferBackpackToStorage(cmd.nodeId, cmd.itemId, cmd.amount);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'DISCARD_BACKPACK_ITEM': {
        engine.discardBackpackItem(cmd.itemId, cmd.amount);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'SET_LOGISTICS_VEHICLES': {
        engine.setLogisticsVehicles(cmd.nodeId, cmd.kind, cmd.delta);
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'STEP_OFFLINE': {
        engine.settleOfflineDelta(cmd.elapsedMs);
        flushTechNotices();
        emit({
          type: 'TICK_TELEMETRY',
          telemetry: engine.getTelemetrySnapshot(),
        });
        break;
      }
      case 'REQUEST_SAVE_PAYLOAD': {
        emit({
          type: 'SAVE_PAYLOAD_READY',
          requestId: cmd.requestId,
          payload: engine.exportStateSnapshot(Date.now()),
        });
        break;
      }
      case 'PING': {
        emit({
          type: 'PONG',
          sentAtMs: cmd.sentAtMs,
          workerNowMs: Date.now(),
        });
        break;
      }
    }
  } catch (err) {
    emit({
      type: 'ENGINE_ERROR',
      code: 'COMMAND_FAILED',
      message: err instanceof Error ? err.message : String(err),
      recoverable: true,
    });
  }
}

self.onmessage = (event: MessageEvent<EngineCommand>) => {
  handleCommand(event.data);
};

// Fixed-rate worker scheduler (no offline catch-up on timer/suspension gaps)
setInterval(() => {
  const now = performance.now();
  const deltaMs = now - lastFrameMs;
  lastFrameMs = now;

  engine.advanceRealTime(deltaMs, () => performance.now());

  flushTechNotices();

  if (now - lastTelemetryMs >= TELEMETRY_INTERVAL_MS) {
    lastTelemetryMs = now;
    emit({
      type: 'TICK_TELEMETRY',
      telemetry: engine.getTelemetrySnapshot(),
    });
  }
}, Math.round(1000 / TICK_RATE_HZ));

emit({
  type: 'WORKER_READY',
  tickRateHz: TICK_RATE_HZ,
  timestampMs: Date.now(),
});
