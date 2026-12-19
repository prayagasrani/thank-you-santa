import test from 'node:test';
import assert from 'node:assert/strict';
import { formWishes, validateStaff } from '../src/utils/validation.js';
import { createHandler } from '../../backend/functions/add-staff/index.js';

const staff = { name: 'Meena', role: 'Housekeeping', consent: true };
const handler = createHandler(() => {}, 'local');
const blank = { item: '', price: '' };
const row = price => ({ item: ' Shawl ', price: String(price) });

for (const [description, rows, code] of [
  ['blank rows', [blank, blank, blank], 'VALIDATION_ERROR'],
  ['one wish at the limit', [row(500)]],
  ['one expensive wish', [row(501)], 'NEEDS_AFFORDABLE_WISH'],
  ['two wishes with one below the limit', [row(900), blank, row(499)]],
  ['two expensive wishes with an empty row', [row(900), blank, row(800)], 'NEEDS_AFFORDABLE_WISH'],
  ['three wishes with one at the limit', [row(900), row(500), row(800)]],
  ['three expensive wishes', [row(501), row(800), row(900)], 'NEEDS_AFFORDABLE_WISH'],
  ['four wishes', [1, 2, 3, 4].map(row), 'TOO_MANY_WISHES'],
  ['missing title', [{ item: '  ', price: '40' }], 'VALIDATION_ERROR'],
  ['missing price', [row('')], 'VALIDATION_ERROR'],
  ['fractional price', [row(20.5)], 'VALIDATION_ERROR'],
  ['price at the maximum', [row(5000), row(500)]],
  ['price over the maximum', [row(5001)], 'VALIDATION_ERROR'],
  ['zero price', [row(0)], 'VALIDATION_ERROR'],
]) {
  test('form and Lambda agree on ' + description, async () => {
    const wishes = formWishes(rows);
    const message = validateStaff({ ...staff, wishes });
    const result = await handler({
      pathParameters: { eventId: 'winter' },
      requestContext: { authorizer: { jwt: { claims: { sub: 'organizer', token_use: 'id' } } } },
      body: JSON.stringify({ displayName: staff.name, role: staff.role, consent: true, wishes }),
    });
    const body = JSON.parse(result.body);
    assert.equal(result.statusCode, code ? 400 : 201);
    assert.equal(body.error?.code, code);
    assert.equal(message, body.error?.message ?? null);
    if (!code) assert.deepEqual(body.staff.wishes.map(({ title, price, note }) => ({ title, price, note })), wishes);
  });
}

for (const [field, limit] of [
  ['displayName', 80], ['role', 50], ['wishes[0].title', 100], ['wishes[0].note', 250],
]) {
  for (const length of [limit, limit + 1]) {
    test(`${field} at ${length} Unicode code points after trimming`, async () => {
      const text = '  ' + 'a'.repeat(length - 1) + '🎁  ';
      const data = { ...staff };
      const first = row(450);
      if (field === 'displayName') data.name = text;
      if (field === 'role') data.role = text;
      if (field === 'wishes[0].title') first.item = text;
      if (field === 'wishes[0].note') first.note = text;
      const wishes = formWishes([first]);
      const message = validateStaff({ ...data, wishes });
      const result = await handler({
        pathParameters: { eventId: 'winter' },
        requestContext: { authorizer: { jwt: { claims: { sub: 'organizer', token_use: 'id' } } } },
        body: JSON.stringify({ displayName: data.name, role: data.role, consent: true, wishes }),
      });
      const body = JSON.parse(result.body);
      assert.equal(result.statusCode, length === limit ? 201 : 400);
      assert.equal(message, body.error?.message ?? null);
      if (length > limit) {
        assert.equal(body.error.code, 'VALIDATION_ERROR');
        assert.equal(body.error.details.field, field);
      } else {
        const saved = body.staff;
        assert.equal(saved[field] ?? saved.wishes[0][field.split('.')[1]], text.trim());
      }
    });
  }
}
