import {
  createDefaultProfile,
  CONTROL_ACTIONS,
  type ControlAction,
  type TouchAction,
} from '../../game/input/controlBindings';
export type ActionId = ControlAction | TouchAction | 'MOVE' | 'SKILL';

export const GAME_INPUT_EVENT = 'game:input';

export type ActionPhase = 'down' | 'up' | 'change' | 'cancel';

export interface GameInputEvent {
  action: ActionId;
  phase: ActionPhase;
  axis?: { x: number; y: number };
  value?: number;
  timeStamp?: number;
  source?: 'keyboard' | 'touch';
  /** On-screen control identity for independent holds and development tracing. */
  control?: string;
}

export interface TouchOverlayConfig {
  showJoystick?: boolean;
  showButtonA?: boolean;
  showButtonB?: boolean;
  buttonALabel?: string;
  buttonBLabel?: string;
  deadzone?: number;
  threshold?: number;
  analogOnly?: boolean;
  forceShow?: boolean;
}

export const DEFAULT_KEY_MAP: Readonly<Partial<Record<string, ActionId>>> = Object.fromEntries(
  CONTROL_ACTIONS.flatMap((action) =>
    createDefaultProfile().offense.keyboard[action].map((code) => [code, action]),
  ),
);
