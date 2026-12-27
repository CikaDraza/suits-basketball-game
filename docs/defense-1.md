# DEFENSE-1 implementation and verification

Implementation branch: `feature/defense-1`. PR target: `staging`.

Current mobile behavior uses manual low stance for human defenders in open play.
An opponent pickup leaves the player free to walk or sprint at any distance. L1
plays the imported sequence through its two-hands-overhead hold. LS hands only the
legs to the gait; the clip keeps the shoulders and arms. RS or Square/X contest
hand the arms to the procedural stance. Pressing or latching R1
at rest leaves the sequence or its final pose active.
R1 boosts lateral LS to 2.5× the normal low-stance speed with the chest facing
the opponent. A held lateral command can reverse while the opponent moves.
A forward or backward run exits the stance when contact and sprint
eligibility allow it. The current body-pressure check uses the attacker's movement
toward the defender inside the existing body contact skin.
CPU proximity guard and CPU inbound denial still follow their original rules. A human
inbound defender walks and sprints upright until L1, then takes the same low stance.

Square/X in defense is a swipe at the ball for a human defender (`stepSwipe` in
`Duel.ts`, tuning in `defense.swipe`): one arm at a time, 0.7 s each, reaching the
ball at 0.49 s within 1.3 m. A dribble is swiped at with the arm on the ball's side.
The first swipe only marks the dribbling hand and the ball's spot; the next one strips
it if the hand is the same and the ball moved less than 0.3 m (the mark lasts 2 s).
A held ball is swiped at right, then left, and ripped with the old held-ball chance;
with the holder's back to the defender the button does nothing. A ball raised for a
shot is slapped at its height and goes loose half the time. The CPU defender keeps
its original steal rule and contest arms.

Body contact: the players meet torso to torso (`physics/bodyShape.ts`). Each torso is a box
rounded all round, `physics.torso[legend]`: as wide as the capsule, as deep as the jacket,
from the hips to the shoulders, turned with the player every tick. The capsules no longer
collide with each other; they stand the players on the floor and take the ball. A ball held
in both hands in front of the chest is a guard collider, solid to the other torso. Gaps and
directions come from `torsoContact`: across the closest points of the two shoulder lines,
so chest to chest the direction goes straight through the chests and a drive leaning on
them does not slide off. The bump waits for the torsos to touch, within
`bodyContactSkin` (4 cm), and only a sprint or a back-down (`mode === 'post'`) bumps: a
plain walk only rubs, its stick into the other capped at `player.walkContactSpeed`. Whatever
of a stick is capped presses the bodies together, and `player.contactFriction` of that holds
back sliding along the other: leaning in hard he stays on him, brushing past he hardly
slows. Contact range (`contactPadding`, 23 cm of torso gap) only readies the arms, lean and
hips (`contactCloseness`). The bump acts across the torsos' closest points, scaled by how
square the drive is to it (`into / speed`): head-on in full, past a shoulder a little. The
driver gives back `player.bumpRecoil` of his drive, at most of a walk, which bends his path
past a shoulder. A sprint stopped by a set defender stops on the spot, and does not run in
again faster than `pressureApproachSpeed` while it is still near him. One bump per drive: `Fighter.bumpReady` is spent on a bump and re-armed only
when the driver eases off (`minMove`), so steady pressure leans without repeated impulses;
`bumpCooldown` still spaces them. A set defender (charge stance, forearm bar in contact,
or the low stance square to the driver) stops the drive: touching him, the driver's stick
into him is capped at `pressureApproachSpeed`, the defender gets `plantedBumpScale` of the
bump and the driver is nudged, having taken the weight. Otherwise the bumped player is.

## Slice A — stance and locomotion

Root causes:

- The imported clip animates both arms through the overhead hold. LS blends only the
  legs into procedural movement while the clip keeps playing on the upper body. RS or
  contest blends the arms from the last rendered pose into defensive arm IK. Once
  interrupted, the clip stays interrupted until the next stance entry.
- `deriveStates()` and `defensiveFacing()` automatically guarded any nearby ball handler,
  even immediately after explicit Q exit. That prevented the upright/forward walking
  eligibility gate from opening. `Fighter.defenseReleased` records the existing Q
  decision, suppressing only that proximity fallback until Q re-entry/reset. Possession,
  receiving and inbound denial retain their priority. This is input intent in the
  existing authoritative Fighter, not another gameplay state machine.
- Planted gait targets kept the capsule's initial spawn height after Rapier settled
  onto the court. This could leave the shoes about 3 cm above the court. Planted feet
  now follow the measured support plane vertically while retaining world-fixed X/Z/yaw.
- The relaxed ready pose places the palms about 0.20 m outside the hip joints with
  downward-pointing fingers and palms facing forward. RS controls the active gesture
  and returns the arms to the ready pose on release, including during lateral movement.

When LS, RS or an exit interrupts the clip's legs, the gait continues from where the
shoes stand (`takeOverFeet`) instead of its own stale targets. While the clip fades it may
still bend the legs, but each shoe is re-solved onto the court point or step arc of the gait.
A sideways start leads at once with the foot on that side. Before this change Shaq's planted
shoe slid 9–16 cm during the 0.3 s fade (0.41–0.71 m/s); it now stays under 0.001 m/s and
the first step starts after 0.02 s instead of 0.15 s.

Entry/exit captures the actual last rendered bones before FK/IK resets. Q exit clears
the accepted hand input and requires neutral before a new gesture. Existing hand/ball
IK retains priority. No mixer or animation state machine was added.

Verification artifacts are under `playtest/defense-1-a/` (both characters' real gamepad
RS → neutral → Q exit → walking screenshots and `stance-evidence.json`) and
`playtest/defense-1-stance/` (original Q/capsule/shoe regression tests).

The original stance test now waits for measured shoe support as well as planted gait
targets after a reset. The original numerical support limits remain unchanged.

Visual review remains necessary for the relaxed guard and transition weight/feel.

## Slice B — defensive orientation

Off-ball Q stance previously faced `rim + PI`, even when the defended player was on
the other side. It now requests yaw from actual player/opponent X/Z positions. The
existing shortest-angle damping applies that yaw. LS retains the established calibrated,
camera-relative movement transform and continues moving the physical capsule in any
direction, including away from contact. Free Movement permits movement-driven yaw in
stance. Ball-owning post-up and inbound-receiver facing retain their existing rules.

Turning/locomotion hands foot placement to gait/IK for the remainder of that stance
entry. Previously the stationary GLB lower layer could reclaim stale foot positions
between steps. A new stance entry resets this presentation ownership. Stationary,
uninterrupted playback still uses the complete approved sequence.

The universal Gameplay Debug and its JSON pose samples include merged LS, requested
world velocity, actual measured velocity, opponent relative position, requested/actual
yaw, final ankle transforms, target error, calibrated support height, and measured
horizontal speed while planted. These are observations, not control state. JSON joint
samples retain final shoulder/elbow/hand transforms and layer ownership.

Browser evidence: `playtest/defense-1-b/` and `playtest/defense-1-b-chuck/` contain
front/side/rear camera screenshots and `rotation-evidence.json`. The scenario tests
front, left, right, behind and diagonal opponent positions, then a lateral arc. The
first Shaq pass after retaining gait ownership measured maximum planted ankle sliding
of approximately 0.0000174 m/s in that arc.

## Slice C — Brace and Push

Since 2026-12-26 RS no longer selects the brace (away from the opponent raises both hands);
the solver keeps it. Brace reuses the existing command. Relative opponent position selects its contact arm
with the existing centerline hysteresis; the other arm extends for balance. The
contact target is the near surface of an oriented lower-torso envelope derived from
the opponent's actual position, yaw, capsule support height and legend proportions.
The solver aims a near-90-degree elbow and approximately horizontal forearm at that
target, with bounded anatomical reach. An unreachable target remains a miss. Free
Movement uses a local virtual target and cannot establish physical contact.

Brace is a forearm bar: the forearm lies level across the opponent's torso with the elbow
outside, because an arm pointed straight ahead meets the body with its fingers and leaves
the forearm short. The arm keeps its ready pose until contact range and reaches for the
torso as the bodies close in (`contactCloseness`). Shaq is taller and his arms are short
next to his shoulders, so the hips also move over the toes (`defense.hands.bracePress`,
0.09 m) and sink with a low opponent (`braceSink`, 0.08 m, half for an upright one). A Push
from the brace keeps that weight; a Push from neutral is unchanged. Eight sides around the
opponent, at two distances, against an upright and a post opponent, all measure contact for
both legends (64 of 64, largest gap 0.007 m). Earlier Shaq had 0 of 16 against an upright
opponent and Chuck 4 of 16. The contact tolerance did not change.

The defensive pose controller can gradually change its elbow bend side and unwind
forearm twist between actions. This lets the wrists return to the low ready angle
after overhead actions while preserving the singularity and joint angle limits.

Push is requested by holding the stance button (L1/LB, Q/J) and pressing sprint twice
within `defense.hands.pushComboWindow` (0.35 s); RS has no shove of its own any more. While
the stance button is held, the phone does not latch sprint on those two taps; without it a
double tap still latches. Holding the button is not the stance: a press enters the stance,
and a press inside the stance leaves it only when the button is let go, unless the shove was
used meanwhile. The receiver without the ball may push at an inbound too. The 0.75 s
cooldown is unchanged.
Its 0.72 s motion has 0.20 s preparation, 0.20 s extension and 0.32 s recovery. Maximum
extra arm extension is 0.12 m. Torso participation and a contact-ready lower posture
are derived from the current action. The mass-scaled velocity kick is reduced from
4.5 to 1.8 m/s before the mass ratio. A short contact window accommodates render rates
slower than physics without inferring a hit from animation progress.

Range and facing still gate the impulse. Additionally a recent rendered forearm must
actually reach the torso envelope, with both players still close to the sampled
positions. Each action resolves at most once. Debug JSON separates gesture acceptance,
animation execution, capsule range, measured contact, requested velocity change,
applied impulse, physical velocity and measured target displacement. No-op training
uses `push.performed` with null target and false contact/impulse fields.
The legacy `Fighter.defensePushApplied` flag means the attempt has been resolved;
the new `PushEvidence.impulseApplied` field is the actual physical result.

The universal Gameplay Debug shows contact side, phase, target, actual nearest forearm
point and gap, plus the separately observed push outcomes. Training evidence with
front/side/rear Brace screenshots and all three Push phases is in
`playtest/defense-1-c-training/`. Contact regression JSON is in
`playtest/defense-1-c-contact/` and `playtest/defense-1-c-regression/`.

Contact uses an anatomical torso envelope, not a skinned triangle collision mesh.
Visual acceptance is needed for the lean, contact height, balance arm, short extension,
recovery and perceived shove weight.

The close-contact positive fixtures use 0.85 m capsule-center separation (capsule
diameter 0.84 m); the negative fixtures use 1.25 m, inside the legacy 1.3 m range
but outside measured forearm reach. Observed target displacement in the final contact
scenario was approximately 0.317 m for Shaq's shove and 0.289 m for Chuck's. A deeper
supported base also lets Shaq reach the shorter Chuck's lower torso. The numerical
forearm contact tolerance was retained at 0.13 m throughout the reach investigation.

## Slice D — Small Jump

The supplied file is `public/models/animations/shaq_small_block_jump.glb`, SHA-256
`9588b7e162af1467f3f305a31ed15c79dba387ad015a85b4088245de8283f491`.
Unlike the raw source described in the brief, this Blender export already contains
`Small_jump_block Retarget` on Shaq's 65-bone Mixamo skeleton, plus a FaceDemo action.
Direct validation against the active Shaq rig reports identical bone hierarchy,
local positions/scales and world matrices; maximum rest quaternion difference is
approximately 0.000000052 radians. No new retargeting or guessed bone mapping was
needed, and the supplied file is unchanged.

Independent motion sampling found several attempts, not one 7.83-second gameplay
jump. The first short attempt contains preparation at about 0.53–0.77 s, takeoff
around 0.77–0.90 s, an airborne right-arm reach around 0.90–1.10 s, and landing/recovery
through about 1.45 s. These boundaries describe visual motion, not physical contact
measurements. `scripts/prepare-small-jump.mjs` validates the supplied retarget, crops
frames 16–44 exclusive at 30 fps, and exports
`public/models/animations/shaq_small_block_jump_clean.glb` (77,328 bytes, about 0.917 s).
Constant tracks are optimized by the exporter. A zero-area proxy declares the glTF
skin joints; it is never mounted in gameplay or the preview. No source character mesh
or texture is exported into the clean animation.

`/game/dev/jump-preview.html` reuses the existing isolated preview infrastructure.
The clean clip passed rig validation and a real browser inspection of preparation,
takeoff, reach, landing and recovery before gameplay integration. Evidence is in
`playtest/defense-1-jump-preview/`; motion sampling and preparation reports are in
`playtest/defense-1-jump/`.

Gameplay adds configurable `JUMP`: keyboard **F**, gamepad **Triangle/Y**, and a
separate **↑** touch button. Default gamepad stance moves from Triangle/Y to
**Circle/B**; keyboard Q and the existing touch triangle remain stance controls.
Legacy profiles migrate the old default without firing stance and jump together.
Custom bindings remain configurable through Controls.

The existing Fighter owns an orthogonal jump state. Preparation requests one vertical
velocity change; actual Rapier capsule height/velocity establish flight and landing.
Ground support uses the actual capsule bottom and vertical velocity on the flat court.
Midair/preparation/recovery requests reject, and held input cannot repeat after landing.
Shaq's quaternion-only jump layer runs in the existing Character pose pass. It applies
no root position/scale tracks and creates no gameplay mixer. Chuck uses the existing
procedural pose machinery for a one-arm hop with the same physical control. Ball-hand
IK retains priority. When holding/catching a ball, the jump clip poses only the legs;
the existing procedural torso/shoulders and ball-hand IK retain the upper body. The
source block pose otherwise moved Shaq's shoulder girdle beyond the two-hand grip's
reach, leaving an approximately 8 cm palm gap in real flight. The focused browser
regression measures final palm error during the actual physical hop for both legends.
Stance arm ownership survives a jump; landing replants gait feet.

Observed hop height is approximately 0.239 m. Keyboard, gamepad and touch tests exercise
three separate jumps per character, airborne rejection, held-button rearming, physical
flight, landing/shoe support and return to walking. Physics tests repeat at 30/60/120 Hz.
An opposing shot requests a bounded one-arm reach toward the actual ball. Debug records
actual hand-to-ball distance and contact preview separately from `blockApplied`, which
remains false in this iteration. A nearby loose ball selects `rebound-ready` context;
ordinary ground pickup cannot occur from a 2D distance check while airborne.

**Remaining scope:** shot deflection, rebound possession, jump dunks and a Chuck mocap
jump are not implemented. A contact preview is not reported as a successful block.
The user confirmed that Small Jump works on 2026-11-19. Remaining visual review:
relaxed guard/Brace silhouette, shove weight and recovery, Chuck's procedural
fallback, and the five-button mobile layout. The isolated preview still permits
frame-by-frame review of the crop and takeoff/reach/landing blend.

## Slice E — filmed pushes (2026-12-24)

Two pushes, both filmed and put on Shaq's rig with KinemIQ and Blender: RS toward the
opponent, and the stance button held with sprint pressed twice (RS before 2026-12-26):

| Input                                                                       | Result                                          | Clip                                                        |
| --------------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------- |
| held forward, opponent in front within `defense.hands.forearmRange` (1.2 m) | one forearm, again every 1.5 s while it is held | `SHAQ_PUSH_FOREARM_RIGHT_V01`, `SHAQ_PUSH_FOREARM_LEFT_V01` |
| stance button held, sprint twice within `pushComboWindow` (0.35 s)          | one rough shove with both arms                  | `SHAQ_PUSH_BOTH_HANDS_90_V01`                               |
| held forward from farther away, or against a shot                           | both hands up, as before                        | —                                                           |

A held stick stays one command. Raised hands turn into the push when the opponent comes
within reach, never the other way, so a push that makes room does not throw the hands up. A
stick still held after a shove starts a forearm push if the opponent is still in reach.
The right forearm is the default; an opponent more than 0.16 m to the left gets the left one.

**Clips.** `scripts/prepare-shaq-pushes.mjs` validates the supplied rig, leaves out six face
tracks, resamples at 30 fps, keeps one push per clip and writes it on a bare skeleton:

| Recording                               | Kept part   | Game file                                   |
| --------------------------------------- | ----------- | ------------------------------------------- |
| `shaq_push_right_hand.glb` (12.8 MB)    | 5.7–7.2 s   | `shaq_push_right_hand_clean.glb` (210 KB)   |
| two hands, 90° (13 MB, not in the repo) | 7.5–8.5 s   | `shaq_push_both_hands_90_clean.glb` (99 KB) |
| two hands, 45° (13 MB, not in the repo) | 8.67–9.67 s | `shaq_push_both_hands_45_clean.glb` (99 KB) |

The forearm push fades back into its first frame, so it repeats without a seam. The left arm
is the same push mirrored in body space (largest deviation 1.8 cm), so it needs no recording.

**Playback.** `createImportedPush` is one more layer in the existing Character pose pass. It
only rotates bones, starts from the last rendered pose and never moves the capsule. `aimPush`
bends the recording to the actual opponent: it leans the trunk, lowers or raises the arms and
moves the hips up to 0.16 m over planted shoes until the recorded contact meets `chestTarget`.
A forearm goes in under a ball held in front of the chest instead of through it.

**Contact.** A push meets the chest part of the torso envelope, which reaches higher than the
lower torso a brace leans on and narrows by 20% toward the collar. The 0.065 m tolerance did
not change, and nothing moves without a fresh measured contact. Shaq against Chuck:

- forearm 0.16 m per push, shove 0.46 m;
- all eight sides, at 0.86 and 1.0 m, upright and low opponent: 32 of 32 for each push;
- the forearm reaches 1.19 m and the shove 1.18 m. Before the recording the shove landed only
  at 0.86 m, with the bodies touching. A miss moves the opponent 0.000 m.

**Reaction.** A forearm rocks the opponent's upper body for 0.45 s and leaves him his feet and
controls. A shove still staggers him for 0.42 s, but he keeps his facing. Before, he spun
toward the pusher, half a turn when shoved in the back.

Since 2026-12-27 the envelope is as deep as the jacket the players collide with
(`physics.torso[legend].halfDepth`, 0.25 m for Shaq, 0.26 m for Chuck; it was 0.336 m), so
hands and forearms count as touching where they meet the suit, not 9 cm in front of it. A
shove that lands rocks the upper body back the way the hands push (the forearm's 0.45 s
nudge) before the stagger tips it forward to catch the steps, and `pushSpeed` is 2.8 m/s
(was 1.8): Shaq throws Chuck about 0.85 m.

A forearm resting on the opponent (`brace` or `forearm`, measured on his suit) is contact as
much as a chest: it caps his drive into the defender at `pressureApproachSpeed` before the
chests meet, and the capped part's rub holds back sliding (`contactFriction`), while a move
across the forearm goes by at full pace. While it touches, a held forearm leans him off at
`forearmLean` (1 m/s², 0.2 m/s once the knock decays), and each filmed repeat still pushes
once, at `forearmSpeed` 1.3 m/s (was 1.0). A push that puts him out of reach needs the
defender to step up for the next.

**Chuck** has no recordings. His forearm push is procedural, from the same arm solver as his
brace, and his shove is unchanged (it lands up to 0.98 m).

**45° take.** Only a development build loads it. Gameplay Debug switches between the takes
with `Shaq L1 + R1 ×2`; strength and reach are the same for both.

Checks: `tests/imported-push.test.ts` (clips, aim, planted shoes, blending),
`tests/forearm-push.test.ts` (the push in the real simulation), `tests/defense-contact.test.ts`
and `tests/defensive-hands.test.ts`. In the browser, `defense-one.spec.ts` holds the stick next to
the opponent and from afar, and `gameplay-debug.spec.ts` shoves with each take. The look of both
takes awaits the user's choice.

## Final regression findings

The full gameplay browser run exercised 87 tests: 79 passed, one production-only
test skipped on the development server, and seven failures were investigated.
Artifacts from that initial run remain in `playtest/defense-1-regression/`.

- Shaq's scalar model preload and combined model/clip load used different cache
  keys. Preloading the same bundle as gameplay removes the duplicate GLB request;
  matchup swaps still request every asset exactly once (four then; seven in development and
  six in production since the filmed pushes of Slice E).
- The new off-ball ready fallback also matched an inbound offense receiver's Q
  post. It now excludes `awaitingPass`, preserving the existing asymmetric contact
  and asking arms and all offense-facing rules.
- The post-step test used camera geometry rather than the established calibrated
  input angle. Using `config.camera.inputAngle` restores its intended backing
  direction; all existing lift, support, planted-contact and travel assertions stay.
  Screenshot encoding now pauses simulation so evidence capture cannot consume
  the five-second inbound pass window.
- The RS overlay tests now open its existing RS DETAILS tab before asserting the
  selected action. The universal widget's default remains GAMEPLAY.
- Cooldown rejection is propagated into the diagnostic hand-command reference.
  Push execution is confirmed only by Duel after its cooldown decision: a previous
  push's rendered pose cannot mark a newly rejected request executed before the
  next physics tick. Rejected commands retain null execution/pose evidence.

Additional browser coverage exercises a hop while holding the ball, cooldown
rejection while an earlier push animates, and Shaq's RS ownership across jump,
landing, Q exit and a fresh Q entry. Final focused evidence and logs are recorded
below.

## Verification completed — 2026-11-19

- `npm run check`: passed, including typechecks, ESLint, 210 game/unit tests,
  Prettier, and 32 analysis API tests.
- `npm run build`: passed. Vite retains its existing large-chunk advisory.
- Final focused browser verification: all 12 selected cases passed across resumed
  runs: both legends' cooldown rejection, RS/stance/walk restoration, asymmetric
  inbound poses and passing, physical post steps, controller turn/reconnect, and
  held-ball jump. Nine completed in `playtest/defense-1-finish-verified/` before the
  local browser/server processes stopped. Chuck's remaining controller case passed
  in `playtest/defense-1-final-three/`. Two initial held-hop retries there encountered
  `ERR_CONNECTION_REFUSED`; both passed after restarting Vite, with evidence in
  `playtest/defense-1-held-jump-final/`. No application assertion remains failing.
- The corrected four-unique-GLB cache test passed separately in
  `playtest/defense-1-finish/`. This directory also preserves the earlier diagnostic
  failures that prompted the cooldown/ball-grip fixes; it is not the final verdict.
- Both independent animation previews passed (full original defense, clean jump),
  including pause/seek/restart and mobile preview: `playtest/defense-1-preview-final/`.
- Production browser gate passed against `npm run preview` on port 5174: Training
  works, the recorder is absent, and no Gameplay Debug widget is rendered.
  Evidence: `playtest/defense-1-production-final/`. A static scan of built JavaScript
  also found none of the debug panel, jump preview API or recording-control strings;
  development preview HTML entries are absent from `dist`.
- Both legends retain owner 0 and fully weighted palm contact during actual
  flight. Maximum sampled airborne palm error: Shaq 0.000225 m, Chuck 0.000154 m.
  The physics takeoff count remains one and both land back in `grounded`.
- `git diff --check`: passed on `feature/defense-1`.

Final check/build/browser logs and representative held-ball flight screenshots are
collected in `playtest/defense-1-final/`. Earlier multi-angle Brace, neutral-ready,
opponent rotation and measured-contact shove evidence remains in the slice-specific
directories referenced above.

## Main files changed

- `Character.tsx`, `importedDefense.ts`, `posture.ts`, `gait.ts`, `Duel.ts` and
  `defensiveFacing.ts`: ownership, natural exit/walk, supported stance and facing.
- `defensiveArmPose.ts`, `defensiveArmContact.ts`, `defensiveArmIK.ts`,
  `defensivePushPose.ts`, `simulation/defensivePush.ts` and `game-config.json`:
  forearm biomechanics, action timing, measured contact and bounded shove tuning.
- `simulation/smallJump.ts`, `simulation/types.ts`, `simulation/runtime.ts`,
  `importedJump.ts`, `assets/manifest.ts`, clean GLB and preparation script:
  verified short jump and physics/presentation separation.
- Input bindings, gamepad reader, input store, touch bridge/overlay, HUD/Help and
  test seam adapters: configurable keyboard/gamepad/mobile jump and binding migration.
- `locomotionDebug.ts`, `motionAudit.ts`, `gameplayCommands.ts`,
  `MotionAuditPanel.tsx` and `vite.config.ts`: existing universal diagnostics,
  final joint/foot observations, action correlation, jump/contact evidence and hashes.
- Existing isolated defense preview components plus the jump HTML/entry and focused
  unit/browser tests. Preview/test-only entries remain outside the production build.
