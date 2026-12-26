// Run: node --import tsx scripts/prepare-shaq-defense.mjs [<recording.glb>]
// Without an argument it reads public/models/animations/shaq_defense_sequence.glb.
//
// Shrinks the supplied Blender export of Shaq's defensive stance to its skeleton and clip,
// with every recorded key unchanged (see scripts/lib/compact-shaq-clip.mjs).
import { compactShaqClip } from './lib/compact-shaq-clip.mjs';

const report = await compactShaqClip({
  clip: 'SHAQ_DEFENSE_SEQUENCE_V01',
  input: process.argv[2] ?? 'public/models/animations/shaq_defense_sequence.glb',
  output: 'public/models/animations/shaq_defense_sequence_clean.glb',
});
console.log(JSON.stringify(report, null, 2));
