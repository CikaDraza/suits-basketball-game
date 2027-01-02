import type { StealId } from './animationEvents';
import type { Legend } from '../data/gameConfig';
import type { DefensiveHands } from '../input/defensiveHands';
import type { SmallJump } from './smallJump';
import type { InboundPassPlan, InboundPassOutcome, PassCall, PassPoint } from './tacticalPass';

export type PlayerSlot = 0 | 1;
export type BallState =
  'inactive' | 'held' | 'loose' | 'shot' | 'pass' | 'smash' | 'inbound' | 'scored';
export type Mode =
  'idle' | 'post' | 'spin' | 'contest' | 'shoot' | 'down' | 'stun' | 'dunk' | 'exhausted';
export type Handling = 'hold' | 'dribble';
export type InboundStage = 'position' | 'pass';

export interface Fighter {
  x: number;
  z: number;
  energy: number;
  mode: Mode;
  angle: number;
  charge: number;
  /**
   * The green of the meter he fills, in its seconds: wider, both ways, on a layup close to the
   * rim with nobody near him. The meter's seconds before it are a fake.
   */
  greenStart: number;
  greenEnd: number;
  timer: number;
  grace: number;
  spin: number;
  vx: number;
  vz: number;
  hand: number;
  defenseHands: DefensiveHands;
  /**
   * A human defender holds the shot button. Low in his stance, with no swipe at the ball going,
   * it raises both hands over his head, which contests a shot; upright it swipes and raises
   * nothing. It never changes how he moves.
   */
  stanceContest: boolean;
  /** Retains the last explicit stance exit if control returns from a gamepad to the CPU. */
  defenseReleased: boolean;
  defensePushAt: number;
  defensePushApplied: boolean;
  defensePushCooldown: number;
  /** When the held one-forearm push began; its recorded push repeats from here. */
  forearmSince: number | null;
  /** Last repeat of that push that already moved the opponent. */
  forearmCycle: number;
  lastChargePress: number;
  prevChargeStance: boolean;
  chargeStance: boolean;
  fallBackward: boolean;
  staggerUntil: number;
  staggerYaw: number;
  /** Last one-forearm push taken: the upper body rocks along it while the feet keep playing. */
  nudgedAt: number;
  nudgeYaw: number;
  lastR: number;
  taps: number;
  prevQ: boolean;
  prevJump: boolean;
  jump: SmallJump;
  /** The jump under way is a block: its takeoff takes his whole energy. */
  blockJump: boolean;
  prevR: boolean;
  prevInbound: boolean;
  prevSprint: boolean;
  /** R1 was held or locked as he let a shot go: it runs him again only after it is let go. */
  sprintWait: boolean;
  /** First sprint press of a two-hand push combo, made while the stance button was held. */
  lastSprintPress: number;
  /** The stance button was pressed in the stance: the stance ends when it is let go. */
  stanceExitPending: boolean;
  interceptUntil: number;
  prevX: number;
  aiClock: number;
  rest: boolean;
  moving: number;
  cooldown: number;
  /** His next drive into the other may bump him: it is spent on a bump until he eases off. */
  bumpReady: boolean;
  steal: number;
  /** The ball stays live until the bend reaches it. Keep the contact point during the lift. */
  pickup: { time: number; caught: boolean; origin: PassPoint } | null;
  /** Seconds of simulation and the corresponding clip clock. Hand 0 is left. */
  swipe: {
    id: StealId;
    hand: 0 | 1;
    time: number;
    elapsed: number;
    contactAt: number;
    hit: boolean;
  } | null;
  /** When his next swipe may start: a moment after the last one. */
  swipeReadyAt: number;
  /** The dribble his last swipe missed: the attacker's hand and the ball's spot then. */
  swipeMark: { hand: number; x: number; z: number; time: number } | null;
  /** Until when the ball knocked off him is out of his hands' reach: he is off balance. */
  strippedUntil: number;
  /** Until when a ball he knocked away is his to take, in his reach, without a button. */
  chaseUntil: number;
  /** The hand his next swipe at a held ball takes: the right first, then the left. */
  swipeNext: 0 | 1;
  flopClock: number;
  legend: Legend;
  /** A catch starts with a two-hand chest hold before a live dribble. */
  handling: Handling;
  /** Pending tap/hold classification while holding the ball. */
  dirHeld: number;
  pendingMoveX: number;
  pendingMoveZ: number;
  inputResetVersion: number;
  jab: number;
  jabX: number;
  jabZ: number;
  jabCd: number;
  /** The foot that jabs: +1 the left one, −1 the right one. */
  jabFoot: number;
  /** A press that went on to move him while he dribbles: it is no jab, up to its release. */
  jabLatch: boolean;
  bite: number;
  biteX: number;
  biteZ: number;
  holdClock: number;
  aiJab: boolean;
  /**
   * The CPU defender's read of a dunk coming: the meter at which he leaves the floor to block
   * it, Infinity when he stays down, NaN before he has read this raise.
   */
  aiBlockAt: number;
  /** World position between the palms, written by Character each frame. */
  grip: { x: number; y: number; z: number; ok: boolean };
  /** Last animated hand position relative to the rigid body's origin. */
  gripOffset: PassPoint;
  /** Controlled horizontal velocity, ramped toward the stick intent (heavy acceleration). */
  moveVX: number;
  moveVZ: number;
  /** The current directional movement request qualifies for the sprint profile. */
  sprinting: boolean;
  /** R1 is boosting lateral movement while the defender stays in low stance. */
  sliding: boolean;
  /** Held slide command's world-space direction, oriented to the positive side of the stance. */
  slideCommandYaw: number | null;
  /**
   * Low in his stance, leaning square on the back or chest of the man with the ball with the
   * stick mostly into him: he has support there and presses straight in, never round him.
   */
  supported: boolean;
  /**
   * Upright and close to the man with the ball, between him and the rim: the chest stays on
   * him while the stick walks him back or along. Behind the man he faces where he goes.
   */
  guarding: boolean;
  /** Until when a fresh step into the stance still squares him up on the man. */
  assistUntil: number;
  /** Where the man stood from him as he stepped into the stance. */
  assistBearing: number;
  /**
   * Which of his steps into the low stance in defense this is, unique for the whole game: the
   * filmed entry plays once for each, never again for the same one.
   */
  stanceEntry: number;
  /**
   * A shot fake under way: seconds into it, and the meter he let go at. The ball and his arms
   * go on up to his forehead and straight back down to his hands; nothing is thrown.
   */
  fake: { time: number; from: number } | null;
  /** Since when both his hands have stood overhead, as the model shows them; null while not. */
  raisedSince: number | null;
  /** A set defender closed his way to the rim as he went up for the dunk: kept for the contact. */
  dunkSet: boolean;
  /** His dunk has met the body in its way: it rocked him back once. */
  dunkMet: boolean;
  /**
   * On the shot he is making, a set man closed his way to the rim short of it: no dunk through
   * him. Pushed a little under that line it holds; only well under it does the way open again.
   */
  pathShut: boolean;
  /**
   * The tank ran empty: no sprint, slide or jump until it has refilled to
   * `player.exhaustedThreshold`. Walking, hands and everything else stay as they are.
   */
  sprintExhausted: boolean;
  /** Simulation time of this slot's last explicit inbound pass request. */
  passRequestAt: number;
  /** The hand this receiver last showed at the inbound: the throw goes there. */
  passCall: PassCall | null;
  /** When he last showed it, and since when he has been showing that same hand. */
  passCallAt: number;
  passCallSince: number;
  /** Seconds the shot button has been held with the rim behind him, before he pivots. */
  shotHold: number;
  /**
   * A turn on one planted foot: to face the rim before the shot (the meter waits for it), or on
   * the stance button with the ball, into the post or out of it.
   */
  shotPivot: ShotPivot | null;
  /** The shot he is getting up, chosen when its button or stick hold began. */
  shotKind: ShotKind;
  /**
   * A layup's two steps along the baseline, to the rim's left (+1) or right (−1) as he looks at
   * it, where the right stick asked for them; 0 straight in, the hand with the ball picking them.
   */
  layupSide: -1 | 0 | 1;
  /**
   * The shot began on a held sprint with the right stick toward the rim: held on, it goes up as
   * a dunk once the meter reaches the green, if the way to the rim is open and it is close.
   */
  driveDunk: boolean;
  /** The shot button still held from a shot that went up by itself, held past its top. */
  shotSpent: boolean;
  /**
   * This tick a drive held at an open rim from too far out to dunk it carries him at the rim on
   * the sprint, before the two steps.
   */
  drivingIn: boolean;
  /** Which input holds that shot: the shot button or a held right stick. */
  shotInput: 'button' | 'stick' | null;
  /** Whether the right stick held a shot last tick. */
  prevStickShot: boolean;
  /** A filmed move under way: the recording moves and turns his body. */
  move: ShotMove | null;
}

/**
 * The classic shot, the hooks and the floater; the step-back ends in the classic shot. Off a
 * sprint, on the layup's two steps: the layup, the two steps into the classic shot outside the
 * paint, and the running floater, one hand up as on a hook.
 */
export type ShotKind =
  | 'jumper'
  | 'hookLeft'
  | 'hookRight'
  | 'floater'
  | 'stepBack'
  | 'layup'
  | 'layupJumper'
  | 'runningFloater';
/** The layup's two steps under a shot, by hand: the left one is the mirror image. */
export type LayupClip = `${'layup' | 'layupJumper' | 'runningFloater'}${'Left' | 'Right'}`;
/** Filmed moves: the step-back is the right hook recording's two steps back, right foot first. */
export type MoveClip = 'hookLeft' | 'hookRight' | 'floater' | 'stepBack' | LayupClip;

/** A filmed move playing on a player: his body follows the recording's hips. */
export interface ShotMove {
  clip: MoveClip;
  /** Recording seconds it plays per second: its steps, and its raise per second of meter. */
  rate: number;
  /** Seconds of the recording on show. */
  time: number;
  /**
   * The steps before the shot (the step-back's, a layup's two), the ball rising with the meter,
   * or the release played out.
   */
  phase: 'steps' | 'raise' | 'release';
  /** Recording second the move began at, and his body there on the court. */
  origin: number;
  x: number;
  z: number;
  /** Recording second the meter takes over from. */
  start: number;
  /** Court heading of the recording's first frame: the recording turns him from it. */
  frame: number;
  /** Facing still to be turned away at the start, fading out over `turnTime`. */
  turn: number;
  turnTime: number;
  /** Seconds since the move began. */
  elapsed: number;
  /**
   * A layup along the baseline: the turn his body takes on from `frame` once his second step is
   * down, so his shoulders face the rim at the green and hold it from there. His steps go on
   * straight along `frame`. Null: the recording plays straight from `frame`.
   */
  bend: number | null;
  /**
   * Two steps straight in at the rim: his hips stay on `frame`, square to the rim, and the
   * recording's own turn is left out (its lean and twist still play). The layup's alone comes
   * back from the ball at his forehead: up in the air he turns as filmed, the ball hand at the rim.
   */
  squared: boolean;
  /**
   * How fast it plays on top of `rate`, its steps, its raise (the meter with it) and its release:
   * 1 as filmed; a layup straight in free of the defender quicker.
   */
  pace: number;
}

/** Never a shot behind the back: he turns on the foot of the side he turns toward. */
export interface ShotPivot {
  /** 0 left, 1 right. */
  foot: 0 | 1;
  /** Where that foot stays planted on the court. */
  x: number;
  z: number;
  /** +1 turns toward his left, −1 toward his right. */
  direction: 1 | -1;
  /** Turn still to go (rad). */
  remaining: number;
  /** Turning to the rim for a shot; otherwise on the stance button, and a shot cuts it short. */
  shot: boolean;
}

export interface PhysicalInboundPass extends InboundPassPlan {
  receiver: PlayerSlot;
  elapsed: number;
  previousBall: PassPoint;
  previousReceiver: PassPoint;
  previousDefender: PassPoint;
  lastVelocity: PassPoint;
  enteredCourt: boolean;
  outcome: InboundPassOutcome;
  contact: 'backboard' | 'rim' | 'floor' | 'structure' | null;
}

export interface BallFlight {
  sx: number;
  sy: number;
  sz: number;
  tx: number;
  ty: number;
  tz: number;
  t: number;
  duration: number;
  arc: number;
  made: boolean;
  points: number;
  shooter: number;
  dunk: boolean;
  /** Seconds into the flight a defender who went up in its way swats it; Infinity: none. */
  blockAt: number;
  /** The chance it had of going in, as it left the shooter's hands. */
  accuracy: number;
}

export const INITIAL_MESSAGE = 'Big suits. Bigger problems.';
