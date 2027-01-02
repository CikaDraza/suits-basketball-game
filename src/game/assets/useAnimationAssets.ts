import { useMemo } from 'react';
import { useLoader } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { Group, Loader } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { animationPaths, MODEL_PATHS, RECORDINGS } from './manifest';
import type { AnimationAsset } from './animationLibrary';

/** One bad optional recording should not reject the Suspense boundary for both players. */
class ClipLoader extends Loader<AnimationAsset> {
  private gltf = new GLTFLoader();
  load(url: string, loaded: (asset: AnimationAsset) => void) {
    this.gltf.load(url, loaded, undefined, (error) => {
      console.warn('[animation] Unable to load ' + url, error);
      loaded({ scene: new Group(), animations: [] });
    });
  }
}
const paths = animationPaths(import.meta.env.DEV);
useLoader.preload(ClipLoader, paths);
for (const path of Object.values(MODEL_PATHS)) useGLTF.preload(path);

export function useAnimationAssets() {
  const walk = useGLTF(RECORDINGS.walk.path);
  const clips = useLoader(ClipLoader, paths);
  return useMemo(() => {
    const assets = new Map<string, AnimationAsset>([[RECORDINGS.walk.path, walk]]);
    paths.forEach((path, i) => assets.set(path, clips[i]));
    return assets;
  }, [clips, walk]);
}
