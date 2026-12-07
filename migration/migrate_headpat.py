"""Move only the Headpat tables from a legacy SQLite snapshot to a new database."""

import argparse
from contextlib import closing
from pathlib import Path
import sqlite3


SCHEMA = Path(__file__).resolve().parents[1] / 'frontend' / 'headpat' / 'schema.sql'
TABLES = {
    'global_headpats': ('id', 'total'),
    'global_headpat_events': ('event_id', 'created_at'),
    'pet_sessions': ('session_id', 'user_id', 'iq', 'manual_clicks', 'last_accrued_at'),
    'pet_recovery_codes': ('code_hash', 'session_id', 'created_at', 'used_at'),
    'pet_upgrades': ('session_id', 'upgrade_id', 'owned'),
    'pet_special_upgrades': ('session_id', 'upgrade_id', 'purchased_at'),
    'pet_effects': ('session_id', 'effect_id', 'next_trigger_at', 'active_until'),
}


def export_rows(source: sqlite3.Connection) -> dict[str, list]:
    source.execute('BEGIN')
    return {table: source.execute(f'SELECT {", ".join(fields)} FROM {table}').fetchall()
            for table, fields in TABLES.items()}


def write_export(rows: dict[str, list], destination: Path) -> dict[str, int]:
    destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    destination.touch(mode=0o600, exist_ok=False)
    try:
        with closing(sqlite3.connect(destination)) as game:
            game.executescript(SCHEMA.read_text(encoding='utf-8'))
            with game:
                game.execute('DELETE FROM global_headpats')
                for table, fields in TABLES.items():
                    markers = ', '.join('?' for _ in fields)
                    game.executemany(f'INSERT INTO {table} ({", ".join(fields)}) VALUES ({markers})', rows[table])
                if game.execute('PRAGMA foreign_key_check').fetchone():
                    raise ValueError('Migrated Headpat data has invalid save references')
    except BaseException:
        destination.unlink()
        raise
    return {table: len(rows[table]) for table in TABLES}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    try:
        uri = args.source.resolve(strict=True).as_uri() + '?mode=ro'
        with closing(sqlite3.connect(uri, uri=True)) as source:
            totals = write_export(export_rows(source), args.destination.resolve())
    except (OSError, sqlite3.Error, ValueError) as error:
        parser.exit(1, f'Migration failed: {error}\n')
    for table, count in totals.items():
        print(f'{table}: {count}')


if __name__ == '__main__':
    main()
