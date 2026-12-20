// Mock backend: behaves like the real API but keeps data in the browser.
import { seedState } from '../mockData.js';
import { validateStaff } from '../utils/validation.js';
import { ApiError } from './errors.js';

const CLAIM_HOURS = 48;
const STORE_KEY = 'tys-mock-state-v1';
const SESSION_KEY = 'tys-session'; // per tab, so each tab can be a different person

let memoryState = null;
let memorySession = null;

const wait = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));
const clone = (value) => JSON.parse(JSON.stringify(value));
const newId = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------- storage ----------
function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const state = JSON.parse(raw);
      // Update the original B-304 demo profile without resetting gifts or custom residents.
      const profile = seedState.residents.find(r => r.flat === 'B-304');
      const saved = state.residents.find(r => r.flat === profile.flat && r.id === `r-${r.name.toLowerCase()}`);
      if (saved && saved.id !== profile.id) {
        const oldId = saved.id;
        saved.id = profile.id;
        saved.name = profile.name;
        for (const staff of state.staff) {
          staff.claimedBy = staff.claimedBy.map(id => id === oldId ? saved.id : id);
        }
        const session = readSession();
        if (session?.userId === oldId) writeSession({ ...session, userId: saved.id });
        save(state);
      }
      return state;
    }
  } catch {
    /* storage blocked: fall back to memory */
  }
  return memoryState ? clone(memoryState) : clone(seedState);
}

function save(state) {
  memoryState = clone(state);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

function readSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* ignore */
  }
  return memorySession;
}

function writeSession(session) {
  memorySession = session;
  try {
    if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

// ---------- helpers ----------
function requireRole(state, role) {
  const session = readSession();
  if (!session) throw new ApiError('NOT_SIGNED_IN', 'Please sign in again.');
  if (session.role !== role) throw new ApiError('FORBIDDEN', 'You don’t have access to this.');
  if (role === 'resident') {
    const me = state.residents.find((r) => r.id === session.userId);
    if (!me) throw new ApiError('NOT_SIGNED_IN', 'Please sign in again.');
    return me;
  }
  return null;
}

// ---------- session ----------
export function getSession() {
  const state = load();
  const session = readSession();
  if (!session) return null;
  if (session.role === 'organizer') return { role: 'organizer', user: { name: 'Organizer' } };
  const user = state.residents.find((r) => r.id === session.userId);
  return user ? { role: 'resident', user } : null;
}

export async function signIn({ role, name, flat, budget }) {
  await wait();
  if (role === 'organizer') {
    writeSession({ role: 'organizer' });
    return getSession();
  }
  if (!name?.trim() || !flat?.trim()) throw new ApiError('INVALID', 'Enter your name and flat number.');
  const state = load();
  const cleanFlat = flat.trim().toUpperCase();
  let me = state.residents.find(
    (r) => r.name.toLowerCase() === name.trim().toLowerCase() && r.flat === cleanFlat,
  );
  if ((!me || budget !== undefined) && ![300, 500, 1000, 1500].includes(Number(budget))) {
    throw new ApiError('INVALID', 'Choose a listed budget.');
  }
  if (!me) {
    me = { id: newId('r'), name: name.trim(), flat: cleanFlat, budget: Number(budget) };
    state.residents.push(me);
  } else if (budget) {
    me.budget = Number(budget);
  }
  save(state);
  writeSession({ role: 'resident', userId: me.id });
  return getSession();
}

export async function signOut() {
  writeSession(null);
}

export async function getDemoResidents() {
  return load().residents;
}

// ---------- event ----------
export async function getEvent() {
  await wait(100);
  return load().event;
}

export async function updateEvent(details) {
  await wait();
  const state = load();
  requireRole(state, 'organizer');
  if (!details.name?.trim()) throw new ApiError('INVALID', 'Give the event a name.');
  if (!details.giftDeadline || !details.handoverDate || details.handoverDate < details.giftDeadline) {
    throw new ApiError('INVALID', 'Choose a handover date on or after the gift deadline.');
  }
  state.event = {
    ...state.event,
    name: details.name.trim(),
    giftDeadline: details.giftDeadline,
    handoverDate: details.handoverDate,
    perFlatLimit: Math.max(1, Number(details.perFlatLimit) || 1),
  };
  save(state);
  return state.event;
}

// ---------- staff and wishes (organizer) ----------
export async function addStaff(input) {
  await wait();
  const state = load();
  requireRole(state, 'organizer');
  const problem = validateStaff(input);
  if (problem) throw new ApiError('INVALID', problem);

  if (input.submissionId && state.staff.some(member => member.submissionId === input.submissionId)) {
    throw new ApiError('CONFLICT', 'This staff submission was already saved.');
  }

  const id = newId('st');
  const member = {
    id,
    submissionId: input.submissionId,
    name: input.name.trim(),
    role: input.role.trim(),
    createdAt: Date.now(),
    status: 'open',
    claimedWishId: null,
    claimedBy: [],
    claimExpiresAt: null,
    labelCode: null,
    wishes: (input.wishes ?? []).map((wish, i) => ({
      id: `${id}-w${i + 1}`, item: wish.title.trim(), price: wish.price, note: wish.note?.trim() || null,
    })),
  };
  state.staff.push(member);
  save(state);
  return member;
}
function resetClaim(s) {
  s.status = 'open';
  s.claimedWishId = null;
  s.claimedBy = [];
  s.claimExpiresAt = null;
  s.labelCode = null;
}

function expireClaims(state) {
  const now = Date.now();
  let changed = false;
  for (const s of state.staff) {
    if (['claimed', 'assigned'].includes(s.status) && s.claimExpiresAt && s.claimExpiresAt < now) {
      resetClaim(s);
      changed = true;
    }
  }
  if (changed) state.shortfalls = [];
  return changed;
}

function nextLabel(state) {
  state.labelCounter += 1;
  return `THANKS-${String(state.labelCounter).padStart(2, '0')}`;
}

function setClaim(state, s, wishId, residentIds) {
  s.status = 'claimed';
  s.claimedWishId = wishId;
  s.claimedBy = residentIds;
  s.claimExpiresAt = Date.now() + CLAIM_HOURS * 60 * 60 * 1000;
  s.labelCode = nextLabel(state);
}

const isTaken = (s) => s.status !== 'open';
const staffClaimedBy = (state, residentId) => state.staff.find((s) => isTaken(s) && s.claimedBy.includes(residentId));
const residentName = (state, id) => state.residents.find((r) => r.id === id)?.name ?? 'Unknown';

const spendingLimit = resident => resident.budget === 1500 ? Infinity : resident.budget;

// ---------- residents ----------
export async function listWishes() {
  await wait();
  const state = load();
  const me = requireRole(state, 'resident');
  if (expireClaims(state)) save(state);

  const open = state.staff
    .filter((s) => s.status === 'open')
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((s) => ({
      id: s.id,
      name: s.name,
      role: s.role,
      wishes: s.wishes.filter(w => w.price <= spendingLimit(me)),
    }));

  const visible = open.filter((s) => s.wishes.length > 0);
  return { budget: me.budget, staff: visible, hiddenCount: open.length - visible.length };
}

export async function claimWish(staffId, wishId) {
  await wait(400);
  // Everything below runs without pausing, like a single conditional write in DynamoDB.
  const state = load();
  const me = requireRole(state, 'resident');
  expireClaims(state);

  if (staffClaimedBy(state, me.id)) {
    throw new ApiError('ALREADY_HAS_GIFT', 'You already have a gift. Check My gift for the drop-off details.');
  }
  const flatmates = state.residents.filter((r) => r.flat === me.flat).map((r) => r.id);
  const flatClaims = state.staff.filter((s) => isTaken(s) && s.claimedBy.some((id) => flatmates.includes(id)));
  if (flatClaims.length >= state.event.perFlatLimit) {
    throw new ApiError('FLAT_LIMIT', `Flat ${me.flat} has already picked ${flatClaims.length} gift(s), which is the limit.`);
  }

  const s = state.staff.find((x) => x.id === staffId);
  if (!s) throw new ApiError('NOT_FOUND', 'That staff member no longer exists.');
  if (s.status !== 'open') throw new ApiError('ALREADY_TAKEN', `${s.name}’s gift was just claimed by someone else.`);
  const wish = s.wishes.find((w) => w.id === wishId);
  if (!wish) throw new ApiError('NOT_FOUND', 'That wish no longer exists.');
  if (wish.price > spendingLimit(me)) throw new ApiError('OVER_BUDGET', 'That wish is above your budget.');

  setClaim(state, s, wish.id, [me.id]);
  save(state);
  return { staffId: s.id, labelCode: s.labelCode, claimExpiresAt: s.claimExpiresAt };
}


export async function releaseClaim(labelCode) {
  await wait();
  const state = load();
  const me = requireRole(state, 'resident');
  if (expireClaims(state)) save(state);
  const member = staffClaimedBy(state, me.id);
  if (!member || member.labelCode !== labelCode) {
    throw new ApiError('NO_GIFT', 'This pick is no longer active.');
  }
  if (member.status === 'received' || member.claimedBy.length > 1) {
    throw new ApiError('CANNOT_RELEASE', 'Shared and received gifts cannot be released.');
  }
  resetClaim(member);
  state.shortfalls = [];
  save(state);
  return { released: true };
}

export async function getMyGift() {
  await wait(150);
  const state = load();
  const me = requireRole(state, 'resident');
  if (expireClaims(state)) save(state);
  const s = staffClaimedBy(state, me.id);
  if (!s) return null;
  const wish = s.wishes.find((w) => w.id === s.claimedWishId);
  return {
    staffId: s.id,
    staffName: s.name,
    staffRole: s.role,
    wish,
    labelCode: s.labelCode,
    status: s.status,
    claimExpiresAt: s.claimExpiresAt,
    group: s.claimedBy.length > 1,
    partners: s.claimedBy.filter((id) => id !== me.id).map((id) => residentName(state, id)),
  };
}

// Organizer responses exclude buyers and their selected wish.
function organizerStaff(s) {
  return {
    staffId: s.id, displayName: s.name, role: s.role, status: s.status.toUpperCase(),
    labelCode: s.labelCode, createdAt: s.createdAt,
    hasAffordableWish: s.wishes.some(w => w.price <= 500),
    wishes: s.wishes.map(w => ({ wishId: w.id, title: w.item, price: w.price })),
  };
}

async function organizerState() {
  await wait();
  const state = load();
  requireRole(state, 'organizer');
  if (expireClaims(state)) save(state);
  return state;
}

export async function listStaff() {
  const state = await organizerState();
  const staff = state.staff.map(organizerStaff);
  const summary = { total: staff.length, open: 0, claimed: 0, assigned: 0, received: 0, missingAffordableWish: 0 };
  for (const member of staff) {
    summary[member.status.toLowerCase()]++;
    if (!member.hasAffordableWish) summary.missingAffordableWish++;
  }
  const shortfalls = (state.shortfalls || []).filter(gap =>
    staff.some(s => s.staffId === gap.staffId && s.status === 'OPEN'));
  return { staff, summary, shortfalls };
}

export async function markReceived({ labelCode }) {
  const state = await organizerState();
  const code = labelCode.replace(/\s/g, '').toUpperCase();
  const member = state.staff.find(s => s.labelCode === code);
  if (!member) throw new ApiError('LABEL_NOT_FOUND', 'No gift matches that label. Check the code and try again.');
  if (member.status === 'received') throw new ApiError('ALREADY_RECEIVED', 'This gift was already received.');
  member.status = 'received';
  member.claimExpiresAt = null;
  save(state);
  return { staff: organizerStaff(member) };
}

export async function fillGaps() {
  const state = await organizerState();
  const pending = state.staff.filter(s => s.status === 'open')
    .map(member => ({ member, wish: [...member.wishes].sort((a, b) => a.price - b.price)[0] }))
    .sort((a, b) => b.wish.price - a.wish.price || a.member.createdAt - b.member.createdAt);

  // Reserve occupied flat slots, then keep the largest available budgets per flat.
  const slots = new Map(state.residents.map(r => [r.flat, state.event.perFlatLimit]));
  for (const member of state.staff) {
    const flats = new Set(state.residents.filter(r => member.claimedBy.includes(r.id)).map(r => r.flat));
    for (const flat of flats) slots.set(flat, slots.get(flat) - 1);
  }
  const pool = state.residents.filter(r => !staffClaimedBy(state, r.id))
    .sort((a, b) => b.budget - a.budget)
    .filter(r => {
      if (slots.get(r.flat) <= 0) return false;
      slots.set(r.flat, slots.get(r.flat) - 1);
      return true;
    }).reverse();

  let assigned = 0;
  let groupGifts = 0;
  const shortfalls = [];
  for (const { member, wish } of pending) {
    let needed = wish.price;
    const available = [...pool];
    const group = [];
    while (needed > 0 && available.length) {
      // Take the smallest sufficient budget, or the largest contribution left.
      const index = available.findIndex(r => spendingLimit(r) >= needed);
      const [resident] = available.splice(index, 1);
      group.push(resident);
      needed -= spendingLimit(resident);
    }
    if (needed > 0) {
      shortfalls.push({ staffId: member.id, displayName: member.name, wishTitle: wish.item, needed });
      continue;
    }
    for (const resident of group) pool.splice(pool.indexOf(resident), 1);
    setClaim(state, member, wish.id, group.map(r => r.id));
    member.status = 'assigned';
    assigned++;
    if (group.length > 1) groupGifts++;
  }
  state.event.phase = 'ASSIGNED';
  state.shortfalls = shortfalls;
  save(state);
  return { assigned, groupGifts, shortfalls };
}
