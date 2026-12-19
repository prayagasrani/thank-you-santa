const test = require('node:test');
const assert = require('node:assert/strict');
let validateWishes;
test.before(async () => {
  ({ validateWishes } = await import('../shared/nodejs/wishValidation.mjs'));
});

const existing = [
  { wishId: 'w1', title: 'Blanket', price: 900 },
  { wishId: 'w2', title: 'Thermos', price: 700 },
];

test('an affordable wish is required for every list size', () => {
  assert.equal(validateWishes(existing.slice(0, 1)).error.code, 'NEEDS_AFFORDABLE_WISH');
  assert.equal(validateWishes(existing).error.code, 'NEEDS_AFFORDABLE_WISH');
  const third = { title: 'Shawl', price: 501 };
  assert.equal(validateWishes([...existing, third]).error.code, 'NEEDS_AFFORDABLE_WISH');
  assert.deepEqual(validateWishes([...existing, { ...third, price: 500 }]), { hasAffordableWish: true });
});

test('an existing affordable wish counts when appending a new wish', () => {
  const wishes = [{ title: 'Scarf', price: 300 }, ...existing];
  assert.deepEqual(validateWishes(wishes), { hasAffordableWish: true });
  assert.equal(validateWishes([...wishes, { title: 'Cap', price: 200 }]).error.code, 'TOO_MANY_WISHES');
});

test('invalid appended wish identifies the field before checking affordability', () => {
  const { error } = validateWishes([...existing, { title: 'Shawl', price: 700.5 }]);
  assert.equal(error.code, 'VALIDATION_ERROR');
  assert.equal(error.details.field, 'wishes[2].price');
});
