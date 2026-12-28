import { motionRecorder } from '../diagnostics/recorder';
import { create } from 'zustand';
import { clamp } from '../utils/math';
import { config } from '../data/gameConfig';
import { createMovementTracker } from '../simulation/heldMovement';
import type { SkillVector } from '../input/skillGesture';
import type { TouchSlot } from '../input/controlBindings';

export type InputAction =
  | 'actionA'
  | 'actionB'
  | 'chargeStance'
  | 'jump'
  | 'inbound'
  | 'handLeft'
  | 'handRight'
  | 'pause'
  | 'sprint';

interface InputState {
  moveX: number;
  moveZ: number;
  skill: SkillVector;
  skillTouchActive: boolean;
  actionA: boolean;
  actionB: boolean;
  chargeStance: boolean;
  jump: boolean;
  inbound: boolean;
  handLeft: boolean;
  handRight: boolean;
  pause: boolean;
  /** Effective held or latched intent from the assigned Sprint control. */
  sprint: boolean;
  sprintLatchedControl: TouchSlot | null;
}

interface InputStore extends InputState {
  setAxis: (x: number, z: number) => void;
  setSkillAxis: (x: number, z: number, phase: 'down' | 'up' | 'change' | 'cancel') => void;
  setAction: (action: InputAction, active: boolean) => void;
  /** A shot let the run go: the sprint lock is off, and a press held through it runs no more. */
  releaseSprint: () => void;
  flush: () => void;
}

const EMPTY_INPUT: InputState = {
  moveX: 0,
  moveZ: 0,
  skill: { x: 0, z: 0 },
  skillTouchActive: false,
  actionA: false,
  actionB: false,
  chargeStance: false,
  jump: false,
  inbound: false,
  handLeft: false,
  handRight: false,
  pause: false,
  sprint: false,
  sprintLatchedControl: null,
};

const normalizeAxis = (value: number) => (Number.isFinite(value) ? clamp(value, -1, 1) : 0);

// Cancellation also covers gamepads and an empty flush without notifying UI subscribers.
let inputResetVersion = 0;
const buttonEdges: { action: InputAction; active: boolean }[] = [];
const skillSamples: { vector: SkillVector; cancelled: boolean }[] = [];
export function takeButtonEdges() {
  return buttonEdges.splice(0);
}
export function takeTouchSkillSamples() {
  return skillSamples.splice(0);
}
export const getInputResetVersion = () => inputResetVersion;
// Bumped by releaseSprint: the touch bridge drops its sprint lock and held sprint presses.
let sprintReleaseVersion = 0;
export const getSprintReleaseVersion = () => sprintReleaseVersion;
const movement = createMovementTracker(config.player.minMove);
export const getHeldMovementDuration = () => movement.duration(performance.now() / 1000);
export const takeReleasedMovements = () => movement.takeReleases();

export const useInputStore = create<InputStore>((set) => ({
  ...EMPTY_INPUT,
  setAxis: (x, z) => {
    const moveX = normalizeAxis(x);
    const moveZ = normalizeAxis(z);
    set((state) => {
      if (state.moveX === moveX && state.moveZ === moveZ) return state;
      if (import.meta.env?.DEV) motionRecorder.event('input.axis-store', { x: moveX, z: moveZ });
      movement.update(moveX, moveZ, performance.now() / 1000);
      return { moveX, moveZ };
    });
  },
  setSkillAxis: (x, z, phase) => {
    const cancelled = phase === 'cancel';
    // Screen Y is inverted by the touch bridge, so neutral can arrive as -0.
    const vector = { x: normalizeAxis(x) || 0, z: normalizeAxis(z) || 0 };
    if (cancelled) skillSamples.length = 0;
    if (skillSamples.length === 128) skillSamples.shift();
    skillSamples.push({ vector, cancelled });
    set((state) => ({
      skill: vector,
      skillTouchActive: phase === 'change' ? state.skillTouchActive : phase === 'down',
    }));
  },
  setAction: (action, active) => {
    set((state) => {
      if (state[action] === active) return state;
      if (import.meta.env?.DEV) motionRecorder.event('input.button-edge', { action, active });
      if (buttonEdges.length < 128) buttonEdges.push({ action, active });
      return { [action]: active };
    });
  },
  releaseSprint: () => {
    sprintReleaseVersion++;
    set((state) =>
      state.sprint || state.sprintLatchedControl !== null
        ? { sprint: false, sprintLatchedControl: null }
        : state,
    );
  },
  flush: () => {
    if (import.meta.env?.DEV)
      motionRecorder.event('input.flush', { version: inputResetVersion + 1 });
    inputResetVersion++;
    movement.cancel();
    buttonEdges.length = 0;
    skillSamples.length = 0;
    set((state) =>
      state.moveX === 0 &&
      state.moveZ === 0 &&
      state.skill.x === 0 &&
      state.skill.z === 0 &&
      !state.skillTouchActive &&
      !state.actionA &&
      !state.actionB &&
      !state.chargeStance &&
      !state.jump &&
      !state.inbound &&
      !state.handLeft &&
      !state.handRight &&
      !state.pause &&
      !state.sprint &&
      state.sprintLatchedControl === null
        ? state
        : EMPTY_INPUT,
    );
  },
}));
