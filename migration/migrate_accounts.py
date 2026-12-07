"""Copy the legacy account tables from a consistent SQLite snapshot into a new database."""

import argparse
from contextlib import closing
from pathlib import Path
import sqlite3


SCHEMA = Path(__file__).resolve().parents[1] / 'frontend' / 'app' / 'account-schema.sql'
TABLES = {
    'users': ('id', 'username', 'password_hash', 'preferred_source', 'created_at', 'last_login_at'),
    'watch_progress': ('user_id', 'vod_id', 'current_time', 'duration', 'source', 'yt_index', 'updated_at'),
    'watch_history': ('id', 'user_id', 'vod_id', 'watched_at', 'source', 'yt_index'),
    'favorites': ('user_id', 'vod_id', 'created_at'),
    'karaoke_favorites': ('user_id', 'song_folder', 'created_at'),
    'model_favorites': ('user_id', 'model_slug', 'created_at'),
}


def migrate(source: Path, destination: Path) -> dict[str, int]:
    source = source.resolve(strict=True)
    destination = destination.resolve()
    destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    destination.touch(mode=0o600, exist_ok=False)
    try:
        with closing(sqlite3.connect(f'{source.as_uri()}?mode=ro', uri=True)) as legacy, \
                closing(sqlite3.connect(destination)) as accounts:
            legacy.execute('BEGIN')
            accounts.executescript(SCHEMA.read_text(encoding='utf-8'))
            totals = {}
            with accounts:
                for table, fields in TABLES.items():
                    columns = ', '.join(f'"{field}"' for field in fields)
                    placeholders = ', '.join('?' for _ in fields)
                    rows = legacy.execute(f'SELECT {columns} FROM {table}')
                    result = accounts.executemany(f'INSERT INTO {table} ({columns}) VALUES ({placeholders})', rows)
                    totals[table] = result.rowcount
                if accounts.execute('PRAGMA foreign_key_check').fetchone():
                    raise ValueError('The imported account data has broken user references.')
            return totals
    except BaseException:
        destination.unlink()
        raise


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Legacy SQLite snapshot')
    parser.add_argument('destination', type=Path, help='New accounts database path')
    arguments = parser.parse_args()
    try:
        totals = migrate(arguments.source, arguments.destination)
    except (OSError, sqlite3.Error, ValueError) as error:
        parser.exit(1, f'Migration failed: {error}\n')
    for table, count in totals.items():
        print(f'{table}: {count}')


if __name__ == '__main__':
    main()
