import assert from 'node:assert/strict';
import test from 'node:test';
import { createSprintLatch } from '../src/components/touch-overlay/sprintLatch';
import type { TouchSlot } from '../src/game/input/controlBindings';

function fixture() {
  const sprint = createSprintLatch();
  const tap = (slot: TouchSlot, at: number, duration = 40) => {
    sprint.down(slot, at);
    sprint.up(slot, at + duration);
  };
  return { sprint, tap };
}

test('two short completed taps lock on release; the unlocking press is only a hold', () => {
  const { sprint, tap } = fixture();
  tap('r1', 0);
  assert.equal(sprint.latched, null);
  sprint.down('r1', 120);
  assert.equal(sprint.latched, null);
  sprint.up('r1', 160);
  assert.equal(sprint.latched, 'r1');

  sprint.down('r1', 250);
  assert.equal(sprint.latched, null);
  sprint.up('r1', 290);
  tap('r1', 370);
  assert.equal(sprint.latched, null);
  tap('r1', 450);
  assert.equal(sprint.latched, 'r1');
});

test('slow taps, long holds and taps across different assigned slots do not lock', () => {
  const { sprint, tap } = fixture();
  tap('r1', 0);
  tap('r1', 400);
  assert.equal(sprint.latched, null);
  tap('r1', 480, 500);
  tap('r1', 1000);
  assert.equal(sprint.latched, null);
  tap('circle', 1100);
  assert.equal(sprint.latched, null);
  tap('circle', 1200);
  assert.equal(sprint.latched, 'circle');
});

test('clearing a latch or pending tap cannot be undone by an old pointer release', () => {
  const { sprint, tap } = fixture();
  tap('l1', 0);
  sprint.down('l1', 100);
  sprint.clear();
  sprint.up('l1', 150);
  assert.equal(sprint.latched, null);
  assert.equal(sprint.slot, null);
  tap('l1', 200);
  assert.equal(sprint.latched, null);
  tap('l1', 300);
  assert.equal(sprint.latched, 'l1');
  sprint.clear();
  assert.equal(sprint.latched, null);
  assert.equal(sprint.slot, null);
});
