// Shared rules for online friend duels (used by the cloud code, the duel screen and the tests).
// A duel room lives at duelRooms/<id>: { host, guest, hostName, guestName, seed, target, status, created, t0, ev: { <pushId>: { u, n, i, t } }, left: { <uid>: true } }.
// Both players run the same DuelEngine on the same seed and replay the same list of answers, so there is nothing to keep in step but that list (see engine/duelsync.js).

export const INVITE_TTL_MS = 120000;                 // an invite nobody answered for this long is dropped
export const COUNTDOWN_STEPS = [650, 650, 650, 500];  // "3", "2", "1", "GO!" - same timing as the local duel
export const COUNTDOWN_MS = COUNTDOWN_STEPS.reduce((a, b) => a + b, 0); // from t0 (the moment the guest accepted) to the first problem
export const LOCK_MS = 1000;                          // a wrong answer locks you out for this long
export const GRACE_MS = 10000;                        // how long to wait for a disconnected opponent before they forfeit
export const ROOM_ID = /^[-A-Za-z0-9_]{15,30}$/;
export const TARGETS = [5, 10, 15, 20];

export const cleanTarget = (v) => (TARGETS.includes(Number(v)) ? Number(v) : 10);
// what the database accepts for an incoming room or invite (3 to 30); the app itself only offers TARGETS
export const clampTarget = (v) => (Number.isInteger(Number(v)) && Number(v) >= 3 && Number(v) <= 30 ? Number(v) : 10);
export const roomSeed = () => (Math.random() * 2 ** 32) >>> 0;

export const playerIndex = (room, uid) => (!room ? -1 : uid === room.host ? 0 : uid === room.guest ? 1 : -1);
export const opponentUid = (room, uid) => (playerIndex(room, uid) === 0 ? room.guest : room.host);
export const opponentName = (room, uid) => String((playerIndex(room, uid) === 0 ? room.guestName : room.hostName) || 'Player');

// An invite is only worth showing while it is fresh (ts is server time).
export const isFresh = (inv, now) => !!inv && Number.isFinite(Number(inv.ts)) && now - Number(inv.ts) < INVITE_TTL_MS && now - Number(inv.ts) > -60000;

export function inviteList(value) {
  return Object.entries(value || {})
    .filter(([, v]) => v && typeof v === 'object' && ROOM_ID.test(String(v.room || '')))
    .map(([from, v]) => ({ from, name: String(v.name || 'Player').slice(0, 16), room: v.room, ts: Number(v.ts) || 0, target: clampTarget(v.target) }))
    .sort((a, b) => b.ts - a.ts);
}

// If both players press REMATCH at once, two rooms exist. The player with the smaller id keeps hosting; the other drops their own request and accepts.
export const keepsHostingRematch = (myUid, theirUid) => String(myUid) < String(theirUid);
