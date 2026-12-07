#!/usr/bin/env python3
"""Browser tests for online friend duels against the mocked Firebase (tests/e2e/mock).
The phone under test is the real app; the other player is played by the test, which writes their answers into the mock database exactly the way
their phone would. Needs: pip install playwright && playwright install chromium.   Run from the project root:  python3 tests/e2e/duel_online.py"""
import http.server, threading, functools, pathlib, sys
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
MOCK = pathlib.Path(__file__).resolve().parent / 'mock'

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_port}/index.html?debug'

fails, errors = [], []
def check(cond, msg):
    print(('  ok   ' if cond else '  FAIL ') + msg)
    if not cond: fails.append(msg)

view = lambda pg: pg.evaluate("document.body.dataset.view")
fb = lambda pg, expr: pg.evaluate(f"(() => {{ const S = window.__fbmock; return {expr}; }})()")
# the first duel room in the mock database, as R
dbr = lambda pg, expr: pg.evaluate(f"(() => {{ const S = window.__fbmock; const k = Object.keys(S.db.duelRooms || {{}})[0]; const R = k ? S.db.duelRooms[k] : null; return {expr}; }})()")
text = lambda pg, sel: pg.inner_text(sel).strip()
ROOM = '-NzedRoom000000000001'

def fresh(b, signup=True):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=1, is_mobile=True, has_touch=True)
    ctx.route('https://www.gstatic.com/firebasejs/10.13.1/*.js', lambda r: r.fulfill(
        status=200, content_type='application/javascript', headers={'access-control-allow-origin': '*'},
        body=(MOCK / r.request.url.split('/')[-1]).read_text()))
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'gstatic' not in m.text and 'ERR_NAME_NOT_RESOLVED' not in m.text else None)
    pg.goto(URL); pg.wait_for_timeout(1400)
    if not signup: return pg
    # sign up as Tester (u1) and be friends with Zed (u7)
    pg.locator('#h-player').tap(); pg.wait_for_timeout(450); pg.locator('#pf-account').tap(); pg.wait_for_timeout(450); pg.locator('#a-switch').tap()
    pg.fill('#a-name', 'Tester'); pg.fill('#a-email', 't@x.io'); pg.fill('#a-pass', 'secret1'); pg.locator('#a-submit').tap(); pg.wait_for_timeout(900)
    pg.evaluate("() => { const S = window.__fbmock; S.db.friends = { u1: { u7: 'Zed' }, u7: { u1: 'Tester' } }; window.__store.set('duelTarget', 5); }")
    return pg

# the other player answers problem n of the current duel: 'right' or 'wrong'
def bot(pg, uid, mode):
    pg.evaluate("""([uid, mode]) => { const S = window.__fbmock; const k = window.__duelo.st.id; const e = window.__duelo.st.eng, p = e.problem;
      const i = mode === 'right' ? p.correctIndex : (p.correctIndex + 1) % p.choices.length;
      S.write(`duelRooms/${k}/ev/-Mbot${Date.now()}${Math.random().toString(36).slice(2, 7)}`, { u: uid, n: e.rounds, i, t: Date.now() }); }""", [uid, mode])
def tap_answer(pg, mode):
    i = pg.evaluate("(m) => { const p = window.__duelo.st.eng.problem; return m === 'right' ? p.correctIndex : (p.correctIndex + 1) % p.choices.length; }", mode)
    pg.locator(f'#do-answers .answer[data-i="{i}"]').tap()
def invite_from_zed(pg, target=3):
    pg.evaluate("""([room, target]) => { const S = window.__fbmock; const now = Date.now();
      S.write(`duelRooms/${room}`, { host: 'u7', guest: 'u1', hostName: 'Zed', guestName: 'Tester', seed: 777, target, status: 'invited', created: now });
      S.write(`duelInvites/u1/u7`, { name: 'Zed', room, ts: now, target }); }""", [ROOM, target])
def start_as_host(pg):
    pg.locator('#h-friends').tap(); pg.wait_for_timeout(700); pg.locator('.fr-tab[data-tab=list]').tap(); pg.wait_for_timeout(700)
    pg.locator('.fr-row', has_text='Zed').get_by_role('button', name='DUEL').tap(); pg.wait_for_timeout(900)
def friend_accepts(pg, key=None):
    pg.evaluate("(key) => { const S = window.__fbmock; const k = key || Object.keys(S.db.duelRooms)[0]; S.write(`duelRooms/${k}/status`, 'playing'); S.write(`duelRooms/${k}/t0`, Date.now()); S.write(`duelInvites/u7/u1`, null); }", key)
rooms = lambda pg: pg.evaluate("Object.keys(window.__fbmock.db.duelRooms || {})")
# the room made by a rematch request: whichever room is not the first
def second_room(pg): return pg.evaluate("Object.keys(window.__fbmock.db.duelRooms || {}).find((k, i) => i > 0) || null")
def win_match(pg):
    start_as_host(pg); friend_accepts(pg); pg.wait_for_timeout(3600)
    for _ in range(5):
        tap_answer(pg, 'right'); pg.wait_for_timeout(1000)
    pg.wait_for_timeout(1900)
def zed_asks_for_rematch(pg, room='-NzedRematch00000001'):
    pg.evaluate("""(room) => { const S = window.__fbmock; const now = Date.now();
      S.write(`duelRooms/${room}`, { host: 'u7', guest: 'u1', hostName: 'Zed', guestName: 'Tester', seed: 4242, target: 5, status: 'invited', created: now });
      S.write('duelInvites/u1/u7', { name: 'Zed', room, ts: now, target: 5 }); }""", room)
    return room

with sync_playwright() as p:
    b = p.chromium.launch()

    print('Hosting a duel: invite, countdown, a full match')
    pg = fresh(b)
    pg.locator('#h-friends').tap(); pg.wait_for_timeout(700); pg.locator('.fr-tab[data-tab=list]').tap(); pg.wait_for_timeout(700)
    check(pg.locator('.fr-row', has_text='Zed').get_by_role('button', name='DUEL').count() == 1, 'every friend in the list has a DUEL button')
    back = pg.locator('section[data-screen=friends] [data-back]'); back.tap(); pg.wait_for_timeout(500)
    start_as_host(pg)
    check(view(pg) == 'duelo' and 'Zed' in text(pg, '#do-wait-p'), 'DUEL opens the duel screen with a "waiting for Zed" sheet')
    check(dbr(pg, "R.host") == 'u1' and dbr(pg, "R.guest") == 'u7' and dbr(pg, "R.status") == 'invited' and dbr(pg, "R.target") == 5, 'the room is created for the friend with the chosen target')
    check(fb(pg, "S.db.duelInvites?.u7?.u1?.name") == 'Tester' and fb(pg, "S.db.duelInvites.u7.u1.target") == 5, "Zed's inbox gets the invite")
    check(dbr(pg, "typeof R.seed === 'number' && R.seed >= 0") and dbr(pg, "typeof R.created === 'number'"), 'the room has a seed and a server timestamp')
    friend_accepts(pg); pg.wait_for_timeout(1100)
    check(not pg.evaluate("document.querySelector('#do-count').hidden") and text(pg, '#do-label') == 'FIRST TO 5', 'when Zed accepts, the 3-2-1 countdown starts')
    pg.wait_for_timeout(2300)
    check(pg.evaluate("document.querySelector('#do-count').hidden") and len(text(pg, '#do-problem')) > 0, 'GO! starts the match with a problem on screen')
    check(pg.evaluate("[...document.querySelectorAll('#do-answers .answer')].every((b) => !b.disabled && b.textContent.trim() !== '')"), 'all four buttons are live')
    check(text(pg, '#do-score') == '0 - 0' and text(pg, '#do-n0') == 'YOU' and text(pg, '#do-n1') == 'ZED', 'scoreboard shows YOU against ZED')
    tap_answer(pg, 'right'); pg.wait_for_timeout(350)
    check(text(pg, '#do-score') == '1 - 0', 'a correct tap scores right away')
    check(dbr(pg, "Object.values(R.ev).some((e) => e.u === 'u1' && e.n === 1 && typeof e.t === 'number')"), 'the tap is stored as an answer with the server time')
    check(pg.evaluate("document.querySelector('#do-card').classList.contains('ok')"), 'the card shows the point as won')
    pg.wait_for_timeout(900)
    bot(pg, 'u7', 'wrong'); pg.wait_for_timeout(300)
    check('Zed missed' in text(pg, '#do-banner') and text(pg, '#do-score') == '1 - 0', "Zed's wrong answer shows a banner (and costs them nothing at 0)")
    check(pg.evaluate("window.__duelo.st.eng.lockedUntil[1] > Date.now()"), 'a wrong answer locks the other player out for a second too')
    bot(pg, 'u7', 'right'); pg.wait_for_timeout(350)
    check(text(pg, '#do-score') == '1 - 0', 'an answer tapped inside the lock-out is ignored for everyone, not just on one phone')
    pg.wait_for_timeout(900)
    bot(pg, 'u7', 'right'); pg.wait_for_timeout(350)
    check(text(pg, '#do-score') == '1 - 1' and pg.evaluate("document.querySelector('#do-card').classList.contains('bad')"), "Zed's correct answer scores for Zed and shows the card as lost")
    pg.wait_for_timeout(900)
    tap_answer(pg, 'wrong'); pg.wait_for_timeout(350)
    check(text(pg, '#do-score') == '0 - 1', 'a wrong tap costs a point')
    check(pg.evaluate("[...document.querySelectorAll('#do-answers .answer')].every((b) => b.disabled)"), 'and locks every button for a second')
    pg.wait_for_timeout(1250)
    check(pg.evaluate("[...document.querySelectorAll('#do-answers .answer')].filter((b) => !b.disabled).length") == 3, 'the lock ends on its own; the wrong button stays off')
    for _ in range(5):
        tap_answer(pg, 'right'); pg.wait_for_timeout(1000)
    pg.wait_for_timeout(900)
    check(text(pg, '#do-result-t') == 'YOU WIN!' and text(pg, '#do-result-p') == '5 - 1', 'first to 5 wins: result sheet shows YOU WIN! 5 - 1')
    check(dbr(pg, "R.status") == 'done' and dbr(pg, "R.winner") == 'u1', 'the room records the winner')
    check(pg.evaluate("window.__store.profile.totals.duelGames") == 1, 'the duel counts in the stats')
    pg.locator('#do-r-menu').tap(); pg.wait_for_timeout(700)
    check(view(pg) == 'friends' and dbr(pg, "R.left.u1") is True, 'BACK TO FRIENDS leaves the room')
    pg.context.close()

    print('Cancelling an invite')
    pg = fresh(b); start_as_host(pg)
    check(dbr(pg, "!!R") and fb(pg, "!!S.db.duelInvites?.u7?.u1"), 'an invite is out')
    pg.locator('#do-wait-cancel').tap(); pg.wait_for_timeout(800)
    check(view(pg) == 'friends' and fb(pg, "!S.db.duelRooms") and fb(pg, "!S.db.duelInvites"), 'CANCEL withdraws the invite and deletes the room')
    pg.context.close()

    print('Friend declines')
    pg = fresh(b); start_as_host(pg)
    pg.evaluate("() => { const S = window.__fbmock; const k = Object.keys(S.db.duelRooms)[0]; S.write(`duelRooms/${k}/status`, 'declined'); S.write('duelInvites/u7/u1', null); }"); pg.wait_for_timeout(900)
    check(view(pg) == 'friends', 'when Zed declines you are sent back to Friends')
    pg.context.close()

    print('Receiving an invite: accept, play, lose')
    pg = fresh(b); invite_from_zed(pg, 3); pg.wait_for_timeout(2200)
    check(view(pg) == 'home' and text(pg, '#dlg-t') == 'DUEL!' and 'Zed' in text(pg, '#dlg-p') and 'First to 3' in text(pg, '#dlg-p'), 'an invite pops up on the menu with the name and the target')
    pg.locator('#dlg-ok').tap(); pg.wait_for_timeout(1200)
    check(view(pg) == 'duelo' and dbr(pg, "R.status") == 'playing' and dbr(pg, "typeof R.t0 === 'number'") and fb(pg, "!S.db.duelInvites?.u1"), 'ACCEPT starts the duel: status playing, start time set, invite removed')
    pg.wait_for_timeout(2600)
    check(text(pg, '#do-n1') == 'ZED' and text(pg, '#do-label') == 'FIRST TO 3' and len(text(pg, '#do-problem')) > 0, 'the guest sees the same match')
    for _ in range(3):
        bot(pg, 'u7', 'right'); pg.wait_for_timeout(1000)
    pg.wait_for_timeout(900)
    check(text(pg, '#do-result-t') == 'ZED WINS' and text(pg, '#do-result-p') == '0 - 3', 'losing shows ZED WINS and the score from your side')
    check(dbr(pg, "R.status") == 'done' and dbr(pg, "R.winner") == 'u7', 'the room records the winner')
    pg.context.close()

    print('Receiving an invite: decline')
    pg = fresh(b); invite_from_zed(pg, 5); pg.wait_for_timeout(2200)
    pg.locator('#dlg-cancel').tap(); pg.wait_for_timeout(800)
    check(view(pg) == 'home' and dbr(pg, "R.status") == 'declined' and fb(pg, "!S.db.duelInvites?.u1"), 'DECLINE tells the host and removes the invite')
    pg.context.close()

    print('Receiving an invite: a stale one is ignored; one mid-game waits for the menu')
    pg = fresh(b)
    pg.evaluate("([room]) => { const S = window.__fbmock; S.write(`duelInvites/u1/u7`, { name: 'Zed', room, ts: Date.now() - 600000, target: 5 }); }", [ROOM]); pg.wait_for_timeout(2200)
    check(not pg.evaluate("document.querySelector('#dlg') && !document.querySelector('#dlg').hidden") and fb(pg, "!S.db.duelInvites?.u1"), 'an invite that is ten minutes old never shows and is cleaned away')
    pg.context.close()

    pg = fresh(b)
    pg.locator('#h-play').tap(); pg.wait_for_timeout(450); pg.locator('#m-zen').tap(); pg.wait_for_timeout(900)
    invite_from_zed(pg, 5); pg.wait_for_timeout(2400)
    check(view(pg) == 'game' and not pg.evaluate("!document.querySelector('#dlg').hidden"), 'an invite never interrupts a game in progress')
    pg.locator('#g-pausebtn').tap(); pg.wait_for_timeout(2200)
    check(view(pg) == 'modes' and text(pg, '#dlg-t') == 'DUEL!', 'it shows as soon as you are back on a menu')
    pg.context.close()

    print('Opponent loses connection, then forfeits')
    pg = fresh(b); invite_from_zed(pg, 3); pg.wait_for_timeout(2200); pg.locator('#dlg-ok').tap(); pg.wait_for_timeout(3800)
    fb(pg, "(S.write(`duelRooms/${Object.keys(S.db.duelRooms)[0]}/left/u7`, true), 1)"); pg.wait_for_timeout(600)
    check('lost connection' in text(pg, '#do-banner'), 'a dropped opponent shows a "lost connection" banner')
    fb(pg, "(S.write(`duelRooms/${Object.keys(S.db.duelRooms)[0]}/left/u7`, null), 1)"); pg.wait_for_timeout(600)
    check(pg.evaluate("document.querySelector('#do-banner').hidden") and text(pg, '#do-result-t') == '', 'if they come back in time the match carries on')
    fb(pg, "(S.write(`duelRooms/${Object.keys(S.db.duelRooms)[0]}/left/u7`, true), 1)"); pg.wait_for_timeout(11200)
    check(text(pg, '#do-result-t') == 'YOU WIN!' and 'left the duel' in text(pg, '#do-result-p'), 'after ten seconds away they forfeit and you win')
    pg.context.close()

    print('Walking out forfeits')
    pg = fresh(b); invite_from_zed(pg, 3); pg.wait_for_timeout(2200); pg.locator('#dlg-ok').tap(); pg.wait_for_timeout(3800)
    pg.locator('#do-quit').tap(); pg.wait_for_timeout(500)
    check('LEAVE' in text(pg, '#dlg-t') and view(pg) == 'duelo', 'the back button asks before leaving a live duel')
    pg.locator('#dlg-cancel').tap(); pg.wait_for_timeout(500)
    check(view(pg) == 'duelo', 'STAY keeps you in the duel')
    pg.locator('#do-quit').tap(); pg.wait_for_timeout(500); pg.locator('#dlg-ok').tap(); pg.wait_for_timeout(900)
    check(view(pg) == 'friends' and dbr(pg, "R.status") == 'done' and dbr(pg, "R.winner") == 'u7', 'LEAVE returns to Friends and gives the win to Zed')
    pg.context.close()

    print('The other player walks out: you win')
    pg = fresh(b); invite_from_zed(pg, 3); pg.wait_for_timeout(2200); pg.locator('#dlg-ok').tap(); pg.wait_for_timeout(3800)
    fb(pg, "(S.write(`duelRooms/${Object.keys(S.db.duelRooms)[0]}/winner`, 'u1'), S.write(`duelRooms/${Object.keys(S.db.duelRooms)[0]}/status`, 'done'), 1)"); pg.wait_for_timeout(900)
    check(text(pg, '#do-result-t') == 'YOU WIN!' and 'left the duel' in text(pg, '#do-result-p'), 'when Zed leaves on purpose you win straight away')
    pg.context.close()

    print('Room disappears while waiting')
    pg = fresh(b); start_as_host(pg)
    fb(pg, "(S.write(`duelRooms/${Object.keys(S.db.duelRooms)[0]}`, null), 1)"); pg.wait_for_timeout(900)
    check(view(pg) == 'friends', 'if the room is gone before the match starts you are sent back')
    pg.context.close()


    print('Rematch: I ask, the friend accepts')
    pg = fresh(b); win_match(pg)
    check(text(pg, '#do-result-t') == 'YOU WIN!' and text(pg, '#do-rematch') == 'REMATCH' and not pg.evaluate("document.querySelector('#do-rematch').disabled"), 'the result sheet offers REMATCH')
    old = rooms(pg)[0]; old_seed = dbr(pg, "R.seed")
    pg.locator('#do-rematch').tap(); pg.wait_for_timeout(800)
    check('WAITING FOR ZED' in text(pg, '#do-rematch') and pg.evaluate("document.querySelector('#do-rematch').disabled") and 'sent' in text(pg, '#do-result-note'), 'asking shows "waiting for Zed"')
    new = second_room(pg)
    check(len(rooms(pg)) == 2 and fb(pg, f"S.db.duelRooms['{new}'].host") == 'u1' and fb(pg, f"S.db.duelRooms['{new}'].status") == 'invited' and fb(pg, f"S.db.duelRooms['{new}'].seed") != old_seed and fb(pg, "S.db.duelInvites.u7.u1.room") == new, 'a new room with a new seed, and a new invite for Zed')
    friend_accepts(pg, new); pg.wait_for_timeout(1400)
    check(not pg.evaluate("document.querySelector('#do-count').hidden") and not pg.evaluate("document.querySelector('#do-result').classList.contains('open')") and pg.evaluate("window.__duelo.st.id") == new, 'when Zed says yes the result sheet closes and the countdown starts in the new room')
    pg.wait_for_timeout(2400)
    check(text(pg, '#do-score') == '0 - 0' and len(text(pg, '#do-problem')) > 0, 'a fresh match begins at 0 - 0')
    check(fb(pg, f"S.db.duelRooms['{old}'].left.u1") is True and fb(pg, "!!S.db.duelRooms['" + new + "']"), 'the old room is left, the new one is kept')
    pg.context.close()

    print('Rematch: the friend asks, I accept')
    pg = fresh(b); win_match(pg)
    room = zed_asks_for_rematch(pg); pg.wait_for_timeout(700)
    check(text(pg, '#do-rematch') == 'ACCEPT REMATCH' and 'Zed wants a rematch' in text(pg, '#do-result-note') and not pg.evaluate("document.querySelector('#do-rematch').disabled"), "Zed's request turns the button into ACCEPT REMATCH")
    pg.locator('#do-rematch').tap(); pg.wait_for_timeout(1500)
    check(fb(pg, f"S.db.duelRooms['{room}'].status") == 'playing' and fb(pg, f"typeof S.db.duelRooms['{room}'].t0") == 'number' and fb(pg, "!S.db.duelInvites?.u1"), 'accepting starts the new room and clears the invite')
    check(not pg.evaluate("document.querySelector('#do-count').hidden") and pg.evaluate("window.__duelo.st.me") == 1 and text(pg, '#do-label') == 'FIRST TO 5', 'I am the guest this time and the countdown runs')
    pg.wait_for_timeout(2400)
    check(text(pg, '#do-score') == '0 - 0' and fb(pg, f"S.db.duelRooms['{room}'].seed") == 4242, 'the match is played on the new seed')
    bot(pg, 'u7', 'right'); pg.wait_for_timeout(400)
    check(text(pg, '#do-score') == '0 - 1', 'play works from the guest side too')
    pg.context.close()

    print('Rematch: both ask at once, the smaller id keeps hosting')
    pg = fresh(b); win_match(pg)
    pg.locator('#do-rematch').tap(); pg.wait_for_timeout(700)
    zed_asks_for_rematch(pg); pg.wait_for_timeout(900)
    check('WAITING FOR ZED' in text(pg, '#do-rematch') and len(rooms(pg)) == 3, 'I keep my own request and wait (u1 < u7)')
    pg.context.close()

    print('Rematch: leaving, withdrawals and people who left')
    pg = fresh(b); win_match(pg)
    pg.locator('#do-rematch').tap(); pg.wait_for_timeout(700)
    pg.locator('#do-r-menu').tap(); pg.wait_for_timeout(900)
    check(view(pg) == 'friends' and len(rooms(pg)) == 1 and fb(pg, "!S.db.duelInvites?.u7?.u1"), 'leaving withdraws my rematch request')
    pg.context.close()
    pg = fresh(b); win_match(pg)
    room = zed_asks_for_rematch(pg); pg.wait_for_timeout(700)
    pg.locator('#do-r-menu').tap(); pg.wait_for_timeout(900)
    check(fb(pg, f"S.db.duelRooms['{room}'].status") == 'declined' and fb(pg, "!S.db.duelInvites?.u1") and view(pg) == 'friends', 'leaving turns down his request (no pop-up follows me to the menu)')
    pg.wait_for_timeout(1800)
    check(not pg.evaluate("!document.querySelector('#dlg').hidden"), 'and no stale invite pops up afterwards')
    pg.context.close()
    pg = fresh(b); win_match(pg)
    room = zed_asks_for_rematch(pg); pg.wait_for_timeout(700)
    pg.evaluate("(room) => { const S = window.__fbmock; S.write('duelInvites/u1/u7', null); S.write(`duelRooms/${room}`, null); }", room); pg.wait_for_timeout(600)
    check(text(pg, '#do-rematch') == 'REMATCH' and text(pg, '#do-result-note') == '', 'if Zed takes the request back the button goes back to REMATCH')
    pg.context.close()
    pg = fresh(b); win_match(pg)
    pg.locator('#do-rematch').tap(); pg.wait_for_timeout(700)
    fb(pg, f"(S.write(`duelRooms/${{Object.keys(S.db.duelRooms)[0]}}/left/u7`, true), 1)"); pg.wait_for_timeout(2300)
    check(pg.evaluate("document.querySelector('#do-rematch').disabled") and 'Zed left' in text(pg, '#do-result-note') and len(rooms(pg)) == 1, 'if Zed leaves, REMATCH is off and my request is withdrawn')
    pg.context.close()
    pg = fresh(b); invite_from_zed(pg, 3); pg.wait_for_timeout(2200); pg.locator('#dlg-ok').tap(); pg.wait_for_timeout(3800)
    fb(pg, "(S.write(`duelRooms/${Object.keys(S.db.duelRooms)[0]}/winner`, 'u1'), S.write(`duelRooms/${Object.keys(S.db.duelRooms)[0]}/status`, 'done'), 1)"); pg.wait_for_timeout(900)
    check(pg.evaluate("document.querySelector('#do-rematch').disabled"), 'no rematch after the other player walked out')
    pg.context.close()

    print('Online status')
    pg = fresh(b, signup=False)
    check(pg.evaluate("document.querySelector('#s-online-row').hidden") is True, 'signed out: no online switch to show')
    pg.context.close()
    pg = fresh(b); pg.wait_for_timeout(500)
    check(fb(pg, "S.db.presence?.u1") is True, 'signing in marks me online')
    pg.locator('#h-friends').tap(); pg.wait_for_timeout(700); pg.locator('.fr-tab[data-tab=list]').tap(); pg.wait_for_timeout(700)
    check(pg.locator('.fr-row .fr-dot').count() == 1 and pg.evaluate("document.querySelector('.fr-dot').hidden") and 'btn-ghost' in pg.locator('.fr-row .btn-sm').first.get_attribute('class'), 'a friend who is not around has no dot and a quiet DUEL button')
    fb(pg, "(S.write('presence/u7', true), 1)"); pg.wait_for_timeout(400)
    check(not pg.evaluate("document.querySelector('.fr-dot').hidden") and 'btn-primary' in pg.locator('.fr-row .btn-sm').first.get_attribute('class') and '(online)' in pg.locator('.fr-row .btn-sm').first.get_attribute('aria-label'), 'a dot and a solid DUEL button appear live when Zed comes online')
    fb(pg, "(S.write('presence/u7', null), 1)"); pg.wait_for_timeout(400)
    check(pg.evaluate("document.querySelector('.fr-dot').hidden"), 'and go again when he leaves')
    pg.locator('section[data-screen=friends] [data-back]').tap(); pg.wait_for_timeout(500)
    pg.locator('#h-settings').tap(); pg.wait_for_timeout(600)
    check(pg.evaluate("document.querySelector('#s-online-row').hidden") is False and pg.evaluate("document.querySelector('#s-online').checked") is True, 'Settings has "Show when I am online", on by default')
    pg.locator('#s-online-row').tap(); pg.wait_for_timeout(500)
    check(fb(pg, "S.db.presence?.u1") is None and pg.evaluate("window.__store.settings.showOnline") is False, 'switching it off removes my status at once')
    pg.locator('#s-online-row').tap(); pg.wait_for_timeout(500)
    check(fb(pg, "S.db.presence?.u1") is True, 'switching it back on restores it')
    pg.evaluate("() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); }"); pg.wait_for_timeout(500)
    check(fb(pg, "S.db.presence?.u1") is None, 'sending the app to the background shows me as offline')
    pg.evaluate("() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); }"); pg.wait_for_timeout(500)
    check(fb(pg, "S.db.presence?.u1") is True, 'and coming back shows me online again')
    fb(pg, "(S.disconnect(), 1)"); pg.wait_for_timeout(300)
    check(fb(pg, "S.db.presence?.u1") is None, 'a dropped connection clears it (the server does this through onDisconnect)')
    pg.context.close()
    pg = fresh(b); pg.wait_for_timeout(500)
    pg.evaluate("window.__cloud.signOut()"); pg.wait_for_timeout(700)
    check(fb(pg, "S.db.presence?.u1") is None, 'signing out clears my status')
    pg.context.close()

    b.close()

if errors: print('\nConsole / page errors:'); [print('  ', e) for e in errors[:8]]
check(not errors, 'no page or console errors during any duel')
print(f"\n{'FAILED: ' + str(len(fails)) if fails else 'All online duel checks passed'}")
sys.exit(1 if fails else 0)
