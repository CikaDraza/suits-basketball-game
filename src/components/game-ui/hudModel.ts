import { config } from '../../game/data/gameConfig';
import type { GameStore } from '../../game/state/gameStore';

/** The meter in its green: from `start` to `end` of it, the classic green by default. */
export function isPerfectCharge(
  charge: number,
  start = config.shots.perfectTime - config.shots.perfectWindow,
  end = config.shots.perfectTime + config.shots.perfectWindow,
) {
  return charge >= start && charge <= end;
}

/** Derived labels subscribe as strings, so timer ticks do not rerender the whole HUD. */
export function selectActionHint(state: GameStore) {
  if (state.passType)
    return state.riskyPass
      ? 'RISKY LOB · WATCH THE GLASS'
      : state.passType === 'lob'
        ? 'LOB · MEET THE BALL'
        : 'CHEST PASS · MEET THE BALL';
  if (state.modes[0] === 'down') return 'MASH TO GET UP';
  if (state.inbound) {
    const mine = state.inbound.owner === 0;
    if (state.inbound.stage === 'POSITIONING')
      return mine
        ? state.modes[0] === 'post'
          ? 'SEAL · SHOW A HAND'
          : 'Q · SEAL & CALL FOR THE BALL'
        : 'FIGHT FOR POSITION';
    return mine ? '✕ / A / E · PASS IT IN' : 'DENY THE PASS';
  }
  if (state.owner !== 0) return 'HOLD TO CONTEST';
  if (state.handling[0] !== 'hold') return 'HOLD / RELEASE';
  return state.holdProgress > 0 ? 'MOVE → DRIBBLE' : 'TAP = JAB · HOLD = DRIBBLE';
}

export function selectHandlingLabel(state: GameStore) {
  if (state.passType) return state.passType === 'lob' ? 'LOB PASS' : 'CHEST PASS';
  if (state.inbound)
    return state.inbound.stage === 'POSITIONING' ? 'INBOUND · POSITION' : 'INBOUND · PASS';
  if (state.modes[0] !== 'idle') return state.modes[0].toUpperCase();
  if (state.owner !== 0) return 'ON DEFENSE';
  return state.handling[0] === 'hold' ? 'TRIPLE THREAT' : 'ON OFFENSE';
}

/** The green on the meter bar, from `start` to `end` seconds of the meter. */
export const shotTargetStyle = (start: number, end: number) => ({
  left: `${(start / config.shots.raiseDuration) * 100}%`,
  width: `${((end - start) / config.shots.raiseDuration) * 100}%`,
});
