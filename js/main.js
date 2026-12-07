import { app } from './app.js';
import { store } from './store.js';
import { audio } from './audio.js';
import { fx } from './fx.js';
import { Router, confirmDialog } from './router.js';
import { cloud } from './cloud.js';
import { MODES } from './config.js';
import { sleep, fillSymbols, utcDay, toast } from './util.js';
import { thumbFrom } from './avatar.js';
import { publishFor } from './public.js';
import { createPlatinumWatcher } from './achievementsync.js';
import { achById } from './achievements.js';
import { equippedTitleName } from './titles.js';
import { levelInfo } from './engine/level.js';
import { isFresh } from './duelroom.js';
import { initHome } from './screens/home.js';
import { initModes } from './screens/modes.js';
import { initGame } from './screens/game.js';
import { initDuel } from './screens/duel.js';
import { initDuelOnline } from './screens/duelonline.js';
import { initLeaderboard } from './screens/leaderboard.js';
import { initProfile } from './screens/profile.js';
import { initFriends } from './screens/friends.js';
import { initStore } from './screens/store.js';
import { initSettings } from './screens/settings.js';
import { initAuth } from './screens/auth.js';

function applySettings() {
  const s = store.settings, root = document.documentElement;
  root.dataset.theme = store.theme;
  root.classList.toggle('no-grid', !s.effects);
  root.classList.toggle('crt', s.effects);
  root.classList.toggle('reduce-motion', !s.effects);
  requestAnimationFrame(() => {
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && bg) meta.content = bg;
  });
}

function backgroundSymbols() { fillSymbols(document.getElementById('bg-symbols')); }

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;
  const dev = ['localhost', '127.0.0.1'].includes(location.hostname) && !location.search.includes('sw=1');
  if (dev) return; // avoid stale caches while developing
  navigator.serviceWorker.register('service-worker.js').catch((e) => console.warn('SW registration failed', e));
}

// Keep the leaderboard thumbnail in step with the profile picture.
let picSeq = 0;
async function syncPic() {
  const seq = ++picSeq;
  try {
    const pic = await thumbFrom(store.settings.avatar);
    if (seq !== picSeq) return;
    cloud.pic = pic;
    if (cloud.user) await cloud.updateLeaderboardPic(pic);
  } catch (e) { console.warn('Picture sync failed', e); }
}

// Keep the level on the leaderboard in step with your XP.
let lvlTimer = 0;
function syncLevel(now = false) {
  const lvl = levelInfo(store.profile.xp).level;
  cloud.title = equippedTitleName(store.profile, lvl);
  cloud.lvl = lvl; // used for new leaderboard entries straight away
  clearTimeout(lvlTimer);
  // work the level out when the timer fires, for whoever is signed in then (the account may have changed meanwhile)
  lvlTimer = setTimeout(() => { if (cloud.user) cloud.updateLeaderboardLevel(levelInfo(store.profile.xp).level).catch((e) => console.warn('Level sync failed', e)); }, now ? 0 : 2500);
}

// Keep the equipped frame on the leaderboard in step with the store.
let lastFrame = store.profile.frame || null;
function syncFrame(now = false) {
  const f = store.profile.frame || null;
  cloud.frame = f;
  if (!now && f === lastFrame) return;
  lastFrame = f;
  if (cloud.user) cloud.updateLeaderboardFrame(f).catch((e) => console.warn('Frame sync failed', e));
}

// Same for the equipped profile card.
let lastCard = store.profile.card || null;
function syncCard(now = false) {
  const c = store.profile.card || null;
  cloud.card = c;
  if (!now && c === lastCard) return;
  lastCard = c;
  if (cloud.user) cloud.updateLeaderboardCard(c).catch((e) => console.warn('Card sync failed', e));
}

// Platinum needs the leaderboard, so a watcher checks it online (see js/achievementsync.js).
const platinum = createPlatinumWatcher({ store, cloud });
app.platinum = platinum;

// Tell the player when something is unlocked.
store.on('unlock', (list) => {
  if (list.length > 1) { toast(`${list.length} achievements unlocked!`, 3800); return; }
  const u = list[0], a = achById(u.id);
  if (!a) return;
  const tier = a.kind === 'blitz' ? ['', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM'][u.tier] : '';
  toast(`Achievement unlocked: ${a.name}${tier ? ` · ${tier}` : ''}`, 3800);
});

// Publish the public profile (name, theme, picture, stats) so other players can open it from Ranks.
let pubTimer = 0;
function publishSoon(delay = 1500) {
  clearTimeout(pubTimer);
  pubTimer = setTimeout(async () => {
    if (!cloud.user) return;
    try { await publishFor(store, cloud); } catch (e) { console.warn('Public profile sync failed', e); }
  }, delay);
}

// When a player signs in: merge cloud + local progress, then push the result back.
// Friends see a green dot while the app is open (and in view) and the player allows it; the server clears it when the connection drops.
function wirePresence() {
  const sync = () => cloud.setPresence(!!cloud.user && store.settings.showOnline && !document.hidden).catch(() => {});
  cloud.onChange(sync);
  store.on('settings', (k) => { if (k === 'showOnline') sync(); });
  document.addEventListener('visibilitychange', sync);
  sync();
}

function wireCloudSync() {
  store.on('settings', (k) => { if (k === 'avatar') syncPic(); if (k === 'avatar' || k === 'theme') publishSoon(); });
  store.on('profile', () => { publishSoon(4000); syncLevel(); syncFrame(); syncCard(); cloud.title = equippedTitleName(store.profile, store.level.level); if (cloud.user) cloud.updateLeaderboardTitle(cloud.title).catch((e) => console.warn('Title sync failed', e)); platinum.schedule(); });
  cloud.lvl = levelInfo(store.profile.xp).level; cloud.frame = store.profile.frame || null; cloud.card = store.profile.card || null;
  cloud.title = equippedTitleName(store.profile, store.level.level);
  if (new URLSearchParams(location.search).has('debug')) { window.__store = store; window.__cloud = cloud; }
  cloud.onAccountDeleted((uid) => store.purgeOwner(uid)); // a deleted account's progress must never come back
  let syncGen = 0;
  cloud.onChange(async (user) => {
    if (!user) { store.switchOwner('guest'); return; } // signed out: back to the device's own guest profile
    // Each person keeps their own local profile. Only a guest that just registered brings its progress along.
    const owner = user.guest ? 'guest' : user.uid;
    if (store.owner !== owner) {
      if (owner !== 'guest' && cloud.upgradedUid === user.uid) store.adoptGuestInto(user.uid);
      else store.switchOwner(owner);
    }
    if (cloud.upgradedUid === user.uid) cloud.upgradedUid = null;
    cloud.lvl = levelInfo(store.profile.xp).level; cloud.frame = store.profile.frame || null; cloud.card = store.profile.card || null;
    const uid = user.uid, gen = ++syncGen;
    const stale = () => gen !== syncGen || !cloud.user || cloud.user.uid !== uid; // the account changed while we were waiting
    await syncPic();
    if (stale()) return;
    try {
      const remote = await cloud.pullProfile();
      if (stale()) return;
      const merged = store.mergeRemote(remote);
      await cloud.pushProfile(merged);
      if (stale()) return;
      cloud.title = equippedTitleName(merged, levelInfo(merged.xp).level);
      for (const m of MODES) { if (stale()) return; if (merged.best[m] > 0) await cloud.submitScore(m, merged.best[m]); }
    } catch (e) { console.warn('Cloud sync failed', e); }
    if (stale()) return;
    publishSoon(300); syncLevel(true); syncFrame(true); syncCard(true);
    platinum.check();
    const today = store.today; // a Daily played before signing in (or offline) still reaches friends
    if (today) cloud.publishDaily(utcDay(), today).catch((e) => console.warn('Daily sync failed', e));
  });
}


// A friend can challenge you to a duel while you have the app open: their invite pops up on any menu screen (never in the middle of a game).
function wireDuelInvites() {
  let unsub = null, pending = null, showing = false;
  const handled = new Set(); // rooms already accepted, declined or dropped
  const midGame = () => ['game', 'duel', 'duelo', 'auth'].includes(app.router && app.router.current);
  async function offer() {
    if (showing || !pending || !app.router || midGame()) return;
    const inv = pending; pending = null;
    if (handled.has(inv.room)) return;
    handled.add(inv.room);
    if (!isFresh(inv, cloud.serverNow())) { cloud.duelClearInvite(inv.from).catch(() => {}); return; }
    showing = true;
    const r = await confirmDialog({ title: 'DUEL!', text: `${inv.name} challenged you to a duel. First to ${inv.target} points wins.`, ok: 'ACCEPT', cancel: 'DECLINE' });
    showing = false;
    if (r.ok) app.router.go('duelo', { role: 'guest', room: inv.room, from: { uid: inv.from, name: inv.name } });
    else cloud.duelDecline(inv.room, inv.from).catch(() => {});
  }
  setInterval(offer, 1200);
  cloud.onChange((user) => {
    if (unsub) { unsub(); unsub = null; }
    pending = null;
    if (!user) return;
    cloud.watchDuelInvites((list) => { pending = list.find((i) => !handled.has(i.room)) || null; if (pending) offer(); })
      .then((u) => { unsub = u; }).catch((e) => console.warn('Duel invites unavailable', e));
  });
}

async function boot() {
  Object.assign(app, { store, audio, fx, cloud });
  applySettings();
  store.on('settings', (k) => { if (['theme', 'effects'].includes(k)) applySettings(); });
  store.on('profile', () => { if (document.documentElement.dataset.theme !== store.theme) applySettings(); }); // a bought theme appears or goes away with the account
  audio.init(store);
  fx.init(store);
  backgroundSymbols();

  const router = new Router(store);
  app.router = router;
  router.register('home', initHome());
  router.register('modes', initModes());
  router.register('game', initGame());
  router.register('duel', initDuel());
  router.register('duelo', initDuelOnline());
  router.register('leaderboard', initLeaderboard());
  router.register('profile', initProfile());
  router.register('friends', initFriends());
  router.register('store', initStore());
  router.register('settings', initSettings());
  router.register('auth', initAuth());

  // a little click feedback on every menu control (answer buttons have their own sounds)
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button, .link');
    if (t && !t.classList.contains('answer') && !t.closest('.p-answers')) { audio.sfx('click'); audio.buzz('tap'); }
  }, true);

  await Promise.race([document.fonts ? document.fonts.ready : Promise.resolve(), sleep(1200)]);

  const mode = new URLSearchParams(location.search).get('mode');
  await router.go('home');
  document.body.classList.add('ready');
  if (mode === 'daily') router.go('game', { kind: 'daily', mode: 'mix', view: !!store.today });
  else if (mode === 'blitz') router.go('game', { kind: 'blitz', mode: store.settings.op });

  wireCloudSync();
  wireDuelInvites();
  wirePresence();
  store.checkAchievements(); // anything already earned (for example a full shop) unlocks now
  cloud.init();
  registerServiceWorker();
}

boot().catch((e) => { console.error(e); document.body.classList.add('ready'); });
