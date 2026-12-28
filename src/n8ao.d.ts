declare module 'n8ao' {
  import type { Camera, Scene } from 'three';
  import type { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
  export class N8AOPostPass extends Pass {
    constructor(scene: Scene, camera: Camera, width: number, height: number);
    enabled: boolean;
    configuration: {
      aoRadius: number;
      distanceFalloff: number;
      intensity: number;
      halfRes: boolean;
      screenSpaceRadius: boolean;
      color: unknown;
    };
    setSize(width: number, height: number): void;
  }
}
