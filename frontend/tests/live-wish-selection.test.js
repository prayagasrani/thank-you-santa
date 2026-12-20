import test from 'node:test';
import assert from 'node:assert/strict';
import { claimBlockMessage, selectionChange } from '../src/utils/liveWishSelection.js';

const choice = { staffId: 'staff-1', name: 'Meena', wishId: 'wish-1', title: 'Scarf', price: 450, note: null };
const listWith = wish => ({ closed: false, staff: [{ staffId: choice.staffId, wishes: [wish] }] });

test('refresh keeps an unchanged selection', () => {
  assert.equal(selectionChange(choice, listWith({ ...choice, note: undefined })), null);
});

test('refresh invalidates a selection when the price or description changes', () => {
  for (const changes of [{ price: 400 }, { price: 500 }, { title: 'Gloves' }, { note: 'Wool' }]) {
    assert.match(selectionChange(choice, listWith({ ...choice, ...changes })), /confirm again/);
  }
});

test('refresh explains when a wish disappears or picking closes', () => {
  assert.match(selectionChange(choice, { closed: false, staff: [] }), /no longer available/);
  assert.match(selectionChange(choice, { closed: true, staff: [] }), /closed/);
});

test('existing personal and flat claims get distinct next steps', () => {
  assert.match(claimBlockMessage('ALREADY_HAVE_GIFT'), /drop-off label/);
  assert.match(claimBlockMessage('FLAT_ALREADY_CLAIMED'), /Your flat/);
  assert.equal(claimBlockMessage('CONFLICT'), '');
});
