"""Export the legacy model and Karaoke indexes to the new assets directory."""

import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3


MODELS = {
    "models": "slug",
    "model_credits": "model_slug, sort_order, id",
    "model_toggles": "model_slug, sort_order, id",
    "model_updates": "model_slug, sort_order, id",
    "model_history": "model_slug, sort_order, id",
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("karaoke_index", type=Path)
    parser.add_argument("assets", type=Path)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    try:
        uri = args.database.resolve(strict=True).as_uri() + "?mode=ro"
        with closing(sqlite3.connect(uri, uri=True)) as db:
            db.row_factory = sqlite3.Row
            db.execute("BEGIN")
            models = {table: [dict(row) for row in db.execute(f"SELECT * FROM {table} ORDER BY {order}")]
                      for table, order in MODELS.items()}
        karaoke = json.loads(args.karaoke_index.read_text(encoding="utf-8-sig"))
        if not isinstance(karaoke, list) or any(
            not isinstance(row, dict) or not {"folder", "song", "artist", "video", "audio"} <= row.keys()
            for row in karaoke
        ):
            raise ValueError("Unexpected legacy Karaoke catalog format")
        output = {"model-catalog.json": models, "karaoke-catalog.json": karaoke}
        planned = {}
        for name, data in output.items():
            target = args.assets / name
            if target.is_symlink() or (target.exists() and json.loads(target.read_bytes()) != data):
                raise ValueError(f"Existing catalog differs: {target}")
            planned[target] = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
        if args.apply:
            args.assets.mkdir(parents=True, exist_ok=True)
            for target, data in planned.items():
                if not target.exists():
                    with target.open("x", encoding="utf-8") as output_file:
                        output_file.write(data)
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.exit(1, f"Catalog export failed: {error}\n")
    print(f"{'Exported' if args.apply else 'Would export'} {len(models['models'])} models and {len(karaoke)} Karaoke entries.")


if __name__ == "__main__":
    main()
