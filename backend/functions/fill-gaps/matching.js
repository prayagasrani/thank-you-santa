// Largest remainders allocate whole rupees without exceeding any cap.
function split(price, members) {
  const total = members.reduce((sum, m) => sum + m.budget, 0);
  if (price > total || price <= 0) throw new RangeError('Invalid gift price');
  const parts = members.map(({ userId, budget }) => ({
    userId, share: Math.floor(price * budget / total), remainder: price * budget % total,
  })).sort((a, b) => b.remainder - a.remainder || a.userId.localeCompare(b.userId));
  const left = price - parts.reduce((sum, p) => sum + p.share, 0);
  return parts.map(({ userId, share }, i) => ({ userId, share: share + Number(i < left) }));
}

// Hungarian assignment. Rows are staff, columns are available gifts (including
// empty slots for shortages). Reassign earlier matches to improve total value.
function minimize(rows, columns, cost) {
  const u = Array(rows + 1).fill(0), v = Array(columns + 1).fill(0);
  const owner = Array(columns + 1).fill(0), prev = Array(columns + 1);
  for (let i = 1; i <= rows; i++) {
    owner[0] = i;
    let j = 0;
    const used = new Set(), distance = Array(columns + 1).fill(Infinity);
    do {
      used.add(j);
      const r = owner[j];
      let delta = Infinity, next;
      for (let k = 1; k <= columns; k++) {
        if (used.has(k)) continue;
        const d = cost(r - 1, k - 1) - u[r] - v[k];
        if (d < distance[k]) { distance[k] = d; prev[k] = j; }
        if (distance[k] < delta) { delta = distance[k]; next = k; }
      }
      for (let k = 0; k <= columns; k++) {
        if (used.has(k)) { u[owner[k]] += delta; v[k] -= delta; }
        else distance[k] -= delta;
      }
      j = next;
    } while (owner[j]);
    while (j) { owner[j] = owner[prev[j]]; j = prev[j]; }
  }
  const result = [];
  for (let j = 1; j <= columns; j++) if (owner[j]) result[owner[j] - 1] = j - 1;
  return result;
}

function plan(items, budgets) {
  const locked = new Set(items.filter(x => x.SK.startsWith('FLAT#')).map(x => x.SK.slice(5)));
  const members = items.filter(x => x.SK.startsWith('MEMBER#'));
  for (const m of members) if (m.claimedStaffId) locked.add(m.flat);
  const available = members.filter(m => m.flat && budgets.includes(m.budget))
    .sort((a, b) => b.budget - a.budget || a.SK.localeCompare(b.SK))
    .filter(m => {
      if (locked.has(m.flat)) return false;
      locked.add(m.flat);
      return true;
    });
  const staff = items.filter(x => x.SK.startsWith('STAFF#') && x.status === 'OPEN')
    .map(person => {
      const wishes = [...person.wishes].sort((a,b) => b.price - a.price);
      return { person, wishes, cheapest: wishes.at(-1) };
    }).sort((a,b) => b.cheapest.price - a.cheapest.price ||
      (a.person.createdAt ?? '').localeCompare(b.person.createdAt ?? '') || a.person.SK.localeCompare(b.person.SK));

  // Without eligible residents every open staff member needs the full
  // cheapest price. Skip constructing an all-empty assignment matrix.
  if (!available.length) {
    return { assignments: [], shortfalls: staff.map(({ person, cheapest }) => ({
      staffId: person.staffId, displayName: person.displayName, wishTitle: cheapest.title, needed: cheapest.price,
    })) };
  }

  // Every minimum is <= 500. Only 300-budget flats can need a partner.
  const small = available.filter(m => m.budget === 300);
  const slots = available.filter(m => m.budget >= 500).map(m => [m]);
  const easy = staff.filter(s => s.cheapest.price <= 300).length;
  const pairs = Math.max(0, Math.min(staff.length - easy - slots.length, Math.floor((small.length - easy) / 2)));
  for (let i = 0; i < pairs; i++) slots.push(small.splice(0, 2));
  for (const m of small) slots.push([m]);
  slots.sort((a,b) => a.length * a[0].budget - b.length * b[0].budget);
  const caps = slots.map(group => group.reduce((sum,m) => sum + m.budget, 0));
  const n = staff.length;
  const wish = (i,j) => staff[i].wishes.find(w => w.price <= caps[j]);
  // A missed gift costs more than all possible priority and price differences.
  const priority = 5001 * (n + 1);
  const choice = minimize(n, Math.max(n, slots.length), (i,j) => {
    const w = wish(i,j);
    return w ? -w.price : priority * (n * n + n + 1 - i);
  });
  const assignments = [], uncovered = [], used = new Set();
  staff.forEach(({ person, cheapest }, i) => {
    const j = choice[i], selected = wish(i,j);
    if (!selected) return uncovered.push({ person, cheapest });
    used.add(j);
    assignments.push({ person, wish: selected, members: slots[j] });
  });
  let spare = caps.reduce((sum, cap, j) => sum + (used.has(j) ? 0 : cap), 0);
  const shortfalls = uncovered.map(({ person, cheapest }) => {
    const credit = Math.min(spare, cheapest.price);
    spare -= credit;
    return { staffId: person.staffId, displayName: person.displayName, wishTitle: cheapest.title, needed: cheapest.price - credit };
  });
  return { assignments, shortfalls };
}

module.exports = { plan, split };
