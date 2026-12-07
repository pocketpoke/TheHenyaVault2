"""SQLite adapter for the imported Headpat engine."""

from pathlib import Path
import sqlite3


SCHEMA = Path(__file__).with_name('schema.sql')
_db = None


def configure(game_path: str, account_path: str) -> sqlite3.Connection:
    global _db
    game = Path(game_path).resolve()
    accounts = Path(account_path).resolve()
    if game == accounts:
        raise ValueError('Headpat requires a separate database')
    game.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    _db = sqlite3.connect(game, timeout=8, uri=True)
    _db.row_factory = sqlite3.Row
    _db.execute('PRAGMA foreign_keys = ON')
    if _db.execute('PRAGMA user_version').fetchone()[0] == 0:
        _db.executescript(SCHEMA.read_text(encoding='utf-8'))
    if accounts.is_file():
        _db.execute('ATTACH DATABASE ? AS accounts', (accounts.as_uri() + '?mode=ro',))
        _db.execute('CREATE TEMP VIEW users AS SELECT id, username FROM accounts.users')
    else:
        _db.execute('CREATE TEMP VIEW users AS SELECT NULL AS id, NULL AS username WHERE 0')
    return _db


def get_db() -> sqlite3.Connection:
    if _db is None:
        raise RuntimeError('Headpat database has not been configured')
    return _db
