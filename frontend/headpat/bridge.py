"""Serve one local request to the Headpat engine over stdin/stdout."""

import json
import re
import sys
import time
import uuid

import engine
from store import configure


LIMITS = {
    'state': (180, 60), 'heartbeat': (240, 60), 'headpat': (900, 60),
    'purchase': (60, 60), 'recovery-code': (3, 3600), 'recover': (10, 3600),
}


def resolve_session(db, guest, user_id):
    guest = guest if isinstance(guest, str) and re.fullmatch(r'[a-f0-9]{32}', guest) else None
    if guest and db.execute('SELECT user_id FROM pet_sessions WHERE session_id = ? AND user_id IS NOT NULL', (guest,)).fetchone():
        guest = None
    if not user_id:
        return guest or uuid.uuid4().hex
    if not guest:
        existing = db.execute('SELECT session_id FROM pet_sessions WHERE user_id = ?', (user_id,)).fetchone()
        if existing:
            return existing['session_id']
    return engine.link_pet_session(guest or uuid.uuid4().hex, user_id)


def allowed(db, session, action):
    limit, seconds = LIMITS[action]
    window = int(time.time()) // seconds
    row = db.execute('''INSERT INTO pet_request_limits VALUES (?, ?, ?, 1)
      ON CONFLICT(session_id, action) DO UPDATE SET
        attempts = CASE WHEN window = excluded.window THEN attempts + 1 ELSE 1 END,
        window = excluded.window RETURNING attempts''', (session, action, window)).fetchone()
    db.commit()
    return row['attempts'] <= limit


def handle(db, request):
    action = request['action']
    if action == 'total':
        return 200, {'total': engine.get_global_headpats()}, None
    if action == 'leaderboard':
        return 200, {'leaderboard': engine.get_pet_leaderboard()}, None
    user_id = request.get('userId')
    guest = request.get('guest')
    legacy_guest = request.get('legacyGuest')
    if not guest and legacy_guest and db.execute(
        'SELECT 1 FROM pet_sessions WHERE session_id = ? AND user_id IS NULL', (legacy_guest,)
    ).fetchone():
        guest = legacy_guest
    session = resolve_session(db, guest, user_id)
    guest = '' if user_id else session
    if not allowed(db, session, action):
        return 429, {'error': 'Too many requests. Try again shortly.'}, guest
    if action == 'state':
        return 200, {**engine.get_pet_state(session), 'production': engine.PRODUCTION_UPGRADES,
                     'account_linked': bool(user_id)}, guest
    if action == 'heartbeat':
        return 200, engine.get_pet_heartbeat(session), guest
    if action == 'headpat':
        return 200, engine.record_headpat(session), guest
    if action == 'purchase':
        status, state = engine.purchase_upgrade(session, request['value'])
        errors = {'invalid': (400, 'Unknown upgrade.'), 'locked': (409, 'This upgrade is still locked.'),
                  'unaffordable': (409, 'Not enough IQ.')}
        if status in errors:
            code, error = errors[status]
            return code, {'error': error}, guest
        return 200, state, guest
    if action == 'recovery-code':
        return 200, {'code': engine.create_recovery_code(session)}, guest
    recovered = engine.redeem_recovery_code(request['value'], user_id)
    if not recovered:
        return 400, {'error': 'Invalid or already-used recovery code.'}, guest
    session = engine.link_pet_session(recovered, user_id) if user_id else recovered
    return 200, {**engine.get_pet_state(session), 'account_linked': bool(user_id)}, '' if user_id else session


def main():
    request = json.load(sys.stdin)
    db = configure(request['db'], request['accounts'])
    try:
        status, payload, guest = handle(db, request)
        print(json.dumps({'status': status, 'payload': payload, 'guest': guest}))
    finally:
        db.close()


if __name__ == '__main__':
    main()
