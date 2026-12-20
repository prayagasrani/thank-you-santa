const test = require('node:test');
const assert = require('node:assert/strict');
let staffCards, pickingClosed, BUDGETS;
test.before(async () => {
  ({ staffCards, pickingClosed, BUDGETS } = await import('../layers/wish-list/nodejs/cards.mjs'));
});

test('every budget includes the cheapest wish and exact maximum, never one rupee more', () => {
  for (const budget of BUDGETS) {
    const wishes = [1, budget - 1, budget, budget + 1].map(price => ({ price, wishId: String(price) }));
    const result = staffCards([{ status: 'OPEN', wishes }], budget);
    assert.deepEqual(result[0].wishes.map(w => w.price), [budget, budget - 1, 1]);
  }
});

test('gift deadline includes the entire last day in India', () => {
  const event = { phase: 'PICKING', giftDeadline: '2026-12-23' };
  const end = Date.parse('2026-12-24T00:00:00+05:30');
  assert.equal(pickingClosed(event, end - 1), false);
  assert.equal(pickingClosed(event, end), true);
});

test('minimum-price ordering matches eligible-flat ordering even when counts tie', () => {
  const staff = [200, 900, 400, 500, 300].map(price => ({
    staffId: String(price), status: 'OPEN', wishes: [{ wishId: 'gift', price }],
  }));
  for (const budgets of [[], [1000], [300, 500, 1000], [500, 500, 1500]]) {
    const buyers = price => budgets.filter(b => b >= price).length;
    const expected = staff.map(p => p.wishes[0].price)
      .sort((a, b) => buyers(a) - buyers(b) || b - a);
    assert.deepEqual(staffCards(staff, 1000).map(p => p.wishes[0].price), expected);
  }
});
