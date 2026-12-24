import { isFreeMovement, useGameStore, type GameStore } from '../state/gameStore';
import type { ControlContext } from './controlBindings';
export function hudControlContext(
  s: Pick<GameStore, 'session' | 'inbound' | 'owner'>,
  slot = 0,
): ControlContext {
  if (isFreeMovement(s.session)) return 'defense';
  return (s.inbound?.owner ?? s.owner) === slot ? 'offense' : 'defense';
}
let reader: (slot: number) => ControlContext = (slot) =>
  hudControlContext(useGameStore.getState(), slot);
/** Read the authoritative runtime through an adapter, without importing Duel in UI/input modules. */
export function setControlContextReader(next: typeof reader) {
  reader = next;
}
export function readControlContext(slot = 0) {
  return reader(slot);
}
