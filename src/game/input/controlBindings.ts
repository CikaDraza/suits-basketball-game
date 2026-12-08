export const CONTROL_ACTIONS = [
  'MOVE_LEFT',
  'MOVE_RIGHT',
  'MOVE_UP',
  'MOVE_DOWN',
  'ACTION_A',
  'ACTION_B',
  'CHARGE_STANCE',
  'JUMP',
  'INBOUND',
  'HAND_LEFT',
  'HAND_RIGHT',
  'SKILL_LEFT',
  'SKILL_RIGHT',
  'SKILL_UP',
  'SKILL_DOWN',
  'PAUSE',
  'SPRINT',
] as const;
export type ControlAction = (typeof CONTROL_ACTIONS)[number];
export type ControlContext = 'offense' | 'defense';
export type InputDevice = 'keyboard' | 'gamepad' | 'mobile';
export type PadBinding =
  { kind: 'button'; index: number } | { kind: 'axis'; index: number; sign: 1 | -1 };
export const TOUCH_FACE_SLOTS = ['square', 'triangle', 'circle', 'cross'] as const;
export const TOUCH_SHOULDER_SLOTS = ['l1', 'r1'] as const;
export const TOUCH_SLOTS = [...TOUCH_SHOULDER_SLOTS, ...TOUCH_FACE_SLOTS] as const;
export type TouchSlot = (typeof TOUCH_SLOTS)[number];
export const TOUCH_ACTIONS = [
  'ACTION_B',
  'SPRINT',
  'ACTION_A',
  'CHARGE_STANCE',
  'JUMP',
  'INBOUND',
  'HAND_LEFT',
  'HAND_RIGHT',
  'PAUSE',
] as const;
export type TouchAction = (typeof TOUCH_ACTIONS)[number];
export function isTouchAction(value: unknown): value is TouchAction {
  return TOUCH_ACTIONS.some((action) => action === value);
}
export interface ContextBindings {
  keyboard: Record<ControlAction, string[]>;
  gamepad: Record<ControlAction, PadBinding | null>;
  mobile: Record<TouchSlot, TouchAction | null>;
}
export interface ControlProfile {
  offense: ContextBindings;
  defense: ContextBindings;
  deadzone: number;
  /** Explicit neutral calibration per controller model, independent of action bindings. */
  padNeutral: Record<string, number[]>;
}
export const ACTION_LABELS: Record<ControlContext, Record<ControlAction | TouchAction, string>> = {
  offense: {
    MOVE_LEFT: 'Kretanje levo',
    MOVE_RIGHT: 'Kretanje desno',
    MOVE_UP: 'Kretanje napred',
    MOVE_DOWN: 'Kretanje nazad',
    ACTION_A: 'Šut · drži i pusti',
    ACTION_B: 'Stav / zagrađivanje',
    SPRINT: 'Trčanje · drži ili dvaput brzo dodirni',
    CHARGE_STANCE: 'Postavljanje za charge / dupli pritisak za flop',
    JUMP: 'Mali skok / blok',
    INBOUND: 'Inbound · dodavanje sa strane',
    HAND_LEFT: 'Leva ruka · dribling / crossover',
    HAND_RIGHT: 'Desna ruka · dribling / crossover',
    SKILL_LEFT: 'Desna palica levo',
    SKILL_RIGHT: 'Desna palica desno',
    SKILL_UP: 'Desna palica gore',
    SKILL_DOWN: 'Desna palica dole',
    PAUSE: 'Pauza / nastavak',
  },
  defense: {
    MOVE_LEFT: 'Kretanje levo',
    MOVE_RIGHT: 'Kretanje desno',
    MOVE_UP: 'Kretanje napred',
    MOVE_DOWN: 'Kretanje nazad',
    ACTION_A: 'Contest / pokušaj krađe',
    ACTION_B: 'Niski stav / kontakt',
    SPRINT: 'Trčanje · drži ili dvaput brzo dodirni',
    CHARGE_STANCE: 'Postavljanje za charge / dupli pritisak za flop',
    JUMP: 'Mali skok / blok',
    INBOUND: 'Inbound · dodavanje sa strane',
    HAND_LEFT: 'Leva ruka (sa loptom)',
    HAND_RIGHT: 'Desna ruka (sa loptom)',
    SKILL_LEFT: 'Desna palica levo',
    SKILL_RIGHT: 'Desna palica desno',
    SKILL_UP: 'Desna palica gore',
    SKILL_DOWN: 'Desna palica dole',
    PAUSE: 'Pauza / nastavak',
  },
};
export const TOUCH_GLYPHS: Record<TouchSlot, string> = {
  l1: 'L1',
  r1: 'R1',
  square: '□',
  triangle: '△',
  circle: '○',
  cross: '✕',
};
export function createDefaultProfile(): ControlProfile {
  const context = (): ContextBindings => ({
    keyboard: {
      MOVE_LEFT: ['KeyA', 'ArrowLeft'],
      MOVE_RIGHT: ['KeyD', 'ArrowRight'],
      MOVE_UP: ['KeyW', 'ArrowUp'],
      MOVE_DOWN: ['KeyS', 'ArrowDown'],
      ACTION_A: ['KeyR', 'Space'],
      ACTION_B: ['KeyQ', 'KeyJ'],
      CHARGE_STANCE: ['KeyV'],
      JUMP: ['KeyF'],
      INBOUND: ['KeyE'],
      HAND_LEFT: ['KeyZ'],
      HAND_RIGHT: ['KeyC'],
      SKILL_LEFT: [],
      SKILL_RIGHT: [],
      SKILL_UP: [],
      SKILL_DOWN: [],
      PAUSE: ['Escape'],
      SPRINT: [],
    },
    gamepad: {
      MOVE_LEFT: { kind: 'axis', index: 0, sign: -1 },
      MOVE_RIGHT: { kind: 'axis', index: 0, sign: 1 },
      MOVE_UP: { kind: 'axis', index: 1, sign: -1 },
      MOVE_DOWN: { kind: 'axis', index: 1, sign: 1 },
      ACTION_A: { kind: 'button', index: 2 },
      ACTION_B: { kind: 'button', index: 4 },
      CHARGE_STANCE: { kind: 'button', index: 1 },
      JUMP: { kind: 'button', index: 3 },
      INBOUND: { kind: 'button', index: 0 },
      HAND_LEFT: null,
      HAND_RIGHT: null,
      SKILL_LEFT: { kind: 'axis', index: 2, sign: -1 },
      SKILL_RIGHT: { kind: 'axis', index: 2, sign: 1 },
      SKILL_UP: { kind: 'axis', index: 3, sign: -1 },
      SKILL_DOWN: { kind: 'axis', index: 3, sign: 1 },
      PAUSE: { kind: 'button', index: 9 },
      SPRINT: { kind: 'button', index: 5 },
    },
    mobile: {
      l1: 'ACTION_B',
      r1: 'SPRINT',
      square: 'ACTION_A',
      triangle: 'ACTION_B',
      circle: 'CHARGE_STANCE',
      cross: 'HAND_RIGHT',
    },
  });
  const offense = context(),
    defense = context();
  defense.mobile.cross = null;
  return { offense, defense, deadzone: 0.18, padNeutral: {} };
}
export function isPadBinding(value: unknown): value is PadBinding {
  if (!value || typeof value !== 'object') return false;
  const b = value as PadBinding;
  return (
    Number.isInteger(b.index) &&
    b.index >= 0 &&
    b.index < 64 &&
    (b.kind === 'button' || (b.kind === 'axis' && (b.sign === 1 || b.sign === -1)))
  );
}
export function acceptsPadBinding(action: ControlAction, binding: PadBinding | null) {
  return (
    !action.startsWith('HAND_') &&
    (binding === null ||
      ((!action.startsWith('SKILL_') || binding.kind === 'axis') &&
        (action !== 'SPRINT' || binding.kind === 'button')))
  );
}

export function padBindingKey(binding: PadBinding) {
  return binding.kind === 'button'
    ? `button:${binding.index}`
    : `axis:${binding.index}:${binding.sign}`;
}

export function restoreProfile(value: unknown): ControlProfile {
  const out = createDefaultProfile();
  if (!value || typeof value !== 'object') return out;
  const saved = value as Partial<ControlProfile>;
  if (typeof saved.deadzone === 'number' && Number.isFinite(saved.deadzone))
    out.deadzone = Math.max(0.05, Math.min(0.4, saved.deadzone));
  if (saved.padNeutral && typeof saved.padNeutral === 'object') {
    for (const [key, axes] of Object.entries(saved.padNeutral).slice(0, 32))
      if (
        key.length <= 4096 &&
        Array.isArray(axes) &&
        axes.length <= 64 &&
        axes.every((v) => v === -1 || v === 0 || v === 1)
      )
        out.padNeutral[key] = [...axes];
  }
  for (const context of ['offense', 'defense'] as const) {
    const data = saved[context];
    if (!data || typeof data !== 'object') continue;
    const hadSkillMap = ['SKILL_LEFT', 'SKILL_RIGHT', 'SKILL_UP', 'SKILL_DOWN'].some((action) =>
      Object.hasOwn(data.gamepad ?? {}, action),
    );
    const legacyLeft = data.gamepad?.HAND_LEFT;
    const legacyRight = data.gamepad?.HAND_RIGHT;
    for (const action of CONTROL_ACTIONS) {
      const keys = data.keyboard?.[action];
      if (
        action !== 'SPRINT' &&
        Array.isArray(keys) &&
        keys.length > 0 &&
        keys.length <= 8 &&
        keys.every((k) => typeof k === 'string' && /^[A-Za-z0-9]+$/.test(k) && k.length < 40)
      )
        out[context].keyboard[action] = keys;
      const pad = data.gamepad?.[action];
      if ((pad === null || isPadBinding(pad)) && acceptsPadBinding(action, pad))
        out[context].gamepad[action] = pad;
    }
    // Old hand axes become stick directions; retired hand buttons never fire alongside them.
    if (!hadSkillMap)
      for (const [skill, binding] of [
        ['SKILL_LEFT', legacyLeft],
        ['SKILL_RIGHT', legacyRight],
      ] as const)
        if (isPadBinding(binding) && binding.kind === 'axis') {
          for (const other of CONTROL_ACTIONS) {
            const candidate = out[context].gamepad[other];
            if (
              other !== skill &&
              candidate?.kind === 'axis' &&
              candidate.index === binding.index &&
              candidate.sign === binding.sign
            )
              out[context].gamepad[other] = null;
          }
          out[context].gamepad[skill] = binding;
        }
    // A newly introduced inbound default must not duplicate a saved face-button action.
    if (!Object.hasOwn(data.gamepad ?? {}, 'INBOUND'))
      for (const action of CONTROL_ACTIONS) {
        const binding = out[context].gamepad[action];
        if (action !== 'INBOUND' && binding?.kind === 'button' && binding.index === 0)
          out[context].gamepad[action] = null;
      }
    if (!Object.hasOwn(data.keyboard ?? {}, 'INBOUND'))
      for (const action of CONTROL_ACTIONS)
        if (action !== 'INBOUND')
          out[context].keyboard[action] = out[context].keyboard[action].filter(
            (key) => key !== 'KeyE',
          );
    if (!Object.hasOwn(data.gamepad ?? {}, 'CHARGE_STANCE')) {
      // Move legacy face-button stance to L1/LB and reserve Circle/B for charge.
      for (const action of CONTROL_ACTIONS) {
        if (action === 'CHARGE_STANCE' || action === 'JUMP') continue;
        const binding = out[context].gamepad[action];
        if (
          binding?.kind === 'button' &&
          (binding.index === 1 ||
            (binding.index === 3 && !Object.hasOwn(data.gamepad ?? {}, 'JUMP')))
        )
          out[context].gamepad[action] =
            action === 'ACTION_B' &&
            !CONTROL_ACTIONS.some(
              (other) =>
                other !== action &&
                other !== 'JUMP' &&
                out[context].gamepad[other]?.kind === 'button' &&
                out[context].gamepad[other]?.index === 4,
            )
              ? { kind: 'button', index: 4 }
              : null;
      }
    }
    if (!Object.hasOwn(data.keyboard ?? {}, 'JUMP'))
      for (const action of CONTROL_ACTIONS)
        if (action !== 'JUMP')
          out[context].keyboard[action] = out[context].keyboard[action].filter(
            (key) => key !== 'KeyF',
          );
    // Defaults must not duplicate another action. Sprint comes last so a legacy
    // assignment already using R1 wins over the newly added default.
    const claimed = new Set<string>();
    for (const action of CONTROL_ACTIONS) {
      const binding = out[context].gamepad[action];
      if (!binding) continue;
      const signature = padBindingKey(binding);
      if (claimed.has(signature)) out[context].gamepad[action] = null;
      else claimed.add(signature);
    }
    for (const slot of TOUCH_SLOTS) {
      const action = data.mobile?.[slot];
      if (
        slot === 'circle' &&
        !Object.hasOwn(data.gamepad ?? {}, 'CHARGE_STANCE') &&
        (action == null || action === 'HAND_LEFT')
      )
        continue;
      if (action === null || isTouchAction(action)) out[context].mobile[slot] = action;
    }
  }
  return out;
}
export function keyAction(bindings: ContextBindings, code: string): ControlAction | undefined {
  if (code === 'Escape') return 'PAUSE'; // emergency exit remains available after remapping
  return CONTROL_ACTIONS.find((a) => bindings.keyboard[a].includes(code));
}
export function bindingLabel(binding: PadBinding | null): string {
  if (!binding) return 'Nije dodeljeno';
  if (binding.kind === 'axis') return `Axis ${binding.index} ${binding.sign < 0 ? '−' : '+'}`;
  const names: Record<number, string> = {
    0: '✕ / A',
    1: '○ / B',
    2: '□ / X',
    3: '△ / Y',
    4: 'L1 / LB',
    5: 'R1 / RB',
    6: 'L2 / LT',
    7: 'R2 / RT',
    9: 'Options / Menu',
  };
  return `Button ${binding.index}${names[binding.index] ? ` · ${names[binding.index]}` : ''}`;
}
export function keyLabel(code: string) {
  const labels: Record<string, string> = {
    Space: 'Space',
    Escape: 'Esc',
    ArrowLeft: '←',
    ArrowRight: '→',
    ArrowUp: '↑',
    ArrowDown: '↓',
  };
  return labels[code] ?? code.replace(/^Key/, '').replace(/^Digit/, '');
}
