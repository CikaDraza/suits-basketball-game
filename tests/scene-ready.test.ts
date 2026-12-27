import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import { isSimulationRunning } from '../src/game/simulation/isSimulationRunning';
import { useGameStore } from '../src/game/state/gameStore';
import { sceneLoaderVisible, useSceneStore } from '../src/game/state/sceneStore';
import { close, court, dt, input } from './helpers/court';

const loader = () =>
  sceneLoaderVisible(useGameStore.getState().screen, useSceneStore.getState().ready);
const full = config.inbound.positionTime;

test('entered before the scene is drawn, the inbound clock and the commands wait for it', async (t) => {
  const { setup, step } = await court(t, true);
  setup('shaq');
  // New Duel pressed while the players and the ball are still loading.
  useSceneStore.setState({ ready: false });
  useGameStore.getState().startSession({ kind: 'duel' });
  assert.equal(loader(), true, 'the ring shows');
  assert.equal(isSimulationRunning(), false);
  step(1);
  // The stance stands for every command here: the jump only goes up for a ball in play.
  input().setAction('actionB', true);
  step(60);
  assert.equal(duel.time, 0, 'a second of loading costs the game no time');
  assert.equal(duel.inboundClock, full);
  assert.equal(duel.players[0].mode, 'idle', 'and no command acts');

  // The first frame with both players and the ball opens the game.
  useSceneStore.getState().setReady(true);
  assert.equal(loader(), false);
  step(1);
  close(duel.inboundClock, full - dt, 1e-6);
  step(10);
  assert.equal(duel.players[0].mode, 'idle', 'a press from the loading time is dropped');
  input().setAction('actionB', false);
  step(1);
  input().setAction('actionB', true);
  step(3);
  assert.equal(duel.players[0].mode, 'post', 'a press after the entry acts');
});

test('a New Duel or Back to Business with the scene already drawn starts at once', async (t) => {
  const { setup, step } = await court(t, true);
  setup('shaq');
  useGameStore.getState().pause();
  assert.equal(isSimulationRunning(), false, 'the menu holds the game');
  useGameStore.getState().resume();
  assert.equal(loader(), false);
  assert.equal(isSimulationRunning(), true, 'Back to Business resumes at once');
  useGameStore.getState().pause();
  useGameStore.getState().startSession({ kind: 'duel' });
  assert.equal(loader(), false, 'no ring');
  assert.equal(isSimulationRunning(), true, 'New Duel enters at once');
  step(1);
  close(duel.inboundClock, full - dt, 1e-6);
});

test('a model that still has to load stops the game behind the ring again', async (t) => {
  const { setup, step } = await court(t, true);
  setup('shaq');
  const time = duel.time;
  useSceneStore.getState().setReady(false);
  assert.equal(loader(), true);
  step(30);
  assert.equal(duel.time, time);
  useSceneStore.getState().setReady(true);
  step(1);
  assert.ok(duel.time > time);
});
