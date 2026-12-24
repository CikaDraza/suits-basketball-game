import { useCallback, useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { dispatchGameInput } from './inputEvents';
import type { ActionId } from './types';

interface ActionButtonOptions {
  pulseMs?: number;
  control?: string;
  highlight?: boolean;
}

/** Shared pointer, keyboard, cancellation and optional pulse lifecycle for action controls. */
export function useActionButton(
  action: ActionId | null,
  { pulseMs, highlight = true, control }: ActionButtonOptions = {},
) {
  const pressed = useRef(false);
  const pointerId = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const release = useCallback(
    (phase: 'up' | 'cancel' = 'up', timeStamp?: number) => {
      pointerId.current = null;
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
      if (!action || !pressed.current) return;
      pressed.current = false;
      if (highlight && button.current) button.current.style.background = 'rgba(255,255,255,0.1)';
      dispatchGameInput(action, phase, { source: 'touch', control, timeStamp });
    },
    [action, highlight, control],
  );
  const press = useCallback(
    (timeStamp: number) => {
      if (!action || pressed.current) return;
      pressed.current = true;
      if (highlight && button.current) button.current.style.background = 'rgba(255,255,255,0.25)';
      dispatchGameInput(action, 'down', { source: 'touch', control, timeStamp });
      if (pulseMs !== undefined) timer.current = setTimeout(release, pulseMs);
    },
    [action, highlight, pulseMs, release, control],
  );
  const cancel = useCallback(() => release('cancel'), [release]);
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) cancel();
    };
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      cancel();
    };
  }, [cancel]);

  return {
    ref: button,
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      event.preventDefault();
      if (pressed.current) return;
      pointerId.current = event.pointerId;
      event.currentTarget.setPointerCapture(event.pointerId);
      press(event.timeStamp);
    },
    onPointerUp(event: PointerEvent<HTMLButtonElement>) {
      if (event.pointerId === pointerId.current) release('up', event.timeStamp);
    },
    onPointerCancel(event: PointerEvent<HTMLButtonElement>) {
      if (event.pointerId === pointerId.current) cancel();
    },
    onLostPointerCapture(event: PointerEvent<HTMLButtonElement>) {
      if (event.pointerId === pointerId.current) cancel();
    },
    onBlur: cancel,
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      if (event.code === 'Space' || event.code === 'Enter') {
        event.preventDefault();
        if (!event.repeat) press(event.timeStamp);
      }
    },
    onKeyUp(event: KeyboardEvent<HTMLButtonElement>) {
      if (event.code === 'Space' || event.code === 'Enter') {
        event.preventDefault();
        if (pointerId.current === null) release('up', event.timeStamp);
      }
    },
  };
}
