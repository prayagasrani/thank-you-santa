import { staffCards, BUDGETS, affordable, pickingClosed } from '../../../backend/layers/wish-list/nodejs/cards.mjs';
// Mock backend: behaves like the real API but keeps data in the browser.
import { seedState } from '../mockData';
import { validateStaff } from '../utils/validation';
import { ApiError } from './errors';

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
    if (raw) return JSON.parse(raw);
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
  const session = readSession();
  if (!session) return null;
  if (session.role === 'organizer') return { role: 'organizer', user: { name: 'Organizer' } };
  const user = load().residents.find((r) => r.id === session.userId);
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
  if (!me) {
    if (!BUDGETS.includes(Number(budget))) throw new ApiError('INVALID', 'Choose a valid budget.');
    me = { id: newId('r'), name: name.trim(), flat: cleanFlat, budget: Number(budget) };
    state.residents.push(me);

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
    if (s.status === 'claimed' && s.claimExpiresAt && s.claimExpiresAt <= now) {
      resetClaim(s);
      changed = true;
    }
  }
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

const isTaken = (s) => s.status === 'claimed' || s.status === 'received';
const staffClaimedBy = (state, residentId) => state.staff.find((s) => isTaken(s) && s.claimedBy.includes(residentId));
const residentName = (state, id) => state.residents.find((r) => r.id === id)?.name ?? 'Unknown';

// ---------- residents ----------
export async function listWishes() {
  await wait();
  const state = load();
  const me = requireRole(state, 'resident');
  if (expireClaims(state)) save(state);

  const open = state.staff.filter(s => s.status === 'open').map(s => ({
    staffId: s.id, displayName: s.name, role: s.role, status: 'OPEN',
    createdAt: new Date(s.createdAt).toISOString(),
    wishes: s.wishes.map(w => ({ wishId: w.id, title: w.item, price: w.price, note: w.note ?? null })),
  }));
  const closed = pickingClosed(state.event);
  const staff = closed ? [] : staffCards(open, me.budget);
  return { phase: state.event.phase ?? 'PICKING', budget: me.budget, closed, staff };
}

export async function claimWish(staffId, wishId) {
  await wait(400);
  // Everything below runs without pausing, like a single conditional write in DynamoDB.
  const state = load();
  const me = requireRole(state, 'resident');
  expireClaims(state);

  const existing = staffClaimedBy(state, me.id);
  if (existing?.status === 'claimed' && existing.id === staffId && existing.claimedWishId === wishId) {
    return { staffId, labelCode: existing.labelCode, claimExpiresAt: existing.claimExpiresAt };
  }
  if (existing) {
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
  if (!affordable(wish.price, me.budget)) throw new ApiError('OVER_BUDGET', 'This wish is above your budget.');
  if (pickingClosed(state.event)) throw new ApiError('PICKING_CLOSED', 'Gift selection has closed.');
  setClaim(state, s, wish.id, [me.id]);
  save(state);
  return { staffId: s.id, labelCode: s.labelCode, claimExpiresAt: s.claimExpiresAt };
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
