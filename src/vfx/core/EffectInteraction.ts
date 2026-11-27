import type * as THREE from 'three';
import type { CardEntity } from '../../cards/CardEntity';

export type ImpactOutcome = 'hit' | 'blocked' | 'reflected' | 'absorbed';

/**
 * Shared interaction payload passed when one effect contacts a card.
 * Active status effects on the card (e.g. Shield, Counter, Mirror) can inspect
 * the exact 3D hitPointWorld & incomingDir, trigger their own directional response
 * (like growing/rippling a shield from the contact point), and set `outcome` so
 * the incoming attack reacts accordingly (dissolves, disperses, or reflects).
 */
export interface IncomingImpact {
  source: CardEntity;
  target: CardEntity;
  hitPointWorld: THREE.Vector3;
  incomingDir: THREE.Vector3;
  element: string;
  power: number;
  outcome: ImpactOutcome;
  /** Optional world-space reflection direction populated when outcome === 'reflected' */
  reflectDir?: THREE.Vector3;
}

export type CardImpactInterceptor = (impact: IncomingImpact) => void;
