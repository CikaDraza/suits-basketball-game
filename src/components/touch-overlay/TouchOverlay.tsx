import { useState } from 'react';
import { styles } from './styles';
import type { TouchOverlayConfig } from './types';
import { useActionButton } from './useActionButton';
import { useJoystickInput } from './useJoystickInput';
import { isFreeMovement, useGameStore } from '../../game/state/gameStore';
import { useControlSettingsStore } from '../../game/state/controlSettingsStore';
import {
  TOUCH_FACE_SLOTS,
  TOUCH_SHOULDER_SLOTS,
  TOUCH_GLYPHS,
  ACTION_LABELS,
  type TouchAction,
  type TouchSlot,
  type ControlContext,
} from '../../game/input/controlBindings';
function isMobileDevice() {
  return /mobile|android|iphone|ipod|blackberry|opera mini|iemobile|ipad|tablet/i.test(
    navigator.userAgent,
  );
}
const slotNames: Record<TouchSlot, string> = {
  l1: 'L1',
  r1: 'R1',
  square: 'Square',
  triangle: 'Triangle',
  circle: 'Circle',
  cross: 'Cross',
};
const positions = {
  l1: { ...styles.shoulder, ...styles.leftShoulder },
  r1: { ...styles.shoulder, ...styles.rightShoulder },
  square: styles.left,
  triangle: styles.top,
  circle: styles.right,
  cross: styles.bottom,
};
function MappedButton({
  slot,
  action,
  context,
  enabled,
}: {
  readonly slot: TouchSlot;
  readonly action: TouchAction | null;
  readonly context: ControlContext;
  readonly enabled: boolean;
}) {
  const events = useActionButton(enabled ? action : null, { control: slot });
  const description =
    action === 'ACTION_A'
      ? 'shoot / contest'
      : action === 'ACTION_B'
        ? context === 'offense'
          ? 'post stance'
          : 'low defensive stance'
        : action === 'SPRINT'
          ? 'sprint input (hold)'
          : action
            ? ACTION_LABELS[context][action]
            : 'not assigned';
  return (
    <button
      type="button"
      style={{ ...styles.btn, ...positions[slot], ...(!action || !enabled ? styles.disabled : {}) }}
      aria-label={`${slotNames[slot]}: ${description}`}
      disabled={!action || !enabled}
      {...events}
    >
      {TOUCH_GLYPHS[slot]}
    </button>
  );
}

export function TouchOverlay({
  showJoystick = true,
  showButtonA = true,
  showButtonB = true,
  deadzone = 0.08,
  threshold = 0.35,
  analogOnly = false,
  forceShow = false,
}: TouchOverlayConfig = {}) {
  const [isMobile] = useState(isMobileDevice);
  const shouldShow = forceShow || isMobile;
  const context = useGameStore((s) =>
    !isFreeMovement(s.session) && (s.inbound?.owner ?? s.owner) === 0 ? 'offense' : 'defense',
  );
  const bindings = useControlSettingsStore((s) => s.profile[context].mobile);
  const { baseRef, knobRef, ...joystickEvents } = useJoystickInput({
    enabled: shouldShow && showJoystick,
    deadzone,
    threshold,
    analogOnly,
  });
  const {
    baseRef: skillBase,
    knobRef: skillKnob,
    ...skillEvents
  } = useJoystickInput({
    action: 'SKILL',
    enabled: shouldShow && showJoystick,
    deadzone: 0,
    threshold,
    analogOnly: true,
  });
  if (!shouldShow) return null;
  const renderButton = (slot: TouchSlot) => (
    <MappedButton
      key={slot}
      slot={slot}
      action={bindings[slot]}
      context={context}
      enabled={
        bindings[slot] === 'ACTION_A'
          ? showButtonA
          : bindings[slot] === 'ACTION_B'
            ? showButtonB
            : true
      }
    />
  );
  return (
    <div style={styles.overlay}>
      {showJoystick && (
        <>
          <div
            ref={baseRef}
            style={{ ...styles.joyBase, left: 'var(--touch-left)' }}
            {...joystickEvents}
            aria-label="Movement joystick"
          >
            <div ref={knobRef} style={styles.joyKnob} />
          </div>
          <div
            ref={skillBase}
            style={{ ...styles.joyBase, right: 'var(--touch-rs-right)' }}
            {...skillEvents}
            aria-label="Right stick (RS)"
          >
            <div ref={skillKnob} style={styles.joyKnob} />
          </div>
        </>
      )}
      {(showButtonA || showButtonB) && (
        <>
          <div style={styles.faceCluster}>{TOUCH_FACE_SLOTS.map(renderButton)}</div>
          {TOUCH_SHOULDER_SLOTS.map(renderButton)}
        </>
      )}
    </div>
  );
}
export default TouchOverlay;
