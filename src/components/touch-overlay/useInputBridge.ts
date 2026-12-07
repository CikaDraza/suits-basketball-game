import { motionAudit } from '../../game/diagnostics/motionAudit';
import { motionRecorder } from '../../game/diagnostics/recorder';
import { useEffect } from 'react';
import { enableAudio } from '../../game/audio/audio';
import { useGameStore } from '../../game/state/gameStore';
import { getInputResetVersion, useInputStore, type InputAction } from '../../game/state/inputStore';
import { clamp } from '../../game/utils/math';
import { useControlSettingsStore } from '../../game/state/controlSettingsStore';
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
    let resetVersion = getInputResetVersion();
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
      resetVersion = getInputResetVersion();
    };
    const flush = () => {
      useInputStore.getState().flush();
      clearHeldInputs();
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
      const { action, phase, axis, source, control } = detail;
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
        if (phase === 'down') sources.add(key);
        else sources.delete(key);
        if (sources.size) held.set(mapped, sources);
        else held.delete(mapped);
        useInputStore.getState().setAction(mapped, sources.size > 0);
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) flush();
    };
    const unsubscribe = useGameStore.subscribe((state, previous) => {
      if (state.screen !== previous.screen || state.revision !== previous.revision) flush();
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
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener(GAME_INPUT_EVENT, onInput);
      window.removeEventListener('blur', flush);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubscribe();
      unsubscribeSettings();
      flush();
    };
  }, []);
}
