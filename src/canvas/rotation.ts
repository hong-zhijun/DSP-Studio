import { Position } from '@xyflow/react';
import type { NodeRotation } from '@/types';

export interface NodeRotationSpec {
  rotation: NodeRotation;
  inputPosition: Position;
  outputPosition: Position;
  inputSideLabel: string;
  outputSideLabel: string;
  arrow: string;
  shortLabel: string;
}

export const NODE_ROTATION_SPECS: Record<NodeRotation, NodeRotationSpec> = {
  0: {
    rotation: 0,
    inputPosition: Position.Left,
    outputPosition: Position.Right,
    inputSideLabel: '左端口',
    outputSideLabel: '右端口',
    arrow: '→',
    shortLabel: '左→右',
  },
  90: {
    rotation: 90,
    inputPosition: Position.Top,
    outputPosition: Position.Bottom,
    inputSideLabel: '上端口',
    outputSideLabel: '下端口',
    arrow: '↓',
    shortLabel: '上→下',
  },
  180: {
    rotation: 180,
    inputPosition: Position.Right,
    outputPosition: Position.Left,
    inputSideLabel: '右端口',
    outputSideLabel: '左端口',
    arrow: '←',
    shortLabel: '右→左',
  },
  270: {
    rotation: 270,
    inputPosition: Position.Bottom,
    outputPosition: Position.Top,
    inputSideLabel: '下端口',
    outputSideLabel: '上端口',
    arrow: '↑',
    shortLabel: '下→上',
  },
};

export const NODE_ROTATION_LIST: NodeRotationSpec[] = [
  NODE_ROTATION_SPECS[0],
  NODE_ROTATION_SPECS[90],
  NODE_ROTATION_SPECS[180],
  NODE_ROTATION_SPECS[270],
];

export function normalizeNodeRotation(rotation?: number): NodeRotation {
  if (rotation === 90 || rotation === 180 || rotation === 270) {
    return rotation;
  }
  return 0;
}

export function stepNodeRotation(
  rotation: NodeRotation | undefined,
  delta: 90 | -90 = 90,
): NodeRotation {
  const current = normalizeNodeRotation(rotation);
  return ((((current + delta) % 360) + 360) % 360) as NodeRotation;
}

export function getRotationSpec(rotation?: number): NodeRotationSpec {
  return NODE_ROTATION_SPECS[normalizeNodeRotation(rotation)];
}
