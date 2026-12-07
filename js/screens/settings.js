import { app } from '../app.js';
import { $, h, toast } from '../util.js';
import { THEMES, MUSIC, VERSION } from '../config.js';
import { THEME_ITEMS } from '../shop.js';
import { confirmDialog } from '../router.js';
import { friendlyError } from '../cloud.js';

export function initSettings() {
  const { store, cloud, router, audio } = app;

  const bindSwitch = (id, key) => {
    const el = $(id);
    el.checked = !!store.settings[key];
    el.onchange = () => store.set(key, el.checked);
  };
  const bindRange = (id, key, preview) => {
    const el = $(id);
    el.value = store.settings[key];
    el.oninput = () => store.set(key, parseFloat(el.value));
    if (preview) el.onchange = () => audio.sfx(preview);
  };
  bindSwitch('#s-sfx', 'sfx'); bindSwitch('#s-haptics', 'haptics'); bindSwitch('#s-effects', 'effects'); bindSwitch('#s-online', 'showOnline');
  bindRange('#s-sfxvol', 'sfxVol', 'coin'); bindRange('#s-musicvol', 'musicVol');
  $('#s-version').textContent = `v${VERSION}`;

  // music chips
  const music = $('#s-music');
  MUSIC.forEach(([id, label]) => {
    const b = h('button', 'cbtn', label);
    b.type = 'button'; b.dataset.v = id; b.setAttribute('role', 'radio');
    b.onclick = () => { store.set('music', id); if (store.settings.mute) store.set('mute', false); paint(); };
    music.append(b);
  });
  // theme swatches
  const themes = $('#s-themes');
  THEMES.forEach(([id, label]) => {
    const b = h('button', 'swatch');
    b.type = 'button'; b.dataset.t = id; b.dataset.theme = id; b.setAttribute('role', 'radio'); b.setAttribute('aria-label', `${label} theme`);
    b.append(h('span', 'dot'), h('span', '', label));
    b.onclick = () => { store.set('theme', id); paint(); };
    themes.append(b);
  });
  // bought themes: a locked swatch sends you to the Store
  THEME_ITEMS.forEach((item) => {
    const b = h('button', 'swatch premium');
    b.type = 'button'; b.dataset.t = item.id; b.dataset.theme = item.id; b.setAttribute('role', 'radio'); b.setAttribute('aria-label', `${item.name} theme`);
    const dot = h('span', 'dot'); dot.innerHTML = '<svg class="ico lock"><use href="#i-lock"></use></svg>';
    b.append(dot, h('span', '', item.name));
    b.onclick = () => {
      if (store.profile.owned.includes(item.id)) { store.set('theme', item.id); paint(); return; }
      toast(`${item.name} is in the Store`); app.router.go('store');
    };
    themes.append(b);
  });

  $('#s-reset').onclick = async () => {
    const r = await confirmDialog({ title: 'RESET STATS?', text: 'This clears scores and stats on this device. Your online account is not deleted.', ok: 'RESET', danger: true });
    if (r.ok) { store.resetAll(); toast('Local stats reset'); }
  };

  function paint() {
    music.querySelectorAll('[data-v]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === store.settings.music)));
    themes.querySelectorAll('[data-t]').forEach((b) => {
      b.setAttribute('aria-checked', String(b.dataset.t === store.theme));
      if (b.classList.contains('premium')) b.classList.toggle('locked', !store.profile.owned.includes(b.dataset.t));
    });
  }
  store.on('profile', paint); // buying a theme unlocks its swatch
  store.on('settings', (k) => { if (k === 'theme') paint(); }); // and the Store can switch it

  const acct = $('#s-account');
  function renderAccount() {
    $('#s-online-row').hidden = !cloud.user; // nothing to hide from friends until there is an account
    acct.textContent = '';
    const box = h('div', 'acct');
    if (!cloud.user) {
      box.append(h('p', 'muted', 'Playing as a guest. Sign in to save progress online and join the leaderboard.'));
      const b = h('button', 'btn btn-primary', 'SIGN IN / SIGN UP');
      b.type = 'button'; b.onclick = () => router.go('auth', { mode: 'signin' });
      box.append(b);
    } else if (cloud.user.guest) {
      const p = h('p'); p.append('Playing as ', Object.assign(h('b'), { textContent: cloud.user.name }));
      box.append(p);

      const field = h('label', 'field');
      field.append(h('span', 'Username'));
      const row = h('div', 'acct-name-row');
      const input = Object.assign(h('input', 'text'), { type: 'text', value: cloud.user.name, maxLength: 16, autocomplete: 'nickname', autocapitalize: 'off' });
      const save = h('button', 'btn btn-primary btn-sm', 'CHANGE');
      save.type = 'button';
      const msg = h('div', 'form-msg');
      save.onclick = async () => {
        save.disabled = true; msg.textContent = '';
        try {
          const name = await cloud.changeName(input.value);
          input.value = name;
          msg.textContent = 'Username changed.'; msg.classList.add('ok');
          toast(`You are now ${name}`);
        } catch (e) {
          msg.classList.remove('ok'); msg.textContent = friendlyError(e);
        } finally { save.disabled = false; }
      };
      row.append(input, save);
      field.append(row, msg);
      box.append(field, h('p', 'muted', 'Guest usernames are checked against the online database and must be unique.'));

      const signin = h('button', 'btn', 'SIGN IN / SIGN UP'); signin.type = 'button';
      signin.onclick = () => router.go('auth', { mode: 'signin' });
      box.append(signin);
    } else {
      const p = h('p'); p.append('Signed in as ', Object.assign(h('b'), { textContent: cloud.user.name }));
      box.append(p);
      const out = h('button', 'btn', 'SIGN OUT'); out.type = 'button';
      out.onclick = async () => { try { await cloud.signOut(); toast('Signed out'); } catch (e) { toast(friendlyError(e)); } };
      const del = h('button', 'btn btn-danger', 'DELETE ACCOUNT'); del.type = 'button';
      del.onclick = async () => {
        const r = await confirmDialog({
          title: 'DELETE ACCOUNT?', ok: 'DELETE', danger: true, password: true,
          text: 'This permanently deletes your account, online progress and leaderboard entries. It cannot be undone.',
          onConfirm: async (pw) => {
            try { await cloud.deleteAccount(pw); }
            catch (e) { throw new Error(/wrong-password|invalid-credential/.test(e.code || '') ? 'Wrong password.' : friendlyError(e)); }
          },
        });
        if (r.ok) toast('Account deleted');
      };
      box.append(out, del);
    }
    acct.append(box);
  }

  cloud.onChange(renderAccount);
  paint(); renderAccount();
  return { enter: () => { paint(); renderAccount(); } };
}
