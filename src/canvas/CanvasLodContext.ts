import { createContext, useContext } from 'react';

export type NodeDomLod = 'full' | 'compact';

export const CanvasLodContext = createContext<NodeDomLod>('full');

export function useCanvasNodeLod(): NodeDomLod {
  return useContext(CanvasLodContext);
}

/**
 * Shared zero-React-overhead bridge between CanvasStage (DOM virtualization)
 * and ParticleFlowOverlay (60Hz Canvas 2D schematic & belt renderer).
 */
export interface CanvasRenderBridgeState {
  /** True when macro overview mode renders non-promoted visible nodes directly on Canvas 2D */
  macroSchematicActive: boolean;
  /** Node IDs currently mounted as interactive DOM elements inside React Flow */
  mountedDomNodeIds: ReadonlySet<string>;
  /** Edge IDs currently mounted as interactive SVG/DOM elements inside React Flow */
  mountedDomEdgeIds: ReadonlySet<string>;
  /** True while user is actively panning, zooming, or dragging nodes */
  interacting: boolean;
}

const EMPTY_ID_SET: ReadonlySet<string> = new Set();

export const canvasRenderBridge: CanvasRenderBridgeState = {
  macroSchematicActive: false,
  mountedDomNodeIds: EMPTY_ID_SET,
  mountedDomEdgeIds: EMPTY_ID_SET,
  interacting: false,
};
