import type { DiagnosticEvent } from './recorder';
import type { AnimationObservation } from './motionAudit';
import type { DuelState } from '../simulation/runtime';

type Evidence = { simulationTime: number; data: Record<string, unknown> };
export interface CommandControl {
  LS: string;
  RS: string;
  buttons: string[];
}
export interface GameplayCommand {
  id: number;
  slot: number;
  revision: number;
  action: string;
  /** Sticks and buttons at the moment of the request. */
  control: CommandControl | null;
  requestedAt: number;
  decision: { stage: string; reason?: string } | null;
  execution: Evidence | null;
  observation: Evidence | null;
  /** Owners of each body layer while the command was visible, in order of appearance. */
  layers: Record<string, string[]>;
  /** First final pose that no longer shows this command. */
  finished: Evidence | null;
  ended: boolean;
}

/** A bounded projection of diagnostic events, never a gameplay/animation authority. */
export function createGameplayCommands(limit = 32) {
  const commands: GameplayCommand[][] = [[], []];
  const read = (slot: number) => commands[slot] ?? [];
  /** Commands whose animation is on screen and has not been seen to finish. */
  const shown = (slot: number) => read(slot).filter((row) => row.observation && !row.finished);
  const addLayers = (row: GameplayCommand, event: DiagnosticEvent) => {
    const { layers } = (event.data ?? {}) as Partial<AnimationObservation>;
    for (const [layer, owner] of Object.entries(layers ?? {})) {
      const owners = (row.layers[layer] ??= []);
      if (!owners.includes(owner)) owners.push(owner);
    }
  };
  return {
    observe(event: DiagnosticEvent) {
      if (event.type === 'session.begin') {
        commands.forEach((rows) => rows.splice(0));
        return;
      }
      if (event.slot === undefined) return;
      const rows = read(event.slot);
      if (event.type === 'command.requested' && event.action) {
        rows.push({
          id: event.sequence,
          slot: event.slot,
          revision: event.revision,
          action: event.action,
          control: structuredClone(
            (event.data as { control?: CommandControl } | null)?.control ?? null,
          ),
          requestedAt: event.simulationTime,
          decision: null,
          execution: null,
          observation: null,
          layers: {},
          finished: null,
          ended: false,
        });
        if (rows.length > limit) rows.shift();
        return;
      }
      if (event.type === 'animation.active' && event.commandId === undefined) {
        // One command can pass through several owners, e.g. stance clip, then live steps.
        for (const row of shown(event.slot)) addLayers(row, event);
        return;
      }
      const row = rows.find((row) => row.id === event.commandId && row.revision === event.revision);
      if (!row) return;
      const evidence = () => ({
        simulationTime: event.simulationTime,
        data: structuredClone(event.data ?? {}) as Record<string, unknown>,
      });
      if (event.type === 'command.executed') row.execution ??= evidence();
      else if (event.type === 'animation.active') {
        row.observation = evidence();
        addLayers(row, event);
      } else if (event.type === 'animation.ended') row.finished ??= evidence();
      else if (event.type === 'command.ended') row.ended = true;
      else if (event.type.startsWith('command.'))
        row.decision = { stage: event.type.slice('command.'.length), reason: event.reason };
    },
    view(slot: number) {
      return structuredClone(read(slot)).reverse();
    },
    latest(slot: number, action: string) {
      const rows = read(slot);
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].action === action) return rows[i];
      return undefined;
    },
    shown,
    pending(slot: number) {
      const latest = new Set<string>();
      return read(slot)
        .slice()
        .reverse()
        .filter((row) => {
          if (latest.has(row.action)) return false;
          latest.add(row.action);
          return (
            row.execution &&
            !row.observation &&
            !row.ended &&
            row.decision?.stage !== 'rejected' &&
            row.decision?.stage !== 'cancelled'
          );
        });
    },
  };
}

export const gameplayCommands = /* @__PURE__ */ createGameplayCommands();

/** What the final pose showed for a command, who drove each body part, and for how long. */
export function commandAnimation(command: GameplayCommand) {
  if (!command.observation) return null;
  const { mode, defense } = command.observation.data as Partial<AnimationObservation>;
  const from = command.observation.simulationTime;
  const to = command.finished?.simulationTime ?? null;
  return {
    from,
    to,
    seconds: to === null ? null : to - from,
    mode,
    defense,
    legs: command.layers.legs ?? [],
    torso: command.layers.torso ?? [],
    arms: command.layers.arms ?? [],
  };
}

/** Control → action → animation, one readable row per command in a recording. */
export function summarizeCommands(events: readonly DiagnosticEvent[]) {
  const projection = createGameplayCommands(Infinity);
  const rows: GameplayCommand[] = [];
  const collect = () => rows.push(...projection.view(0), ...projection.view(1));
  for (const event of events) {
    // A new session clears the live history, but an export spans all of them.
    if (event.type === 'session.begin') collect();
    projection.observe(event);
  }
  collect();
  return rows
    .sort((a, b) => a.id - b.id)
    .map((row) => ({
      id: row.id,
      player: `P${row.slot + 1}`,
      revision: row.revision,
      at: row.requestedAt,
      control: row.control,
      action: row.action,
      result: row.decision?.stage ?? 'requested',
      reason: row.decision?.reason ?? null,
      executedAt: row.execution?.simulationTime ?? null,
      animation: commandAnimation(row),
    }));
}

/** Arms held on filmed frames of Shaq's stance once RS has taken them from the clip. */
export const STANCE_FRAMES = 'imported-defense-frames:';
/** Defensive arms come from the live solver or, for Shaq, from filmed stance and push frames. */
export const posesDefensiveArms = (owner: string) =>
  owner === 'defensive-arm-ik' ||
  owner.startsWith('imported-push:') ||
  owner.startsWith(STANCE_FRAMES);

/** Correlate a gameplay effect with final pose evidence; acceptance alone never matches. */
export function matchesGameplayPose(
  command: GameplayCommand,
  pose: AnimationObservation,
  state: DuelState,
) {
  if (!command.execution) return false;
  const player = state.players[command.slot];
  const ballArms = pose.layers.arms === 'ball-hand-ik';
  const ownsBall = state.owner === command.slot && state.ballState === 'held';
  if (command.action === 'move') return !!pose.locomotion?.moving;
  if (command.action === 'jump')
    return (
      player.jump.airborneObserved &&
      ((pose.locomotion?.importedJump?.applied ?? 0) > 0 ||
        pose.layers.legs === 'procedural-small-jump')
    );
  if (command.action === 'stance_or_special') return pose.mode === command.execution.data.mode;
  if (command.action.startsWith('defense_'))
    return posesDefensiveArms(pose.layers.arms) && command.action === `defense_${pose.defense}`;
  if (command.action.startsWith('crossover_'))
    return (
      ownsBall &&
      ballArms &&
      state.ballControl.skill?.started === true &&
      command.action === `crossover_${state.ballControl.skill.kind}`
    );
  if (command.action === 'shoot_charge')
    return (
      ownsBall &&
      player.charge > 0 &&
      (ballArms ||
        pose.layers.arms.startsWith('imported-shot:') ||
        pose.layers.arms.startsWith('imported-move:'))
    );
  if (command.action === 'shoot_release') return pose.mode === 'shoot' || pose.mode === 'dunk';
  if (command.action === 'contest')
    return (
      pose.mode === 'contest' ||
      // Out of his stance a human's held button contests without a pose of its own.
      (pose.mode !== 'post' && player.stanceContest) ||
      (pose.mode === 'post' &&
        player.stanceContest &&
        pose.defense === 'up' &&
        (pose.layers.arms === 'defensive-arm-ik' || pose.layers.arms.startsWith(STANCE_FRAMES)))
    );
  if (command.action === 'intercept_window') return pose.mode === 'contest' || player.stanceContest;
  if (command.action === 'hand_change')
    return ownsBall && ballArms && player.hand === command.execution.data.hand;
  if (command.action === 'jab') return player.jab > 0;
  if (command.action === 'dribble')
    return ownsBall && ballArms && pose.locomotion?.upper === 'dribble';
  if (command.action === 'smash') return state.ballState === 'smash';
  return false; // E.g. an inbound launches the ball without a dedicated character clip.
}
