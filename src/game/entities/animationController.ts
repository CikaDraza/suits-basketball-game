import type { AnimationClip, Object3D } from 'three';
import { createLibrary, type AnimationAssets } from '../assets/animationLibrary';
import { CHARACTERS, type RecordingId } from '../assets/manifest';
import type { Legend } from '../data/gameConfig';
import { createImportedWalk } from './importedWalk';
import { createImportedDefense } from './importedDefense';
import { createImportedJump } from './importedJump';
import { createImportedShot } from './importedShot';
import { createImportedMove } from './importedMove';
import { createImportedJab } from './importedJab';
import { createImportedPush } from './importedPush';
import { createImportedContact } from './importedContact';

/** One controller per slot. Null layers leave the existing gait, grip and stance intact. */
export function createAnimationController(
  legend: Legend,
  template: Object3D,
  model: Object3D,
  assets: AnimationAssets,
  dev = false,
) {
  const library = createLibrary(CHARACTERS[legend], template, model, assets);
  function layer<T>(ids: RecordingId[], build: (clips: AnimationClip[]) => T) {
    const clips = ids
      .map((id) => library.resolve(id))
      .filter((clip): clip is AnimationClip => clip !== null);
    if (!clips.length) return null;
    try {
      return build(clips);
    } catch (error) {
      console.warn(`[animation] ${legend} / ${ids.join(', ')}: ${error}. Using base pose.`);
      return null;
    }
  }
  const asset = (animations: AnimationClip[]) => [{ scene: model, animations }];
  const preview = dev ? library.resolve('push45') : null;
  return {
    walk: layer(['walk'], (clips) => createImportedWalk(model, clips)),
    defense: layer(['defense'], (clips) => createImportedDefense(model, model, clips)),
    jumpLayer: layer(['block'], (clips) => createImportedJump(model, model, clips)),
    shotLayer: layer(['shot'], (clips) => createImportedShot(model, model, clips, legend)),
    moveLayer: layer(['hookLeft', 'hookRight', 'layupLeft', 'layupRight'], (clips) =>
      createImportedMove(model, asset(clips)),
    ),
    jabLayer: layer(['layupLeft', 'layupRight'], (clips) => createImportedJab(model, asset(clips))),
    pushLayer: layer(['forearmRight', 'forearmLeft', 'push'], (clips) =>
      createImportedPush(model, asset(preview ? [...clips, preview] : clips)),
    ),
    contactLayer: createImportedContact(model, library, legend),
  };
}
