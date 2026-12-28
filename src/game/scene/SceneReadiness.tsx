import { markLaunch } from '../../pwa/launch';
import { useLayoutEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useSceneStore } from '../state/sceneStore';

/**
 * Sits in the Suspense boundary of the players and the ball, so it mounts only when they have
 * loaded. Its first frame, ahead of the simulation and the posing, opens the game: that frame
 * is the first one drawn with both players and the ball. With the menu open the frame is
 * requested on demand, so the shaders and textures are ready before the player comes back.
 * Hidden again by a model that still has to load, the game waits for the scene once more.
 */
export function SceneReadiness() {
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => {
    markLaunch('Scene loaded');
    invalidate();
    return () => {
      useSceneStore.getState().setReady(false);
    };
  }, [invalidate]);
  useFrame(() => {
    if (!useSceneStore.getState().ready) {
      useSceneStore.getState().setReady(true);
      requestAnimationFrame(() => markLaunch('First scene frame submitted'));
    }
  }, -200);
  return null;
}
