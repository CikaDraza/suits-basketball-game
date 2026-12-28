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
  shaq: {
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
  },
  chuck: {},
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
