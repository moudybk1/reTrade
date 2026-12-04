import type { ShapeId } from './shapes';

/** How the 3D field looks on each page. Every page owns its own formation. */
export type SceneConfig = {
  shape: ShapeId;
  /** Overall particle opacity: lower behind data-dense pages so numbers stay readable. */
  opacity: number;
  /** Horizontal offset of the formation on wide screens (world units). */
  offsetX: number;
  offsetY: number;
  /** Amplitude of the travelling wave added in the shader. */
  wave: number;
  /** Continuous yaw speed (rad/s). */
  spin: number;
  /** Base pitch of the formation. */
  tilt: number;
  scale: number;
  label: string;
};

const SCENES: Record<string, SceneConfig> = {
  '/': { shape: 'globe', opacity: 1, offsetX: 4.6, offsetY: 0, wave: 0, spin: 0.09, tilt: 0.18, scale: 1, label: 'Overview' },
  '/trade': { shape: 'terrain', opacity: 0.42, offsetX: 0, offsetY: -1.2, wave: 1, spin: 0, tilt: 0.42, scale: 1, label: 'Terminal' },
  '/delta': { shape: 'curve', opacity: 0.62, offsetX: 0, offsetY: 0, wave: 0, spin: 0, tilt: 0.12, scale: 1, label: 'Delta Neutral' },
  '/markets': { shape: 'trio', opacity: 0.6, offsetX: 0, offsetY: 0.4, wave: 0, spin: 0.05, tilt: 0.1, scale: 1, label: 'Markets' },
  '/limit': { shape: 'cap', opacity: 0.62, offsetX: 0, offsetY: 0, wave: 0, spin: 0.07, tilt: 0.38, scale: 1, label: 'Risk Cap' },
  '/loop': { shape: 'relay', opacity: 0.66, offsetX: 0, offsetY: 0, wave: 0, spin: 0, tilt: 0.08, scale: 1, label: 'Reactive Proof' },
  '/history': { shape: 'helix', opacity: 0.55, offsetX: 0, offsetY: 0, wave: 0, spin: 0, tilt: 0.2, scale: 1, label: 'History' },
};

export function sceneFor(path: string): SceneConfig {
  return SCENES[path] ?? SCENES['/'];
}

export function labelFor(path: string): string {
  return SCENES[path]?.label ?? 'reTrade';
}
