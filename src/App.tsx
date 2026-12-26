import { GameCanvas } from './game/GameCanvas';
import { useGameControls, unlockGame } from './game/input/useGameControls';
import { useGameStore } from './game/state/gameStore';
import { sceneLoaderVisible, useSceneStore } from './game/state/sceneStore';
import { HUD, PauseMenu, GameOver, WinScreen, SceneLoader } from './components/game-ui';
import { TouchOverlay } from './components/touch-overlay';
import { RotateDevice } from './components/game-ui/RotateDevice';
import { GameplayDebugOverlay } from './game/harness/GameplayDebugOverlay';

function MatchResult({ won }: { readonly won: boolean }) {
  const finalScore = useGameStore((state) => state.finalScore);
  return won ? <WinScreen score={finalScore} /> : <GameOver score={finalScore} />;
}

function GameOverlay() {
  const screen = useGameStore((state) => state.screen);
  const ready = useSceneStore((state) => state.ready);

  switch (screen) {
    case 'playing':
      // Entered before the players and the ball were drawn: the ring waits with the court.
      if (sceneLoaderVisible(screen, ready)) return <SceneLoader />;
      return (
        <>
          <HUD />
          <TouchOverlay forceShow analogOnly buttonALabel="□" buttonBLabel="△" />
        </>
      );
    case 'paused':
      return <PauseMenu />;
    case 'win':
      return <MatchResult won />;
    case 'gameover':
      return <MatchResult won={false} />;
  }
}

export default function App() {
  useGameControls();

  return (
    <div className="app-container" onPointerDown={unlockGame}>
      <div className="game-viewport">
        <GameCanvas />
        <GameOverlay />
        <RotateDevice />
        {import.meta.env.DEV && <GameplayDebugOverlay />}
      </div>
    </div>
  );
}
