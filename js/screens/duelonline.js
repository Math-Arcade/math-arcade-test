// Online duel against a friend, one phone each.
// Both phones watch the same room (see js/duelroom.js) and replay the same list of answers through the same engine (js/engine/duelsync.js),
// so this screen only has to (1) send your taps, (2) draw whatever the replay says, and (3) look after the invite, the countdown and people leaving.
import { app } from '../app.js';
import { $, $$, icon, num, renderProblem, fitProblem, toast } from '../util.js';
import { revealText } from '../engine/problems.js';
import { replay } from '../engine/duelsync.js';
import { COUNTDOWN_STEPS, COUNTDOWN_MS, GRACE_MS, INVITE_TTL_MS, playerIndex, opponentUid, opponentName, isFresh, keepsHostingRematch } from '../duelroom.js';
import { openSheet, confirmDialog } from '../router.js';
import { friendlyError } from '../cloud.js';

export function initDuelOnline() {
  const { store, router, audio, fx, cloud } = app;
  const E = {
    label: $('#do-label'), score: $('#do-score'), fill: $('#do-fill'), n0: $('#do-n0'), n1: $('#do-n1'),
    card: $('#do-card'), problem: $('#do-problem'), verdict: $('#do-verdict'), banner: $('#do-banner'),
    answers: $('#do-answers'), btns: $$('.answer', $('#do-answers')), count: $('#do-count'),
    wait: $('#do-wait'), waitT: $('#do-wait-t'), waitP: $('#do-wait-p'), result: $('#do-result'), resultT: $('#do-result-t'), resultP: $('#do-result-p'), note: $('#do-result-note'), rematch: $('#do-rematch'),
  };
  const closeNow = (s) => { s.classList.remove('open'); s.hidden = true; };
  let st = null; // everything about the duel in progress

  const later = (s, fn, ms) => { const id = setTimeout(() => { s.timers.delete(id); if (st === s) fn(); }, Math.max(0, ms)); s.timers.add(id); return id; };
  const toFriends = () => router.go('friends', {}, { back: true });
  // leave this screen once the router is free (a failure can land in the middle of the slide-in)
  const bail = (s, msg) => {
    if (st !== s) return;
    if (msg) toast(msg, 3200);
    const go = () => (router.busy ? setTimeout(go, 60) : router.current === 'duelo' && toFriends());
    go();
  };

  function enter(p = {}) {
    leave();
    const friend = p.friend || p.from;
    if (!cloud.user || !friend) { st = { timers: new Set(), unsubs: [], phase: 'over' }; setTimeout(() => { toast('Sign in to play online.'); if (router.current === 'duelo') toFriends(); }, 300); return; }
    st = { role: p.role, friend, id: p.room || null, room: null, me: p.role === 'host' ? 0 : 1, phase: 'wait', timers: new Set(), unsubs: [], eng: null, log: [], shown: 0, reveal: false, sending: false, shownRound: 0, startedAt: 0, grace: 0, lockTimer: 0, accepted: !!p.accepted, rm: { sent: false, room: null, offer: null, gone: false, started: false, answered: false, declined: false } };
    paintNames(st); E.score.textContent = '0 - 0'; E.fill.style.width = '50%'; E.label.textContent = 'ONLINE DUEL';
    E.note.textContent = '';
    E.problem.textContent = ''; E.card.classList.remove('ok', 'bad'); E.verdict.innerHTML = ''; E.banner.hidden = true; E.count.hidden = true;
    E.btns.forEach((b) => { b.disabled = true; b.className = 'answer'; b.textContent = ''; });
    closeNow(E.result);
    (st.role === 'host' ? host : guest)(st);
  }

  function leave() {
    const s = st; st = null;
    if (!s) return;
    s.timers.forEach(clearTimeout); s.unsubs.forEach((f) => { try { f(); } catch { /* already gone */ } });
    closeNow(E.wait); closeNow(E.result); E.count.hidden = true;
    if (cloud.user && s.rm) {
      const opp = s.room ? opponentUid(s.room, cloud.user.uid) : s.friend.uid;
      if (s.rm.room && !s.rm.started) cloud.duelCancel(s.rm.room, opp).catch(() => {});            // my own request goes away
      if (s.rm.offer && !s.rm.answered) cloud.duelDecline(s.rm.offer.room, s.rm.offer.from).catch(() => {}); // so does one I walked away from
    }
    if (!s.id || !cloud.user) return;
    if (s.phase === 'wait' && s.role === 'host') cloud.duelCancel(s.id, s.friend.uid).catch(() => {});
    else {
      if ((s.phase === 'count' || s.phase === 'play') && s.room) cloud.duelFinish(s.id, opponentUid(s.room, cloud.user.uid)).catch(() => {}); // walking out forfeits
      cloud.duelLeave(s.id).catch(() => {});
    }
  }

  // ---- the invite ----
  async function host(s) {
    if (s.id) { attach(s); return; } // a rematch: the room already exists and the friend has already said yes
    E.waitT.textContent = 'DUEL INVITE SENT';
    E.waitP.textContent = `Waiting for ${s.friend.name} to accept. They need the app open.`;
    openSheet(E.wait);
    try { s.id = await cloud.duelInvite(s.friend.uid, s.friend.name, store.settings.duelTarget); }
    catch (e) { bail(s, friendlyError(e)); return; }
    if (st !== s) { cloud.duelCancel(s.id, s.friend.uid).catch(() => {}); return; }
    later(s, () => { if (s.phase === 'wait') bail(s, `${s.friend.name} didn't answer.`); }, INVITE_TTL_MS);
    attach(s);
  }

  async function guest(s) {
    if (!s.accepted) { // (a rematch has already been accepted by the time we get here)
      E.waitT.textContent = 'JOINING…';
      E.waitP.textContent = `Starting the duel with ${s.friend.name}…`;
      openSheet(E.wait);
      try { await cloud.duelAccept(s.id, s.friend.uid); }
      catch { bail(s, 'That invite is no longer available.'); return; }
    }
    if (st !== s) { cloud.duelLeave(s.id).catch(() => {}); return; }
    attach(s);
  }

  async function attach(s) {
    try {
      const a = await cloud.watchDuelRoom(s.id, (v) => onRoom(s, v));
      if (st !== s) { a(); return; }
      s.unsubs.push(a);
      const b = await cloud.duelPresence(s.id);
      if (st !== s) { b(); return; }
      s.unsubs.push(b);
    } catch (e) { bail(s, friendlyError(e)); }
  }

  function onRoom(s, v) {
    if (st !== s) return;
    if (s.phase === 'over') { if (v) { s.room = v; watchGone(s, v); } return; }
    if (!v) {
      if (s.phase === 'wait') bail(s, `${s.friend.name} cancelled the duel.`);
      else finish(s, { winner: s.me, forfeit: true });
      return;
    }
    s.room = v;
    const uid = cloud.user.uid;
    s.me = playerIndex(v, uid);
    if (s.me < 0) { bail(s, 'You are not part of this duel.'); return; }
    paintNames(s);
    if (v.status === 'declined') { bail(s, `${opponentName(v, uid)} declined.`); return; }
    if (v.status === 'done' && v.winner === uid && s.phase !== 'wait') { finish(s, { winner: s.me, forfeit: true }); return; } // the other player walked out
    if (s.phase === 'wait' && v.status === 'playing' && v.t0) beginCount(s, v);
    if (s.phase === 'count' || s.phase === 'play') watchOpponent(s, v);
    if (s.phase === 'play') sync(s);
  }

  // an opponent whose connection dropped gets a few seconds to come back before they forfeit
  function watchOpponent(s, v) {
    const gone = !!(v.left && v.left[opponentUid(v, cloud.user.uid)]);
    if (gone && !s.grace) {
      showBanner(s, `${opponentName(v, cloud.user.uid)} lost connection…`, GRACE_MS);
      s.grace = later(s, () => finish(s, { winner: s.me, forfeit: true }), GRACE_MS);
    } else if (!gone && s.grace) { clearTimeout(s.grace); s.timers.delete(s.grace); s.grace = 0; E.banner.hidden = true; }
  }

  // ---- countdown ----
  function beginCount(s, v) {
    s.phase = 'count';
    closeNow(E.wait); // straight away: closeSheet could lose a race with the open animation when the friend accepts instantly
    E.label.textContent = `FIRST TO ${v.target}`;
    E.count.hidden = false;
    const elapsed = cloud.serverNow() - v.t0, labels = ['3', '2', '1', 'GO!'];
    let acc = 0;
    COUNTDOWN_STEPS.forEach((dur, k) => {
      const at = acc - elapsed; acc += dur;
      const show = () => { E.count.innerHTML = `<div class="cdw"><span>${labels[k]}</span></div>`; audio.sfx(k < 3 ? 'beep' : 'go'); };
      if (at > 0) later(s, show, at); else if (acc - elapsed > 0) show();
    });
    later(s, () => go(s), COUNTDOWN_MS - elapsed);
  }

  function go(s) {
    E.count.hidden = true;
    s.phase = 'play'; s.startedAt = performance.now();
    s.eng = replay(s.room).eng; showRound(s);
    sync(s);
  }

  // ---- the match ----
  function paintNames(s) {
    E.n0.textContent = 'YOU';
    E.n1.textContent = (s.room ? opponentName(s.room, cloud.user.uid) : s.friend.name).toUpperCase();
  }

  function paintScores(s) {
    const mine = s.eng.scores[s.me], theirs = s.eng.scores[1 - s.me], t = s.eng.target;
    E.score.textContent = `${mine} - ${theirs}`;
    E.fill.style.width = `${Math.max(4, Math.min(96, 50 + ((mine - theirs) / t) * 50))}%`;
  }

  function showBanner(s, text, ms) { E.banner.hidden = false; E.banner.textContent = text; E.banner.style.animation = 'none'; void E.banner.offsetWidth; E.banner.style.animation = ''; later(s, () => { E.banner.hidden = true; }, ms); }

  function showRound(s) {
    const p = s.eng.problem;
    s.shownRound = s.eng.rounds; s.reveal = false;
    E.card.classList.remove('ok', 'bad'); E.verdict.innerHTML = '';
    renderProblem(E.problem, p.text); fitProblem(E.problem);
    E.btns.forEach((b, k) => { b.className = 'answer'; b.disabled = false; b.textContent = num(p.choices[k]); });
    applyLock(s);
  }

  // a wrong answer locks you out for a second: the buttons stay off until the engine says the lock is over
  function applyLock(s) {
    clearTimeout(s.lockTimer);
    const left = s.eng.lockedUntil[s.me] - cloud.serverNow();
    if (left <= 0) return;
    E.btns.forEach((b) => { b.disabled = true; });
    s.lockTimer = later(s, () => { if (!s.reveal) E.btns.forEach((b) => { if (!b.classList.contains('bad')) b.disabled = false; }); }, left);
  }

  function sync(s) {
    const { eng, log } = replay(s.room);
    s.eng = eng; s.log = log;
    if (log.length < s.shown) s.shown = log.length; // an older answer turned up late and changed the history: just draw what is true now
    for (let i = s.shown; i < log.length; i++) apply(s, log[i]);
    s.shown = log.length;
    paintScores(s);
    if (!s.reveal && s.shownRound !== eng.rounds) showRound(s);
  }

  function apply(s, { ev, res }) {
    const mine = playerIndex(s.room, ev.u) === s.me;
    if (res.type === 'wrong') {
      if (mine) {
        audio.sfx('wrong'); audio.buzz('wrong');
        const b = E.btns[ev.i];
        if (b && s.shownRound === ev.n && !s.reveal) { b.className = 'answer bad'; b.insertAdjacentHTML('beforeend', icon('cross', 'mark')); }
        const pos = fx.at(b); fx.floatText('-1', pos.x, pos.y - 30, 'bad');
        s.eng.lockedUntil[s.me] = Math.max(s.eng.lockedUntil[s.me], ev.t + res.lockMs);
        E.btns.forEach((x) => { x.disabled = true; });
        applyLock(s);
      } else showBanner(s, `${opponentName(s.room, cloud.user.uid)} missed!`, 900);
      return;
    }
    // a point (or the winning point): freeze, show the solution, then move on
    s.reveal = true; clearTimeout(s.lockTimer);
    const p = res.problem;
    if (mine) { audio.sfx('correct', 4); audio.buzz('correct'); const pos = fx.at(E.btns[ev.i]); fx.burst(pos.x, pos.y, { kind: 'good' }); fx.floatText('+1', pos.x, pos.y - 30); }
    else { audio.sfx('wrong'); }
    E.btns.forEach((b, k) => {
      b.disabled = true; b.className = 'answer'; b.innerHTML = '';
      b.textContent = num(p.choices[k]);
      if (k === p.correctIndex) { b.classList.add('good'); b.insertAdjacentHTML('beforeend', icon('check', 'mark')); } else b.classList.add('dim');
    });
    renderProblem(E.problem, revealText(p)); fitProblem(E.problem);
    E.card.classList.remove('ok', 'bad'); E.card.classList.add(mine ? 'ok' : 'bad');
    E.verdict.innerHTML = icon(mine ? 'check' : 'cross');
    if (res.type === 'win') later(s, () => finish(s, { winner: playerIndex(s.room, ev.u) }), 700);
    else later(s, () => { s.reveal = false; showRound(s); }, 750);
  }

  function press(k) {
    const s = st;
    if (!s || s.phase !== 'play' || s.reveal || s.sending || E.btns[k].disabled) return;
    if (cloud.serverNow() < s.eng.lockedUntil[s.me]) return;
    s.sending = true; later(s, () => { s.sending = false; }, 250);
    Promise.resolve(cloud.duelSend(s.id, s.eng.rounds, k)).catch((e) => toast(friendlyError(e)));
  }

  function finish(s, { winner, forfeit = false }) {
    if (st !== s || s.phase === 'over') return;
    s.phase = 'over'; clearTimeout(s.grace); E.banner.hidden = true;
    const uid = cloud.user.uid, won = winner === s.me, opp = s.room ? opponentName(s.room, uid) : s.friend.name;
    E.resultT.textContent = won ? 'YOU WIN!' : `${opp.toUpperCase()} WINS`;
    E.resultP.textContent = forfeit ? `${opp} left the duel.` : `${s.eng.scores[s.me]} - ${s.eng.scores[1 - s.me]}`;
    if (won) { audio.sfx('win'); audio.buzz('win'); fx.confetti(80); } else audio.sfx('wrong');
    store.update((p) => { p.totals.duelGames++; if (s.startedAt) p.totals.seconds += Math.round((performance.now() - s.startedAt) / 1000); });
    if (!forfeit && s.room) cloud.duelFinish(s.id, winner === s.me ? uid : opponentUid(s.room, uid)).catch(() => {});
    later(s, () => openSheet(E.result), forfeit ? 300 : 1100);
    s.rm.gone = forfeit; paintRematch(s);
    if (!forfeit && s.room) cloud.watchDuelInvites((list) => onOffer(s, list)).then((u) => { if (st === s) s.unsubs.push(u); else u(); }).catch(() => {});
  }

  // ---- rematch ----
  // REMATCH sends a fresh invite (new room, new seed) to the same friend. If they were first, the button turns into ACCEPT REMATCH.
  const oppOf = (s) => ({ uid: s.room ? opponentUid(s.room, cloud.user.uid) : s.friend.uid, name: s.room ? opponentName(s.room, cloud.user.uid) : s.friend.name });
  function paintRematch(s) {
    const { name } = oppOf(s), r = s.rm;
    E.rematch.disabled = r.gone || r.sent;
    E.rematch.textContent = r.offer ? 'ACCEPT REMATCH' : r.sent ? `WAITING FOR ${name.toUpperCase()}…` : 'REMATCH';
    E.note.textContent = r.gone ? `${name} left.` : r.offer ? `${name} wants a rematch!` : r.sent ? 'Rematch request sent.' : r.declined ? `${name} didn't take the rematch.` : '';
  }

  function watchGone(s, v) {
    if (s.rm.gone || !v.left || !v.left[opponentUid(v, cloud.user.uid)]) return;
    s.rm.gone = true; s.rm.offer = null;
    paintRematch(s);
    // withdraw my request, but not at once: a friend who accepted it also leaves this room, and that flag can arrive first
    if (s.rm.room && !s.rm.started) later(s, () => { if (!s.rm.started && s.rm.room) { cloud.duelCancel(s.rm.room, oppOf(s).uid).catch(() => {}); s.rm.room = null; s.rm.sent = false; paintRematch(s); } }, 1500);
  }

  function onOffer(s, list) {
    if (st !== s || s.phase !== 'over' || s.rm.gone || s.rm.started) return;
    const opp = oppOf(s);
    const inv = list.find((i) => i.from === opp.uid && isFresh(i, cloud.serverNow())) || null;
    if (inv && s.rm.sent && !keepsHostingRematch(cloud.user.uid, opp.uid)) { // both asked at once: the other player's room wins
      cloud.duelCancel(s.rm.room, opp.uid).catch(() => {}); s.rm.room = null; s.rm.sent = false;
      acceptRematch(s, inv); return;
    }
    if (inv && s.rm.sent) return; // mine wins: they will accept it
    s.rm.offer = inv; paintRematch(s);
  }

  async function acceptRematch(s, inv) {
    s.rm.answered = true; s.rm.started = true; // before leaving the old room, so nothing tidies the new one away
    try { await cloud.duelAccept(inv.room, inv.from); }
    catch { if (st === s) { s.rm.answered = false; s.rm.started = false; s.rm.offer = null; paintRematch(s); toast('That rematch is no longer available.'); } return; }
    if (st === s) enter({ role: 'guest', room: inv.room, from: { uid: inv.from, name: inv.name }, accepted: true });
  }

  async function rematch() {
    const s = st;
    if (!s || s.phase !== 'over' || !s.room || s.rm.gone || s.rm.sent) return;
    if (s.rm.offer) { E.rematch.disabled = true; acceptRematch(s, s.rm.offer); return; }
    const opp = oppOf(s);
    s.rm.sent = true; s.rm.declined = false; paintRematch(s);
    try { s.rm.room = await cloud.duelInvite(opp.uid, opp.name, s.room.target); }
    catch (e) { s.rm.sent = false; paintRematch(s); toast(friendlyError(e)); return; }
    if (st !== s) { cloud.duelCancel(s.rm.room, opp.uid).catch(() => {}); return; }
    try { const u = await cloud.watchDuelRoom(s.rm.room, (v) => onRematchRoom(s, v)); if (st === s) s.unsubs.push(u); else u(); }
    catch (e) { toast(friendlyError(e)); }
    later(s, () => { if (s.rm.sent && !s.rm.started) { cloud.duelCancel(s.rm.room, opp.uid).catch(() => {}); s.rm.sent = false; s.rm.room = null; s.rm.declined = true; paintRematch(s); } }, INVITE_TTL_MS);
  }

  function onRematchRoom(s, v) {
    if (st !== s || s.phase !== 'over' || !s.rm.sent || s.rm.started) return;
    if (!v || v.status === 'declined') { s.rm.sent = false; s.rm.room = null; s.rm.declined = !s.rm.gone; paintRematch(s); return; }
    if (v.status === 'playing' && v.t0) {
      s.rm.started = true;
      enter({ role: 'host', friend: oppOf(s), room: s.rm.room });
    }
  }

  async function quit() {
    const s = st;
    if (!s) return;
    if (s.phase === 'over' || s.phase === 'wait') { toFriends(); return; }
    const r = await confirmDialog({ title: 'LEAVE THE DUEL?', text: `You will lose to ${s.room ? opponentName(s.room, cloud.user.uid) : s.friend.name}.`, ok: 'LEAVE', cancel: 'STAY', danger: true });
    if (r.ok && st === s) toFriends();
  }

  $('#do-quit').onclick = quit;
  $('#do-wait-cancel').onclick = toFriends;
  $('#do-r-menu').onclick = toFriends;
  E.rematch.onclick = rematch;
  const prevGuard = router.guard;
  router.guard = (screen) => { if (screen !== 'duelo') return prevGuard ? prevGuard(screen) : false; quit(); return true; };

  E.btns.forEach((b) => {
    b.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse' && e.button !== 0) return; e.preventDefault(); b.dataset.pd = '1'; press(Number(b.dataset.i)); });
    b.addEventListener('click', () => { if (b.dataset.pd) { delete b.dataset.pd; return; } press(Number(b.dataset.i)); });
  });
  window.addEventListener('resize', () => { if (router.current === 'duelo' && E.problem.firstChild) fitProblem(E.problem); });
  if (new URLSearchParams(location.search).has('debug')) window.__duelo = { get st() { return st; }, press };
  return { enter, leave };
}
