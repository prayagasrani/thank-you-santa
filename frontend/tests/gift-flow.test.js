import test from 'node:test';
import assert from 'node:assert/strict';

// Each test loads a fresh in-memory demo event.
const demo = name => import(`../src/api/mockApi.js?scenario=${name}`);
const maya = { role: 'resident', name: 'Maya', flat: 'B-304' };

test('the list and claims enforce ₹1,500 and allow a ₹1,800 gift at ₹2,000', async () => {
  const api = await demo('budget');
  await api.signIn(maya);
  const { staff } = await api.listWishes();
  assert.ok(staff.every(s => s.wishes.length && s.wishes.every(w => w.price <= 500)));
  await assert.rejects(api.claimWish('st-meena', 'st-meena-w2'), { code: 'OVER_BUDGET' });
  await api.signIn({ role: 'resident', name: 'Neha', flat: 'B-102' });
  const limited = await api.listWishes();
  assert.ok(limited.staff.every(s => s.wishes.every(w => w.price <= 1500)));
  await assert.rejects(api.claimWish('st-meena', 'st-meena-w2'), { code: 'OVER_BUDGET' });
  await api.signIn({ role: 'resident', name: 'Neha', flat: 'B-102', budget: 2000 });
  await api.claimWish('st-meena', 'st-meena-w2');
  assert.equal((await api.getMyGift()).wish.price, 1800);
});

test('release invalidates the old label and a received gift cannot be released or counted twice', async () => {
  const api = await demo('reception');
  await api.signIn(maya);
  const claim = () => api.claimWish('st-ramesh', 'st-ramesh-w2');
  const first = await claim();
  await api.releaseClaim(first.labelCode);
  const current = await claim();
  await assert.rejects(api.releaseClaim(first.labelCode), { code: 'NO_GIFT' });
  await api.signIn({ role: 'organizer' });
  await assert.rejects(api.markReceived(first), { code: 'LABEL_NOT_FOUND' });
  await api.markReceived({ labelCode: ' ' + current.labelCode.toLowerCase() + ' ' });
  await assert.rejects(api.markReceived(current), { code: 'ALREADY_RECEIVED' });
  assert.equal((await api.listStaff()).summary.received, 1);
  await api.signIn(maya);
  await assert.rejects(api.releaseClaim(current.labelCode), { code: 'CANNOT_RELEASE' });
});

test('matching preserves picks, hides buyers and is safe to repeat', async () => {
  const api = await demo('matching');
  await api.signIn(maya);
  await api.claimWish('st-ramesh', 'st-ramesh-w2');
  await api.signIn({ role: 'organizer' });
  assert.equal((await api.fillGaps()).assigned, 4);
  assert.equal((await api.fillGaps()).assigned, 0);
  const { summary, staff } = await api.listStaff();
  assert.equal(summary.claimed, 1);
  assert.equal(summary.assigned, 4);
  assert.ok(staff.every(s => !('claimedBy' in s)));
});

test('updating the B-304 demo profile preserves saved claims and custom residents', async (t) => {
  const { seedState } = await import('../src/mockData.js');
  const state = structuredClone(seedState);
  const resident = state.residents.find(r => r.flat === 'B-304');
  Object.assign(resident, { id: 'r-previous', name: 'Previous', budget: 1000 });
  state.residents.push({ id: 'r-123-custom', name: 'Other', flat: 'B-304', budget: 300 });
  state.staff[0].claimedBy = [resident.id, 'r-arjun'];
  function storage(value) {
    let raw = JSON.stringify(value);
    return { getItem: () => raw, setItem: (_, next) => { raw = next; } };
  }
  globalThis.localStorage = storage(state);
  globalThis.sessionStorage = storage({ role: 'resident', userId: resident.id });
  t.after(() => {
    delete globalThis.localStorage;
    delete globalThis.sessionStorage;
  });
  const api = await demo('saved-profile');
  assert.deepEqual(api.getSession().user, { id: 'r-maya', name: 'Maya', flat: 'B-304', budget: 1000 });
  const saved = JSON.parse(localStorage.getItem('tys-mock-state-v1'));
  assert.deepEqual(saved.staff[0].claimedBy, ['r-maya', 'r-arjun']);
  assert.deepEqual(saved.residents.at(-1), state.residents.at(-1));
});
