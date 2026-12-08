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
let currentEpoch = 0;

function emit(event: EngineEvent): void {
  self.postMessage(event);
}

function emitTelemetry(): void {
  emit({
    type: 'TICK_TELEMETRY',
    telemetry: engine.getTelemetrySnapshot(),
    epoch: currentEpoch,
  });
}

function flushTechNotices(): void {
  const notices = engine.drainTechUnlockNotices();
  for (const notice of notices) {
    emit({ type: 'TECH_UNLOCKED', notice, epoch: currentEpoch });
  }
}

function handleCommand(cmd: EngineCommand): void {
  try {
    switch (cmd.type) {
      case 'INIT_SNAPSHOT': {
        if (typeof cmd.epoch === 'number' && Number.isFinite(cmd.epoch)) {
          currentEpoch = cmd.epoch;
        }
        engine.initFromSnapshot(
          cmd.snapshot,
          cmd.engineState,
          cmd.speed,
          cmd.nowMs ?? Date.now(),
        );
        flushTechNotices();
        emitTelemetry();
        break;
      }
      case 'PATCH_GRAPH': {
        if (typeof cmd.epoch === 'number' && cmd.epoch < currentEpoch) {
          break;
        }
        engine.patchGraph(
          cmd.activeBoardId,
          cmd.nodes,
          cmd.edges,
          cmd.boards,
          cmd.refundRemovedNodes === true,
          cmd.boardStarSystems,
        );
        emitTelemetry();
        break;
      }
      case 'SET_SPEED': {
        engine.setSpeed(cmd.speed);
        emitTelemetry();
        break;
      }
      case 'SET_ACTIVE_TECH': {
        engine.setActiveTech(cmd.techId);
        emitTelemetry();
        break;
      }
      case 'ENQUEUE_TECH': {
        engine.enqueueTech(cmd.techId, cmd.mode);
        emitTelemetry();
        break;
      }
      case 'REMOVE_TECH_FROM_QUEUE': {
        engine.removeTechFromQueue(cmd.techId);
        emitTelemetry();
        break;
      }
      case 'REORDER_RESEARCH_QUEUE': {
        engine.reorderResearchQueue(cmd.techId, cmd.direction);
        emitTelemetry();
        break;
      }
      case 'CLEAR_RESEARCH_QUEUE': {
        engine.clearResearchQueue();
        emitTelemetry();
        break;
      }
      case 'ADJUST_MATERIALS': {
        engine.adjustMaterials(cmd.deltas);
        emitTelemetry();
        break;
      }
      case 'HAND_MINE': {
        engine.handMine(cmd.itemId, cmd.amount);
        emitTelemetry();
        break;
      }
      case 'ENQUEUE_CRAFT': {
        engine.enqueueCraft(cmd.recipeId, cmd.count);
        emitTelemetry();
        break;
      }
      case 'CANCEL_CRAFT': {
        engine.cancelCraft(cmd.jobId);
        emitTelemetry();
        break;
      }
      case 'TRANSFER_STORAGE_TO_BACKPACK': {
        engine.transferStorageToBackpack(cmd.nodeId, cmd.itemId, cmd.amount);
        emitTelemetry();
        break;
      }
      case 'TRANSFER_BACKPACK_TO_STORAGE': {
        engine.transferBackpackToStorage(cmd.nodeId, cmd.itemId, cmd.amount);
        emitTelemetry();
        break;
      }
      case 'EXTRACT_EDGE_TO_BACKPACK': {
        engine.extractEdgeToBackpack(cmd.edgeId);
        emitTelemetry();
        break;
      }
      case 'DISCARD_BACKPACK_ITEM': {
        engine.discardBackpackItem(cmd.itemId, cmd.amount);
        emitTelemetry();
        break;
      }
      case 'SET_LOGISTICS_VEHICLES': {
        engine.setLogisticsVehicles(cmd.nodeId, cmd.kind, cmd.delta);
        emitTelemetry();
        break;
      }
      case 'SET_BACKPACK_QUOTA': {
        engine.setBackpackQuota(cmd.itemId, cmd.quota);
        emitTelemetry();
        break;
      }
      case 'UPDATE_DYSON_CONFIG': {
        engine.updateDysonConfig(
          cmd.layers,
          cmd.luminosityMultiplier,
          cmd.starSystem,
        );
        emitTelemetry();
        break;
      }
      case 'STEP_OFFLINE': {
        engine.settleOfflineDelta(cmd.elapsedMs);
        flushTechNotices();
        emitTelemetry();
        break;
      }
      case 'REQUEST_SAVE_PAYLOAD': {
        emit({
          type: 'SAVE_PAYLOAD_READY',
          requestId: cmd.requestId,
          payload: engine.exportStateSnapshot(Date.now()),
          epoch: currentEpoch,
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
    emitTelemetry();
  }
}, Math.round(1000 / TICK_RATE_HZ));

emit({
  type: 'WORKER_READY',
  tickRateHz: TICK_RATE_HZ,
  timestampMs: Date.now(),
});
