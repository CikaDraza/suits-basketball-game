import { create } from 'zustand';
import type { GameScreen } from './gameStore';
import { useInputStore } from './inputStore';

interface SceneStore {
  /**
   * The court, both players and the ball are drawn. Until then the clocks, the CPU and the
   * player's commands wait, and the HUD and the touch controls stay hidden.
   */
  ready: boolean;
  setReady: (ready: boolean) => void;
}

export const useSceneStore = create<SceneStore>((set, get) => ({
  ready: false,
  setReady: (ready) => {
    if (get().ready === ready) return;
    // Presses made while the game was still loading do not act once it appears.
    if (ready) useInputStore.getState().flush();
    set({ ready });
  },
}));

/** The loading ring covers a game that was entered before its scene was ready. */
export const sceneLoaderVisible = (screen: GameScreen, ready: boolean) =>
  screen === 'playing' && !ready;
