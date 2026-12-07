import test from 'node:test';
import assert from 'node:assert/strict';
import { replay, eventsOf, orderEvents, startOf } from '../js/engine/duelsync.js';
import { DuelEngine } from '../js/engine/duel.js';
import { planWipe } from '../js/cloudplan.js';
import { COUNTDOWN_MS, LOCK_MS, isFresh, inviteList, cleanTarget, clampTarget, keepsHostingRematch, playerIndex, opponentUid, opponentName, INVITE_TTL_MS } from '../js/duelroom.js';

const T0 = 1_000_000;
const room = (over = {}) => ({ host: 'H', guest: 'G', hostName: 'Hana', guestName: 'Gus', seed: 12345, target: 3, status: 'playing', t0: T0, ...over });
const GO = T0 + COUNTDOWN_MS;
// the right button for problem number n (the same seed gives the same problems on every phone)
const solver = (r) => { const e = new DuelEngine({ seed: r.seed, target: r.target }); const answers = []; for (let n = 1; n <= 60; n++) { answers.push({ n, ok: e.problem.correctIndex, wrong: (e.problem.correctIndex + 1) % 4 }); e.next(); } return answers; };
let id = 0;
const ev = (u, n, i, t) => ({ [`-K${String(++id).padStart(16, '0')}`]: { u, n, i, t } });
const build = (r, list) => ({ ...r, ev: Object.assign({}, ...list) });

test('countdown is 3-2-1-GO and the first problem is shown at t0 + COUNTDOWN_MS', () => {
  assert.equal(COUNTDOWN_MS, 650 * 3 + 500);
  assert.equal(startOf(room()), GO);
});

test('a room with no answers is 0-0 on problem 1', () => {
  const { eng, log, winner } = replay(room());
  assert.deepEqual(eng.scores, [0, 0]); assert.equal(eng.rounds, 1); assert.equal(log.length, 0); assert.equal(winner, null);
});

test('correct answers score, the problem advances, first to the target wins', () => {
  const r = room(); const s = solver(r);
  const list = [ev('H', 1, s[0].ok, GO + 500), ev('G', 2, s[1].ok, GO + 1500), ev('H', 3, s[2].ok, GO + 2500), ev('H', 4, s[3].ok, GO + 3500), ev('G', 5, s[4].ok, GO + 4500), ev('H', 6, s[5].ok, GO + 5500)];
  const out = replay(build(r, list));
  assert.deepEqual(out.eng.scores, [3, 1], 'the host won problems 1, 3 and 4; the guest only problem 2; the last tap came after the match was over');
  assert.equal(out.winner, 0, 'host reached 3 first');
  assert.equal(out.log.at(-1).res.type, 'win');
});

test('a wrong answer costs a point, locks that player for LOCK_MS, and the problem stays', () => {
  const r = room(); const s = solver(r);
  const out = replay(build(r, [ev('H', 1, s[0].ok, GO + 100), ev('H', 2, s[1].wrong, GO + 400), ev('H', 2, s[1].ok, GO + 900), ev('H', 2, s[1].ok, GO + 400 + LOCK_MS + 5)]));
  assert.equal(out.log[1].res.type, 'wrong');
  assert.equal(out.log.length, 3, 'the tap during the lock-out was ignored');
  assert.deepEqual(out.eng.scores, [1, 0], '+1, -1 (score 0), +1');
  assert.equal(out.eng.rounds, 3);
});

test('two near-simultaneous answers: the earlier server time scores and the other tap is ignored (even if it arrives first)', () => {
  const r = room(); const s = solver(r);
  const a = ev('G', 1, s[0].ok, GO + 1200), b = ev('H', 1, s[0].ok, GO + 1180); // H was 20 ms earlier
  for (const list of [[a, b], [b, a]]) {
    const out = replay(build(r, list));
    assert.deepEqual(out.eng.scores, [1, 0]); assert.equal(out.eng.rounds, 2);
  }
});

test('a late wrong answer about a finished problem does not cost anything', () => {
  const r = room(); const s = solver(r);
  const out = replay(build(r, [ev('H', 1, s[0].ok, GO + 1000), ev('G', 1, s[0].wrong, GO + 1010)]));
  assert.deepEqual(out.eng.scores, [1, 0]); assert.equal(out.log.length, 1);
});

test('answers before GO! are ignored; answers after the match is decided are ignored', () => {
  const r = room(); const s = solver(r);
  const early = ev('H', 1, s[0].ok, GO - 2000);
  let list = [early]; for (let k = 0; k < 3; k++) list.push(ev('G', k + 1, s[k].ok, GO + 500 * (k + 1)));
  list.push(ev('H', 4, s[3].ok, GO + 5000));
  const out = replay(build(r, list));
  assert.deepEqual(out.eng.scores, [0, 3]); assert.equal(out.winner, 1);
});

test('events from strangers or with bad fields are dropped', () => {
  const r = room(); const s = solver(r);
  const list = eventsOf(build(r, [ev('X', 1, 0, GO + 1), ev('H', 0, 0, GO + 1), ev('H', 1, 7, GO + 1), ev('H', 1.5, 0, GO + 1), ev('H', 1, 0, 'x'), ev('H', 1, s[0].ok, GO + 9)]));
  assert.equal(list.length, 1); assert.equal(list[0].u, 'H');
  assert.deepEqual(eventsOf({ host: 'H', guest: 'G' }), []);
});

test('both phones reach the same result whatever order the events arrive in', () => {
  const r = room({ target: 5 }); const s = solver(r);
  let t = GO + 300; const list = [];
  const rng = (() => { let x = 7; return () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648; })();
  let n = 1;
  for (let k = 0; k < 40 && n < 40; k++) {
    const who = rng() < 0.5 ? 'H' : 'G';
    const wrong = rng() < 0.25;
    list.push(ev(who, n, wrong ? s[n - 1].wrong : s[n - 1].ok, t));
    if (rng() < 0.3) list.push(ev(who === 'H' ? 'G' : 'H', n, s[n - 1].ok, t + 7)); // a near-tie
    t += 400 + Math.floor(rng() * 900);
    if (!wrong) n += 1;
  }
  const base = replay(build(r, list));
  for (let trial = 0; trial < 20; trial++) {
    const shuffled = list.slice().sort(() => rng() - 0.5);
    const again = replay(build(r, shuffled));
    assert.deepEqual(again.eng.scores, base.eng.scores); assert.equal(again.winner, base.winner); assert.equal(again.log.length, base.log.length);
  }
  assert.notEqual(base.winner, undefined);
});

test('ordering falls back to the push id when two events have the same time', () => {
  const sorted = orderEvents([{ k: 'b', t: 5 }, { k: 'a', t: 5 }, { k: 'c', t: 1 }]);
  assert.deepEqual(sorted.map((e) => e.k), ['c', 'a', 'b']);
});

test('room helpers: players, opponents, targets, invites', () => {
  const r = room();
  assert.equal(playerIndex(r, 'H'), 0); assert.equal(playerIndex(r, 'G'), 1); assert.equal(playerIndex(r, 'Z'), -1); assert.equal(playerIndex(null, 'H'), -1);
  assert.equal(opponentUid(r, 'H'), 'G'); assert.equal(opponentUid(r, 'G'), 'H');
  assert.equal(opponentName(r, 'H'), 'Gus'); assert.equal(opponentName(r, 'G'), 'Hana');
  assert.equal(clampTarget(3), 3); assert.equal(clampTarget(30), 30); assert.equal(clampTarget(2), 10); assert.equal(clampTarget(31), 10); assert.equal(clampTarget('x'), 10); assert.equal(clampTarget(4.5), 10);
  assert.equal(cleanTarget(15), 15); assert.equal(cleanTarget(7), 10); assert.equal(cleanTarget('20'), 20);
  assert.ok(isFresh({ ts: 1000 }, 1000 + INVITE_TTL_MS - 1)); assert.ok(!isFresh({ ts: 1000 }, 1000 + INVITE_TTL_MS)); assert.ok(!isFresh(null, 5)); assert.ok(!isFresh({ ts: 'x' }, 5));
  const list = inviteList({ A: { name: 'Al', room: '-NabcdefghijklmnopqrS', ts: 5, target: 5 }, B: { name: 'Bo', room: 'short', ts: 9 }, C: { name: 'Cy', room: '-NabcdefghijklmnopqrT', ts: 9 } });
  assert.deepEqual(list.map((i) => i.from), ['C', 'A']); assert.equal(list[1].target, 5); assert.equal(list[0].target, 10);
});

test('when both players ask for a rematch at once, exactly one of them keeps hosting', () => {
  for (const [a, b] of [['u1', 'u7'], ['abc', 'abd'], ['Zed', 'amy']]) assert.notEqual(keepsHostingRematch(a, b), keepsHostingRematch(b, a));
  assert.equal(keepsHostingRematch('u1', 'u7'), true);
});

test('deleting an account also clears its online status', () => {
  const plan = planWipe('u1', { friends: ['u7'] });
  assert.equal(plan['presence/u1'], null);
  assert.ok(Object.keys(plan).every((k) => plan[k] === null), 'a wipe only ever removes');
});
