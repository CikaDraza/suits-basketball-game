import { useGameStore } from '../state/gameStore';
import { useSceneStore } from '../state/sceneStore';

/** Read transient state without subscribing a React component to simulation updates. */
export function isSimulationRunning(): boolean {
  return (
    useGameStore.getState().screen === 'playing' &&
    useSceneStore.getState().ready &&
    (typeof window === 'undefined' || window.__PAUSED__ !== true)
  );
}
