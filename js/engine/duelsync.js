// Turns a duel room (see js/duelroom.js) into the state of the match. Pure logic: no network, no DOM.
//
// Every answer is an event { k (push id), u (who), n (which problem), i (button), t (server time) }.
// Both phones replay ALL events, in order of server time, through the same DuelEngine and the same seed, so they always agree on who got the point.
// An answer only counts if it was about the problem that is current at that moment, so when two players tap at nearly the same time
// the earlier one (by server time) scores and the other tap is simply ignored.

import { DuelEngine } from './duel.js';
import { COUNTDOWN_MS, LOCK_MS } from '../duelroom.js';

const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

export function eventsOf(room) {
  const out = [];
  const ev = room && room.ev;
  if (!ev || typeof ev !== 'object') return out;
  for (const [k, e] of Object.entries(ev)) {
    if (!e || typeof e !== 'object') continue;
    const t = Number(e.t);
    if ((e.u !== room.host && e.u !== room.guest) || !int(e.n, 1, 500) || !int(e.i, 0, 3) || !Number.isFinite(t)) continue;
    out.push({ k, u: e.u, n: e.n, i: e.i, t });
  }
  return out;
}

export const orderEvents = (list) => list.slice().sort((a, b) => a.t - b.t || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));

// server time of "GO!"
export const startOf = (room) => (Number(room && room.t0) || 0) + COUNTDOWN_MS;

export function replay(room, events = eventsOf(room)) {
  const eng = new DuelEngine({ seed: room.seed >>> 0, target: room.target, lockMs: LOCK_MS });
  const idx = { [room.host]: 0, [room.guest]: 1 };
  const start = startOf(room);
  const log = [];
  for (const ev of orderEvents(events)) {
    if (ev.t < start - 250) continue;   // tapped before GO!
    if (ev.n !== eng.rounds) continue;  // about a problem that is already over
    const res = eng.answer(idx[ev.u], ev.i, ev.t);
    if (res.type !== 'ignored') log.push({ ev, res });
  }
  return { eng, log, winner: eng.winner };
}
