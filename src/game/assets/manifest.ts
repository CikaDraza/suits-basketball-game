import type { Legend } from '../data/gameConfig';

export interface AssetEntry {
  readonly id: string;
  readonly path: string;
  readonly type: 'model' | 'texture' | 'audio' | 'image';
  readonly tags?: readonly string[];
}

// Relative URLs also work when a production build is hosted below a subdirectory.
export const MODEL_PATHS: Readonly<Record<Legend, string>> = {
  shaq: 'models/shaquille_oneal.glb',
  chuck: 'models/charles_barkley.glb',
};

/** Additional clips, loaded on demand and applied to the existing character rig. */
export const ANIMATION_PATHS = {
  defense: 'models/animations/shaq_defense_sequence_clean.glb',
  smallJump: 'models/animations/shaq_small_block_jump_clean.glb',
  shot: 'models/animations/shaq_shoot_clean.glb',
  /** The right-hand hook, with its mirror image for the left hand. */
  hook: 'models/animations/shaq_hook_clean.glb',
  /** The layup's two steps, with its mirror image for the left hand; also the floater. */
  layup: 'models/animations/shaq_layup_clean.glb',
  pushForearm: 'models/animations/shaq_push_right_hand_clean.glb',
  pushBoth: 'models/animations/shaq_push_both_hands_90_clean.glb',
  /** The same shove filmed at 45°, loaded only in development to compare the two takes. */
  pushBoth45: 'models/animations/shaq_push_both_hands_45_clean.glb',
  stealHigh: 'models/animations/shaq_steal_high_ball_clean.glb',
  stealMid: 'models/animations/shaq_steal_low_ball_clean.glb',
  pickupLooseBall: 'models/animations/shaq_bend_down_clean.glb',
} as const;

/** Originals; scripts/optimize_characters.py builds the light MODEL_PATHS files from them. */
export const MODEL_ARCHIVES = {
  shaqOriginal: 'models/archives/shaquille_oneal.org.glb',
  shaqWalkingSource: 'models/archives/shaquille_oneal_walking_test.glb',
  chuckOriginal: 'models/archives/charles_barkley.org.glb',
} as const;

export const PORTRAIT_PATHS: Readonly<Record<Legend, string>> = {
  shaq: 'images/shaq-portrait.png',
  chuck: 'images/chuck-portrait.png',
};

export const TEXTURE_PATHS = {
  basketball: 'textures/basketball.png',
} as const;

export const ASSET_MANIFEST: readonly AssetEntry[] = [
  {
    id: 'shaq-model',
    path: MODEL_PATHS.shaq,
    type: 'model',
    tags: ['character', 'rigged', 'mixamo', 'face-morphs', 'walking'],
  },
  {
    id: 'chuck-model',
    path: MODEL_PATHS.chuck,
    type: 'model',
    tags: ['character', 'rigged', 'mixamo', 'face-morphs'],
  },
  { id: 'ball', path: TEXTURE_PATHS.basketball, type: 'texture' },
  { id: 'shaq', path: PORTRAIT_PATHS.shaq, type: 'image' },
  { id: 'chuck', path: PORTRAIT_PATHS.chuck, type: 'image' },
];

/** One URL per take, including the walk already embedded in a shipped asset. */
export const RECORDINGS = {
  walk: { path: MODEL_PATHS.shaq, clip: 'Armature.001|mixamo.com|Layer0 Retarget' },
  defense: { path: ANIMATION_PATHS.defense, clip: 'SHAQ_DEFENSE_SEQUENCE_V01' },
  block: { path: ANIMATION_PATHS.smallJump, clip: 'SHAQ_SMALL_BLOCK_JUMP_V01' },
  shot: { path: ANIMATION_PATHS.shot, clip: 'shaq_shoot' },
  hookRight: { path: ANIMATION_PATHS.hook, clip: 'shaq_hook' },
  hookLeft: { path: ANIMATION_PATHS.hook, clip: 'shaq_hook_left' },
  layupRight: { path: ANIMATION_PATHS.layup, clip: 'shaq_layup_right' },
  layupLeft: { path: ANIMATION_PATHS.layup, clip: 'shaq_layup_left' },
  forearmRight: { path: ANIMATION_PATHS.pushForearm, clip: 'SHAQ_PUSH_FOREARM_RIGHT_V01' },
  forearmLeft: { path: ANIMATION_PATHS.pushForearm, clip: 'SHAQ_PUSH_FOREARM_LEFT_V01' },
  push: { path: ANIMATION_PATHS.pushBoth, clip: 'SHAQ_PUSH_BOTH_HANDS_90_V01' },
  push45: { path: ANIMATION_PATHS.pushBoth45, clip: 'SHAQ_PUSH_BOTH_HANDS_45_V01' },
  stealHigh: { path: ANIMATION_PATHS.stealHigh, clip: 'shaq_steal_high_ball' },
  stealMid: { path: ANIMATION_PATHS.stealMid, clip: 'shaq_steal_low_ball' },
  pickupLooseBall: { path: ANIMATION_PATHS.pickupLooseBall, clip: 'shaq_bend_down' },
} as const;
export type RecordingId = keyof typeof RECORDINGS;
export interface Recording {
  readonly path: string;
  readonly clip: string;
}
export interface CharacterProfile {
  model: string;
  /** Model joint names to canonical Mixamo names, applied to the detached clone only. */
  boneMap?: Readonly<Record<string, string>>;
  /** Anatomical measurements in metres. */
  hips: number;
  reach: number;
  overrides?: Partial<Record<RecordingId, Recording>>;
}
export const CHARACTERS: Record<Legend, CharacterProfile> = {
  shaq: { model: MODEL_PATHS.shaq, hips: 1.17412, reach: 0.68 },
  chuck: { model: MODEL_PATHS.chuck, hips: 1.11528, reach: 0.61 },
};

export function animationPaths(dev: boolean) {
  const paths = Object.entries(ANIMATION_PATHS)
    .filter(([key]) => dev || key !== 'pushBoth45')
    .map(([, path]): string => path);
  for (const profile of Object.values(CHARACTERS))
    for (const take of Object.values(profile.overrides ?? {})) paths.push(take.path);
  return [...new Set(paths)];
}
