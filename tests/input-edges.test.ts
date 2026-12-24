import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  getInputResetVersion,
  takeButtonEdges,
  takeTouchSkillSamples,
  useInputStore,
} from '../src/game/state/inputStore';

beforeEach(() => useInputStore.getState().flush());

test('short action and hand taps survive until the simulation consumes their edges', () => {
  const input = useInputStore.getState();
  input.setAction('handRight', true);
  input.setAction('handRight', true);
  input.setAction('handRight', false);
  input.setAction('actionB', true);
  input.setAction('actionB', false);
  input.setAction('inbound', true);
  input.setAction('inbound', false);
  assert.equal(useInputStore.getState().handRight, false);
  assert.deepEqual(takeButtonEdges(), [
    { action: 'handRight', active: true },
    { action: 'handRight', active: false },
    { action: 'actionB', active: true },
    { action: 'actionB', active: false },
    { action: 'inbound', active: true },
    { action: 'inbound', active: false },
  ]);
  assert.deepEqual(takeButtonEdges(), [], 'edges have one consumer and drain once');
});

test('flushing clears movement, held actions and queued taps while invalidating pad gates', () => {
  const input = useInputStore.getState();
  const version = getInputResetVersion();
  input.setAxis(0.5, -0.5);
  input.setAction('handLeft', true);
  input.setAction('actionA', true);
  input.setAction('inbound', true);
  input.setSkillAxis(0, 0, 'down');
  input.setSkillAxis(0.6, -0.8, 'change');
  input.setAction('sprint', true);
  input.flush();
  assert.equal(getInputResetVersion(), version + 1);
  const state = useInputStore.getState();
  assert.equal(state.moveX, 0);
  assert.equal(state.moveZ, 0);
  assert.equal(state.handLeft, false);
  assert.equal(state.actionA, false);
  assert.equal(state.inbound, false);
  assert.equal(state.sprint, false);
  assert.equal(state.skillTouchActive, false);
  assert.deepEqual(state.skill, { x: 0, z: 0 });
  assert.deepEqual(takeButtonEdges(), []);
  assert.deepEqual(takeTouchSkillSamples(), []);
});

test('RS preserves a short flick and its neutral edge while cancellation discards it', () => {
  const input = useInputStore.getState();
  input.setAxis(-0.5, 0.4);
  input.setSkillAxis(0, 0, 'down');
  input.setSkillAxis(0.6, -0.8, 'change');
  input.setSkillAxis(0, -0, 'up');
  assert.deepEqual(useInputStore.getState().skill, { x: 0, z: 0 });
  assert.deepEqual(takeTouchSkillSamples(), [
    { vector: { x: 0, z: 0 }, cancelled: false },
    { vector: { x: 0.6, z: -0.8 }, cancelled: false },
    { vector: { x: 0, z: 0 }, cancelled: false },
  ]);

  input.setSkillAxis(0, 0, 'down');
  input.setSkillAxis(1, 0, 'change');
  assert.equal(useInputStore.getState().skillTouchActive, true);
  input.setSkillAxis(-0, -0, 'cancel');
  assert.deepEqual(takeTouchSkillSamples(), [{ vector: { x: 0, z: 0 }, cancelled: true }]);
  const { skill, skillTouchActive, moveX, moveZ } = useInputStore.getState();
  assert.deepEqual(skill, { x: 0, z: 0 });
  assert.equal(skillTouchActive, false);
  assert.deepEqual([moveX, moveZ], [-0.5, 0.4]);
});
