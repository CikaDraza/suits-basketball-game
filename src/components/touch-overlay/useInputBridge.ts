import { motionAudit } from '../../game/diagnostics/motionAudit';
import { motionRecorder } from '../../game/diagnostics/recorder';
import { useEffect } from 'react';
import { enableAudio } from '../../game/audio/audio';
import { useGameStore } from '../../game/state/gameStore';
import {
  getInputResetVersion,
  getSprintReleaseVersion,
  useInputStore,
  type InputAction,
} from '../../game/state/inputStore';
import { clamp } from '../../game/utils/math';
import { useControlSettingsStore } from '../../game/state/controlSettingsStore';
import { TOUCH_SLOTS } from '../../game/input/controlBindings';
import { hudControlContext } from '../../game/input/controlContext';
import { createSprintLatch } from './sprintLatch';
import { GAME_INPUT_EVENT, type GameInputEvent } from './types';

const digitalActions = ['MOVE_LEFT', 'MOVE_RIGHT', 'MOVE_UP', 'MOVE_DOWN'] as const;
type DigitalAction = (typeof digitalActions)[number];
const buttonActions = {
  ACTION_A: 'actionA',
  ACTION_B: 'actionB',
  CHARGE_STANCE: 'chargeStance',
  JUMP: 'jump',
  INBOUND: 'inbound',
  HAND_LEFT: 'handLeft',
  HAND_RIGHT: 'handRight',
  SPRINT: 'sprint',
} as const satisfies Record<string, InputAction>;

export function useInputBridge() {
  useEffect(() => {
    const digital: Record<DigitalAction, boolean> = {
      MOVE_LEFT: false,
      MOVE_RIGHT: false,
      MOVE_UP: false,
      MOVE_DOWN: false,
    };
    let analogX = 0;
    let analogZ = 0;
    const held = new Map<InputAction, Set<string>>();
    const sprintLatch = createSprintLatch();
    let resetVersion = getInputResetVersion();
    let sprintRelease = getSprintReleaseVersion();
    // A shot let the run go: the lock is off, and a press held through it runs no more.
    const applySprintRelease = () => {
      if (sprintRelease === getSprintReleaseVersion()) return;
      sprintRelease = getSprintReleaseVersion();
      sprintLatch.clear();
      held.delete('sprint');
    };
    const updateAxis = () =>
      useInputStore
        .getState()
        .setAxis(
          clamp(analogX + Number(digital.MOVE_RIGHT) - Number(digital.MOVE_LEFT), -1, 1),
          clamp(analogZ + Number(digital.MOVE_UP) - Number(digital.MOVE_DOWN), -1, 1),
        );
    const clearHeldInputs = () => {
      for (const action of digitalActions) digital[action] = false;
      analogX = 0;
      analogZ = 0;
      held.clear();
      sprintLatch.clear();
      resetVersion = getInputResetVersion();
    };
    const flush = () => {
      useInputStore.getState().flush();
      clearHeldInputs();
    };
    const syncSprint = () => {
      applySprintRelease();
      const { latched } = sprintLatch;
      const input = useInputStore.getState();
      input.setAction('sprint', Boolean(latched || held.get('sprint')?.size));
      if (input.sprintLatchedControl !== latched)
        useInputStore.setState({ sprintLatchedControl: latched });
    };
    const cancelSprintLatch = () => {
      if (resetVersion !== getInputResetVersion()) clearHeldInputs();
      sprintLatch.clear();
      syncSprint();
    };
    const onInput = (event: Event) => {
      const detail = (event as CustomEvent<GameInputEvent>).detail;
      if (import.meta.env.DEV && detail)
        motionAudit.input('bridge', {
          ...detail,
          screen: useGameStore.getState().screen,
          gameplayBridgeEnabled: useGameStore.getState().screen === 'playing',
        });
      if (!detail || useGameStore.getState().screen !== 'playing') return;
      if (resetVersion !== getInputResetVersion()) clearHeldInputs();
      applySprintRelease();
      const { action, phase, axis, source, control, timeStamp } = detail;
      if (phase === 'down') enableAudio();
      const game = useGameStore.getState();
      if (
        action === 'INBOUND' &&
        phase === 'down' &&
        game.phase === 'INBOUND_PHASE' &&
        game.inbound?.owner === 0
      ) {
        // Preserve a short button/key tap as an intent until the next physics step.
        game.requestInboundPass();
        return;
      }
      if (action === 'MOVE' && axis && Number.isFinite(axis.x) && Number.isFinite(axis.y)) {
        analogX = axis.x;
        analogZ = -axis.y;
        updateAxis();
      }
      if (action === 'SKILL' && source === 'touch' && axis)
        useInputStore.getState().setSkillAxis(axis.x, -axis.y, phase);
      // Touch digitals remain available to event consumers. Movement already arrived
      // as the joystick's analog event, so adding it again would double the axis.
      if (Object.hasOwn(digital, action) && source !== 'touch') {
        digital[action as DigitalAction] = phase === 'down';
        updateAxis();
      }
      if (Object.hasOwn(buttonActions, action)) {
        const mapped = buttonActions[action as keyof typeof buttonActions];
        const sources = held.get(mapped) ?? new Set<string>();
        const key = source === 'touch' ? `touch:${control ?? ''}` : (source ?? 'external');
        if (mapped === 'sprint' && source === 'touch') {
          const slot = TOUCH_SLOTS.find((slot) => slot === control);
          if (slot) {
            const bindings = useControlSettingsStore.getState().profile[hudControlContext(game)];
            if (phase === 'down') {
              if (bindings.mobile[slot] !== 'SPRINT') return;
              if (held.get('actionB')?.size) {
                // The stance button is held: two quick taps are the two-hand push, never the
                // run lock. A locked run is let go first, so this press still reaches the game.
                sprintLatch.clear();
                useInputStore.getState().setAction('sprint', false);
              } else if (!sources.has(key)) sprintLatch.down(slot, timeStamp ?? performance.now());
            } else if (phase === 'up' && sources.has(key)) {
              sprintLatch.up(slot, timeStamp ?? performance.now());
            } else if (phase === 'cancel') sprintLatch.clear();
          }
        }
        if (phase === 'down') sources.add(key);
        else sources.delete(key);
        if (sources.size) held.set(mapped, sources);
        else held.delete(mapped);
        if (mapped === 'sprint') syncSprint();
        else useInputStore.getState().setAction(mapped, sources.size > 0);
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) flush();
    };
    const unsubscribe = useGameStore.subscribe((state, previous) => {
      if (state.screen !== previous.screen || state.revision !== previous.revision) {
        flush();
        return;
      }
      const context = hudControlContext(state);
      if (context === hudControlContext(previous)) return;
      if (resetVersion !== getInputResetVersion()) clearHeldInputs();
      // A shared binding remains held through a catch or shot. A reassigned slot releases.
      const bindings = useControlSettingsStore.getState().profile[context].mobile;
      for (const slot of TOUCH_SLOTS)
        if (bindings[slot] !== 'SPRINT') held.get('sprint')?.delete(`touch:${slot}`);
      if (sprintLatch.slot && bindings[sprintLatch.slot] !== 'SPRINT') sprintLatch.clear();
      syncSprint();
    });

    const unsubscribeSettings = useControlSettingsStore.subscribe((next, previous) => {
      if (next.profile !== previous.profile) {
        if (import.meta.env.DEV)
          motionRecorder.event('configuration.controls', { profile: next.profile });
        flush();
      }
    });
    window.addEventListener(GAME_INPUT_EVENT, onInput);
    window.addEventListener('blur', flush);
    window.addEventListener('pointercancel', cancelSprintLatch);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener(GAME_INPUT_EVENT, onInput);
      window.removeEventListener('blur', flush);
      window.removeEventListener('pointercancel', cancelSprintLatch);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubscribe();
      unsubscribeSettings();
      flush();
    };
  }, []);
}
