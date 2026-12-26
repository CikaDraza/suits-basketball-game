import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createGameplayCommands,
  matchesGameplayPose,
  summarizeCommands,
} from '../src/game/diagnostics/gameplayCommands';
import { createMotionRecorder } from '../src/game/diagnostics/recorder';
import { createDuelState } from '../src/game/simulation/runtime';
import type { AnimationObservation } from '../src/game/diagnostics/motionAudit';

test('command projection keeps acceptance, actual execution and pose evidence separate, bounded and detached per player/revision', () => {
  const commands = createGameplayCommands(2);
  const recorder = createMotionRecorder({ onEvent: commands.observe });
  const clock = { revision: 1, tick: 0, simulationTime: 0 };
  recorder.setClock(() => clock);
  const id = recorder.event('command.requested', {}, { slot: 0, action: 'stance_or_special' });
  recorder.event('command.accepted', {}, { slot: 0, commandId: id });
  assert.equal(commands.view(0)[0].execution, null, 'accepted must not imply executed');
  assert.equal(commands.view(0)[0].observation, null);
  recorder.event('command.executed', { mode: 'post' }, { slot: 0, commandId: id });
  assert.equal(commands.view(0)[0].decision!.stage, 'accepted');
  assert.equal(commands.view(0)[0].observation, null, 'state change must not imply final pose');
  const pose = { mode: 'post', layers: { torso: 'imported-defense' } };
  recorder.event('animation.active', pose, { slot: 0, commandId: id });
  pose.layers.torso = 'changed';
  assert.equal(
    (commands.view(0)[0].observation!.data.layers as { torso: string }).torso,
    'imported-defense',
  );
  recorder.event('command.requested', {}, { slot: 1, action: 'move' });
  assert.equal(commands.view(1).length, 1);
  for (let i = 0; i < 3; i++) recorder.event('command.requested', {}, { slot: 0, action: 'move' });
  assert.equal(commands.view(0).length, 2);
  clock.revision = 2;
  recorder.event('session.begin');
  recorder.event('command.executed', { mode: 'post' }, { slot: 0, commandId: id });
  assert.deepEqual(commands.view(0), []);
  assert.deepEqual(commands.view(1), []);
});

test('rejection, cancellation, newer requests and ended movement prevent stale pose correlation', () => {
  const commands = createGameplayCommands();
  const recorder = createMotionRecorder({ onEvent: commands.observe });
  const request = () => recorder.event('command.requested', {}, { slot: 0, action: 'move' });
  const id = request();
  recorder.event('command.executed', {}, { slot: 0, commandId: id });
  assert.equal(commands.pending(0).length, 1);
  recorder.event('command.ended', {}, { slot: 0, commandId: id });
  assert.equal(commands.pending(0).length, 0);
  const next = request();
  recorder.event('command.executed', {}, { slot: 0, commandId: next });
  recorder.event('command.rejected', {}, { slot: 0, commandId: next, reason: 'mode-down' });
  assert.equal(commands.pending(0).length, 0);
  const valid = request();
  recorder.event('command.executed', {}, { slot: 0, commandId: valid });
  request();
  assert.equal(commands.pending(0).length, 0, 'new request supersedes old same-action correlation');
});

test('pose matching requires the final active owner, measured movement and actual state', () => {
  const commands = createGameplayCommands();
  const recorder = createMotionRecorder({ onEvent: commands.observe });
  const state = createDuelState(['shaq', 'chuck'], 42, 1, 'live');
  const id = recorder.event('command.requested', {}, { slot: 0, action: 'defense_left' });
  const pose: AnimationObservation = {
    mode: 'idle',
    defense: 'left',
    phase: { remaining: 0, push: 0, ball: 0 },
    layers: { arms: 'ball-hand-ik' },
    locomotion: null,
  };
  assert.equal(matchesGameplayPose(commands.view(0)[0], pose, state), false);
  recorder.event('command.executed', {}, { slot: 0, commandId: id });
  assert.equal(
    matchesGameplayPose(commands.view(0)[0], pose, state),
    false,
    'a pose label with ball IK is not defensive arm execution',
  );
  pose.layers.arms = 'defensive-arm-ik';
  assert.equal(matchesGameplayPose(commands.view(0)[0], pose, state), true);
  const push = recorder.event('command.requested', {}, { slot: 0, action: 'defense_forearm' });
  recorder.event('command.executed', {}, { slot: 0, commandId: push });
  pose.layers.arms = 'imported-push:SHAQ_PUSH_FOREARM_RIGHT_V01';
  assert.equal(matchesGameplayPose(commands.view(0)[0], pose, state), false, 'another pose');
  pose.defense = 'forearm';
  assert.equal(matchesGameplayPose(commands.view(0)[0], pose, state), true, 'filmed arms count');
  const up = recorder.event('command.requested', {}, { slot: 0, action: 'defense_up' });
  recorder.event('command.executed', {}, { slot: 0, commandId: up });
  pose.defense = 'up';
  pose.layers.arms = 'imported-defense-frames:SHAQ_DEFENSE_SEQUENCE_V01';
  assert.equal(
    matchesGameplayPose(commands.view(0)[0], pose, state),
    true,
    'both arms held on filmed stance frames count',
  );
  const shot = recorder.event('command.requested', {}, { slot: 0, action: 'shoot_charge' });
  recorder.event('command.executed', {}, { slot: 0, commandId: shot });
  pose.layers.arms = 'ball-hand-ik';
  assert.equal(matchesGameplayPose(commands.view(0)[0], pose, state), false);
  state.players[0].charge = 0.5;
  assert.equal(matchesGameplayPose(commands.view(0)[0], pose, state), true);
  state.owner = -1;
  assert.equal(matchesGameplayPose(commands.view(0)[0], pose, state), false);
});

test('a recording lists every command as control, action and the animation that ran, across sessions', () => {
  const recorder = createMotionRecorder();
  const clock = { revision: 1, tick: 0, simulationTime: 1 };
  recorder.setClock(() => clock);
  const at = (time: number) => (clock.simulationTime = time);
  const pose = (legs: string, defense = 'ready') => ({
    mode: 'post',
    defense,
    layers: { legs, torso: 'imported-defense', arms: 'defensive-arm-ik' },
  });
  const control = { LS: '0.92 left, left of opponent', RS: 'neutral', buttons: ['STANCE'] };
  const id = recorder.event(
    'command.requested',
    { control },
    { slot: 0, action: 'stance_or_special' },
  );
  recorder.event('command.accepted', {}, { slot: 0, commandId: id });
  recorder.event('animation.active', pose('before-the-command'), { slot: 0 });
  recorder.event('command.executed', {}, { slot: 0, commandId: id });
  at(1.1);
  recorder.event('animation.active', pose('stance-clip'), { slot: 0, commandId: id });
  at(1.4);
  recorder.event('animation.active', pose('gait'), { slot: 0 });
  recorder.event('animation.active', pose('gait', 'brace'), { slot: 0 });
  recorder.event('animation.active', pose('other-player'), { slot: 1 });
  at(1.6);
  recorder.event('animation.ended', pose('walk'), { slot: 0, commandId: id });
  recorder.event('animation.active', pose('walk'), { slot: 0 });
  // A reset starts a new live history; the exported recording keeps both sides of it.
  clock.revision = 2;
  at(0);
  recorder.event('session.begin');
  const rejected = recorder.event('command.requested', {}, { slot: 1, action: 'jump' });
  recorder.event(
    'command.rejected',
    {},
    { slot: 1, commandId: rejected, action: 'jump', reason: 'staggering' },
  );
  const { actions, events } = recorder.export(true);
  assert.deepEqual(actions, summarizeCommands(events));
  assert.deepEqual(actions, [
    {
      id,
      player: 'P1',
      revision: 1,
      at: 1,
      control,
      action: 'stance_or_special',
      result: 'accepted',
      reason: null,
      executedAt: 1,
      animation: {
        from: 1.1,
        to: 1.6,
        seconds: 0.5,
        mode: 'post',
        defense: 'ready',
        legs: ['stance-clip', 'gait'],
        torso: ['imported-defense'],
        arms: ['defensive-arm-ik'],
      },
    },
    {
      id: rejected,
      player: 'P2',
      revision: 2,
      at: 0,
      control: null,
      action: 'jump',
      result: 'rejected',
      reason: 'staggering',
      executedAt: null,
      animation: null,
    },
  ]);
});

test('disabled production recorder never invokes its projection', () => {
  let observed = 0;
  const recorder = createMotionRecorder({ enabled: false, onEvent: () => observed++ });
  recorder.event('command.requested', {}, { slot: 0, action: 'move' });
  assert.equal(observed, 0);
});
