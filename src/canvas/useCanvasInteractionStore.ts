import type { Position } from '@xyflow/react';
import { create } from 'zustand';
import type { BeltWaypoint } from '@/types';
import type { BendFirstAxis } from './beltGeometry';

export type ManualBeltLayer = 'ground' | 'underground';

export interface ActiveConnectSource {
  nodeId: string;
  handleId: string;
}

export interface SnappedPortTarget {
  nodeId: string;
  handleId: string;
  buildingLabel: string;
  portLabel: string;
  x: number;
  y: number;
  position: Position;
  valid: boolean;
  invalidReason: string | null;
}

export interface ManualBeltDraft {
  sourceNodeId: string;
  sourceHandle: string;
  waypoints: BeltWaypoint[];
  cursorPos: { x: number; y: number } | null;
  layer: ManualBeltLayer;
  bendFirst: BendFirstAxis;
  blocked: boolean;
  blockedReason: string | null;
  snappedTarget: SnappedPortTarget | null;
}

export interface EdgeWaypointPreview {
  edgeId: string;
  waypoints: BeltWaypoint[];
  blocked: boolean;
}

export type ActivePaletteDragPayload =
  | {
      kind: 'building';
      buildingId: string;
      label: string;
      clientX: number | null;
      clientY: number | null;
    }
  | {
      kind: 'blueprint';
      templateId: string;
      label: string;
      clientX: number | null;
      clientY: number | null;
    };

interface CanvasInteractionState {
  conflictingNodeIds: ReadonlySet<string>;
  conflictingEdgeIds: ReadonlySet<string>;
  conflictReason: string | null;
  manualBeltMode: boolean;
  manualBeltDraft: ManualBeltDraft | null;
  activeConnectSource: ActiveConnectSource | null;
  snappedPortTarget: SnappedPortTarget | null;
  edgeWaypointPreview: EdgeWaypointPreview | null;
  activePaletteDrag: ActivePaletteDragPayload | null;

  setDragConflicts: (
    nodeIds: readonly string[],
    edgeIds: readonly string[],
    reason?: string | null,
  ) => void;
  clearDragConflicts: () => void;

  setActiveConnectSource: (source: ActiveConnectSource | null) => void;
  setSnappedPortTarget: (target: SnappedPortTarget | null) => void;
  clearActiveConnection: () => void;

  setManualBeltMode: (enabled: boolean) => void;
  startManualBeltDraft: (
    sourceNodeId: string,
    sourceHandle: string,
    initialBendFirst?: BendFirstAxis,
  ) => void;
  updateManualBeltCursor: (
    cursorPos: { x: number; y: number } | null,
    blocked?: boolean,
    blockedReason?: string | null,
    hitNodeIds?: readonly string[],
    hitEdgeIds?: readonly string[],
    snappedTarget?: SnappedPortTarget | null,
  ) => void;
  appendManualBeltWaypoint: (wp: BeltWaypoint) => void;
  popManualBeltWaypoint: () => boolean;
  toggleManualBeltLayer: () => ManualBeltLayer | null;
  setManualBeltLayer: (layer: ManualBeltLayer) => void;
  toggleManualBeltBendAxis: () => void;
  clearManualBeltDraft: () => void;

  setEdgeWaypointPreview: (
    preview: EdgeWaypointPreview | null,
    hitNodeIds?: readonly string[],
    hitEdgeIds?: readonly string[],
    reason?: string | null,
  ) => void;
  clearEdgeWaypointPreview: () => void;

  setActivePaletteDrag: (payload: ActivePaletteDragPayload | null) => void;
  updateActivePaletteDragCursor: (clientX: number, clientY: number) => void;
}

const EMPTY_SET: ReadonlySet<string> = new Set();

function setsEqual(a: ReadonlySet<string>, b: readonly string[]): boolean {
  if (a.size !== b.length) return false;
  for (const item of b) {
    if (!a.has(item)) return false;
  }
  return true;
}

function snappedTargetEqual(
  a: SnappedPortTarget | null,
  b: SnappedPortTarget | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.nodeId === b.nodeId &&
    a.handleId === b.handleId &&
    a.x === b.x &&
    a.y === b.y &&
    a.position === b.position &&
    a.valid === b.valid &&
    a.invalidReason === b.invalidReason &&
    a.buildingLabel === b.buildingLabel &&
    a.portLabel === b.portLabel
  );
}

export const useCanvasInteractionStore = create<CanvasInteractionState>(
  (set, get) => ({
    conflictingNodeIds: EMPTY_SET,
    conflictingEdgeIds: EMPTY_SET,
    conflictReason: null,
    manualBeltMode: false,
    manualBeltDraft: null,
    activeConnectSource: null,
    snappedPortTarget: null,
    edgeWaypointPreview: null,
    activePaletteDrag: null,

    setDragConflicts: (nodeIds, edgeIds, reason = null) => {
      const state = get();
      if (
        setsEqual(state.conflictingNodeIds, nodeIds) &&
        setsEqual(state.conflictingEdgeIds, edgeIds) &&
        state.conflictReason === reason
      ) {
        return;
      }
      set({
        conflictingNodeIds: nodeIds.length > 0 ? new Set(nodeIds) : EMPTY_SET,
        conflictingEdgeIds: edgeIds.length > 0 ? new Set(edgeIds) : EMPTY_SET,
        conflictReason: reason,
      });
    },

    clearDragConflicts: () => {
      const state = get();
      if (
        state.conflictingNodeIds.size === 0 &&
        state.conflictingEdgeIds.size === 0 &&
        state.conflictReason === null
      ) {
        return;
      }
      set({
        conflictingNodeIds: EMPTY_SET,
        conflictingEdgeIds: EMPTY_SET,
        conflictReason: null,
      });
    },

    setActiveConnectSource: (source) => {
      const state = get();
      if (
        state.activeConnectSource?.nodeId === source?.nodeId &&
        state.activeConnectSource?.handleId === source?.handleId
      ) {
        return;
      }
      set({
        activeConnectSource: source,
        ...(source === null ? { snappedPortTarget: null } : {}),
      });
    },

    setSnappedPortTarget: (target) => {
      const state = get();
      if (snappedTargetEqual(state.snappedPortTarget, target)) {
        return;
      }
      set({ snappedPortTarget: target });
    },

    clearActiveConnection: () => {
      const state = get();
      if (
        !state.activeConnectSource &&
        !state.snappedPortTarget &&
        !state.manualBeltDraft
      ) {
        return;
      }
      set({
        activeConnectSource: state.manualBeltDraft
          ? {
              nodeId: state.manualBeltDraft.sourceNodeId,
              handleId: state.manualBeltDraft.sourceHandle,
            }
          : null,
        snappedPortTarget: state.manualBeltDraft?.snappedTarget ?? null,
      });
    },

    setManualBeltMode: (enabled) => {
      if (!enabled) {
        set({
          manualBeltMode: false,
          manualBeltDraft: null,
          activeConnectSource: null,
          snappedPortTarget: null,
          conflictingNodeIds: EMPTY_SET,
          conflictingEdgeIds: EMPTY_SET,
          conflictReason: null,
        });
      } else {
        set({ manualBeltMode: true });
      }
    },

    startManualBeltDraft: (sourceNodeId, sourceHandle, initialBendFirst = 'hv') => {
      set({
        manualBeltDraft: {
          sourceNodeId,
          sourceHandle,
          waypoints: [],
          cursorPos: null,
          layer: 'ground',
          bendFirst: initialBendFirst,
          blocked: false,
          blockedReason: null,
          snappedTarget: null,
        },
        activeConnectSource: { nodeId: sourceNodeId, handleId: sourceHandle },
        snappedPortTarget: null,
        conflictingNodeIds: EMPTY_SET,
        conflictingEdgeIds: EMPTY_SET,
        conflictReason: null,
      });
    },

    updateManualBeltCursor: (
      cursorPos,
      blocked = false,
      blockedReason = null,
      hitNodeIds = [],
      hitEdgeIds = [],
      snappedTarget = null,
    ) => {
      const state = get();
      const draft = state.manualBeltDraft;
      if (!draft) return;
      const sameCursor =
        draft.cursorPos?.x === cursorPos?.x &&
        draft.cursorPos?.y === cursorPos?.y;
      if (
        sameCursor &&
        draft.blocked === blocked &&
        draft.blockedReason === blockedReason &&
        snappedTargetEqual(draft.snappedTarget, snappedTarget) &&
        snappedTargetEqual(state.snappedPortTarget, snappedTarget) &&
        setsEqual(state.conflictingNodeIds, hitNodeIds) &&
        setsEqual(state.conflictingEdgeIds, hitEdgeIds)
      ) {
        return;
      }
      set({
        manualBeltDraft: {
          ...draft,
          cursorPos,
          blocked,
          blockedReason,
          snappedTarget,
        },
        snappedPortTarget: snappedTarget,
        conflictingNodeIds:
          hitNodeIds.length > 0 ? new Set(hitNodeIds) : EMPTY_SET,
        conflictingEdgeIds:
          hitEdgeIds.length > 0 ? new Set(hitEdgeIds) : EMPTY_SET,
        conflictReason: blocked ? blockedReason : null,
      });
    },

    appendManualBeltWaypoint: (wp) => {
      const draft = get().manualBeltDraft;
      if (!draft) return;
      const last = draft.waypoints[draft.waypoints.length - 1];
      if (last && last.x === wp.x && last.y === wp.y) return;
      set({
        manualBeltDraft: {
          ...draft,
          waypoints: [...draft.waypoints, wp],
          blocked: false,
          blockedReason: null,
          snappedTarget: null,
        },
        snappedPortTarget: null,
        conflictingNodeIds: EMPTY_SET,
        conflictReason: null,
      });
    },

    popManualBeltWaypoint: () => {
      const draft = get().manualBeltDraft;
      if (!draft) return false;
      if (draft.layer === 'underground') {
        set({
          manualBeltDraft: {
            ...draft,
            layer: 'ground',
            blocked: false,
            blockedReason: null,
            snappedTarget: null,
          },
          snappedPortTarget: null,
          conflictingNodeIds: EMPTY_SET,
          conflictingEdgeIds: EMPTY_SET,
          conflictReason: null,
        });
        return true;
      }
      if (draft.waypoints.length === 0) {
        set({
          manualBeltDraft: null,
          activeConnectSource: null,
          snappedPortTarget: null,
          conflictingNodeIds: EMPTY_SET,
          conflictingEdgeIds: EMPTY_SET,
          conflictReason: null,
        });
        return false;
      }
      set({
        manualBeltDraft: {
          ...draft,
          waypoints: draft.waypoints.slice(0, -1),
          blocked: false,
          blockedReason: null,
          snappedTarget: null,
        },
        snappedPortTarget: null,
        conflictingNodeIds: EMPTY_SET,
        conflictingEdgeIds: EMPTY_SET,
        conflictReason: null,
      });
      return true;
    },

    toggleManualBeltLayer: () => {
      const draft = get().manualBeltDraft;
      if (!draft) return null;
      const nextLayer: ManualBeltLayer =
        draft.layer === 'ground' ? 'underground' : 'ground';
      set({
        manualBeltDraft: {
          ...draft,
          layer: nextLayer,
          blocked: false,
          blockedReason: null,
          snappedTarget: null,
        },
        snappedPortTarget: null,
        conflictingNodeIds: EMPTY_SET,
        conflictingEdgeIds: EMPTY_SET,
        conflictReason: null,
      });
      return nextLayer;
    },

    setManualBeltLayer: (layer) => {
      const draft = get().manualBeltDraft;
      if (!draft || draft.layer === layer) return;
      set({
        manualBeltDraft: {
          ...draft,
          layer,
          blocked: false,
          blockedReason: null,
          snappedTarget: null,
        },
        snappedPortTarget: null,
        conflictingNodeIds: EMPTY_SET,
        conflictingEdgeIds: EMPTY_SET,
        conflictReason: null,
      });
    },

    toggleManualBeltBendAxis: () => {
      const draft = get().manualBeltDraft;
      if (!draft) return;
      set({
        manualBeltDraft: {
          ...draft,
          bendFirst: draft.bendFirst === 'hv' ? 'vh' : 'hv',
        },
      });
    },

    clearManualBeltDraft: () => {
      const state = get();
      if (
        !state.manualBeltDraft &&
        !state.activeConnectSource &&
        !state.snappedPortTarget &&
        state.conflictingNodeIds.size === 0
      ) {
        return;
      }
      set({
        manualBeltDraft: null,
        activeConnectSource: null,
        snappedPortTarget: null,
        conflictingNodeIds: EMPTY_SET,
        conflictingEdgeIds: EMPTY_SET,
        conflictReason: null,
      });
    },

    setEdgeWaypointPreview: (
      preview,
      hitNodeIds = [],
      hitEdgeIds = [],
      reason = null,
    ) => {
      const edgeIds =
        preview && preview.blocked
          ? Array.from(new Set([preview.edgeId, ...hitEdgeIds]))
          : hitEdgeIds;
      set({
        edgeWaypointPreview: preview,
        conflictingNodeIds:
          hitNodeIds.length > 0 ? new Set(hitNodeIds) : EMPTY_SET,
        conflictingEdgeIds:
          edgeIds.length > 0 ? new Set(edgeIds) : EMPTY_SET,
        conflictReason: preview?.blocked ? reason : null,
      });
    },

    clearEdgeWaypointPreview: () => {
      if (!get().edgeWaypointPreview) return;
      set({
        edgeWaypointPreview: null,
        conflictingNodeIds: EMPTY_SET,
        conflictingEdgeIds: EMPTY_SET,
        conflictReason: null,
      });
    },

    setActivePaletteDrag: (payload) => {
      set({ activePaletteDrag: payload });
    },

    updateActivePaletteDragCursor: (clientX, clientY) => {
      const curr = get().activePaletteDrag;
      if (!curr) return;
      if (curr.clientX === clientX && curr.clientY === clientY) return;
      set({
        activePaletteDrag: {
          ...curr,
          clientX,
          clientY,
        },
      });
    },
  }),
);
