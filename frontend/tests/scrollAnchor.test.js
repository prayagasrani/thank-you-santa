import test from 'node:test';
import assert from 'node:assert/strict';
import { captureScrollAnchor } from '../src/utils/scrollAnchor.js';

function card(top) {
  return { top, isConnected: true, getBoundingClientRect() { return { top: this.top, bottom: this.top + 200 }; } };
}

test('keeps the same card in place when cards above it appear or disappear', () => {
  const moves = [];
  const viewport = { scrollY: 500, innerHeight: 600, scrollBy: ({ top }) => moves.push(top) };
  const first = card(-40);
  const second = card(170);
  const list = { children: [card(-250), first, second] };
  const restore = captureScrollAnchor(list, viewport);
  first.top += 210;
  restore();
  assert.deepEqual(moves, [210]);
  const fallback = captureScrollAnchor(list, viewport);
  first.isConnected = false;
  second.top -= 210;
  fallback();
  assert.deepEqual(moves, [210, -210]);
});

test('no forced jump at the top, after browser anchoring or if all cards disappear', () => {
  const current = card(20);
  const list = { children: [current] };
  const viewport = { scrollY: 0, innerHeight: 600, scrollBy: assert.fail };
  assert.equal(captureScrollAnchor(list, viewport), null);
  viewport.scrollY = 500;
  const restore = captureScrollAnchor(list, viewport);
  restore();
  current.isConnected = false;
  restore();
});
