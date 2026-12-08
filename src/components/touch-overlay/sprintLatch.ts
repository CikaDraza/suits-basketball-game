import type { TouchSlot } from '../../game/input/controlBindings';

const maxTapMs = 175;
const maxTapGapMs = 280;

/** Recognizes taps on an assigned control after normal pointer ownership has been resolved. */
export function createSprintLatch() {
  let latched: TouchSlot | null = null;
  let held: { slot: TouchSlot; at: number; second: boolean; unlock: boolean } | null = null;
  let first: { slot: TouchSlot; at: number } | null = null;

  return {
    get latched() {
      return latched;
    },
    get slot() {
      return latched ?? held?.slot ?? first?.slot ?? null;
    },
    down(slot: TouchSlot, at: number) {
      if (held) return;
      held = {
        slot,
        at,
        second: first?.slot === slot && at - first.at <= maxTapGapMs,
        unlock: latched !== null,
      };
      first = null;
      latched = null;
    },
    up(slot: TouchSlot, at: number) {
      if (held?.slot !== slot) return;
      if (!held.unlock && at - held.at <= maxTapMs) {
        if (held.second) latched = slot;
        else first = { slot, at };
      }
      held = null;
    },
    clear() {
      latched = held = first = null;
    },
  };
}
