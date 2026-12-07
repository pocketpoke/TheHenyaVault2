# The Henya Vault frontend

Run from this folder with Node.js 24 and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm dev --hostname 127.0.0.1 --port 3048
```

Copy `vault-data.example.json` to `vault-data.json` in this directory and edit the paths. Relative paths in the JSON are relative to the file. To use a config kept outside a release directory, set `VAULT_DATA_CONFIG` to its absolute path. Restart the app after editing the file. The config is optional and the local copy is excluded from Git.

| Setting | Data |
| --- | --- |
| `archiveDir` | Archive root containing `Streams/` with stream sidecars and thumbnails |
| `assetsDir` | Root for `model-catalog.json`, `karaoke-catalog.json`, and the default locations below |
| `brandingDir`, `modelsDir`, `picturesDir`, `karaokeDir` | Optional directory overrides. Default to `branding/`, `models/`, `pictures/`, and `Karaoke/` under `assetsDir` |
| `sampleDir` | Optional development playback samples. Defaults to `watch-sample-813/` under `assetsDir` |
| `accountsDb`, `headpatDb` | Writable SQLite files for accounts and Headpat |
| `emoteCacheDir` | Writable directory for provider images and emote catalogs |

Existing `VAULT_*_DIR` and `VAULT_*_DB` environment variables still override their corresponding JSON settings. Keep secrets in environment variables.

For local development, stream 813 can use tagged Twitch and YouTube excerpts (10:00–11:30) and replay files under `watch-sample-813/` in the assets directory. `VAULT_SAMPLE_MODE=0` disables these routes in development. Production defaults to disabled.

## VOD metadata

The frontend reads VOD metadata from the archive. Recording durations are stored as `duration_seconds` on each source in `recording.json`. Shared Discord emote aliases are stored in `Streams/discord-emojis.json`.

To add these fields to an archive migrated with an older version, stop archive edits and run the backfill from the repository root. Omit `--apply` for a dry run. Existing durations and editor changes are preserved.

```sh
python migration/migrate_metadata.py /srv/henya/archives --database /path/to/legacy.db --backfill --apply
```

Remove the old `metadataDb` key from existing Vault data configs.

## 24/7 Replay

`/live` uses a shared UTC schedule to shuffle and replay local MP4 and WebM recordings from the configured archive. Viewers join the current recording at the scheduled position, even if nobody was watching before. The rotation uses one available source per stream part, preferring Twitch when both platforms have media. It uses sidecar or catalog durations when available and can read missing durations with FFmpeg. Keep the archive and server clocks consistent across instances.

The ghost archive contains empty video placeholders. 24/7 Replay skips them and plays the stream 813 sample on repeat in development when no real recordings are available.

Twitch replay emotes use the archived images when available. YouTube replay emotes use the image references recorded in the chat replay. Provider images and 7TV catalogs are saved under `.emote-cache` with no expiry. Unavailable images fall back to their emote text.

Watch pages can share a source-specific link, resume saved progress, download the original recording or raw chat replay, and export an MP4 clip. The clip route uses the bundled FFmpeg executable by default. Set `FFMPEG_PATH` to use a different executable.

## Account data

The app stores account data in `frontend/.account-data/accounts.db`. Set `VAULT_ACCOUNTS_DB` to an absolute path to use a different database. For a deployment behind a proxy, set `VAULT_ORIGIN` to the exact public origin, such as `https://vault.example.org`, for account request validation and secure cookies.

Run the migration from the workspace root against a consistent SQLite backup of the legacy database. Choose a destination that doesn't already exist.

```sh
python migration/migrate_accounts.py snapshots/users.db frontend/.account-data/accounts.db
```

The migration copies users, existing password hashes, source preferences, watch progress and history, and VOD, Karaoke, and model favorites. Users establish a new session by signing in with their existing passwords. The account database is runtime data and should be backed up separately.

## Administrators

### Live recorder

The Vault ships with the Twitch capture worker ported from the legacy app. Run it as a separate service from the repository root with Python, Streamlink, and FFmpeg available. Keep the frontend and worker pointed at the same `vault-data.json` and writable recorder directories.

```sh
python -m pip install -r recorder/requirements.txt
python -m recorder.worker
```

In **Live Recorder** in the admin sidebar, configure Twitch credentials, monitor polling and capture progress, pause new captures, and archive or restore finished recordings. Pausing lets a capture already in progress finish. The worker reads process environment variables and the JSON config directly. When using environment overrides, export them to both services. Keep the recorder state directory private because the settings file contains server credentials.

New captures publish automatically to the VOD archive when the stream ends and the MP4 is ready. The worker writes archive sidecars, generates a thumbnail when possible, and retries incomplete publication. Existing captures and captures interrupted by a worker shutdown are excluded. The worker needs write access to the archive, including its `Streams` directory.

Set `recorderStateDir`, `liveRecordingsDir`, and `archivedRecordingsDir` in the data config. Keep the two recording directories on the same filesystem for archive and restore. After migration, use the normalized `Live Recordings` folder after archive migration. Stop the old capture service when switching to the new worker. Keep one worker per recorder state directory.

Polling works on its own. For EventSub, set `VAULT_RECORDER_PUBLIC_URL` to the public HTTPS origin in both services and expose `/webhooks/twitch/eventsub` through the proxy.

```json
"administrators": ["YourUsername"]
```

Add existing usernames to the `administrators` list in `vault-data.json` and restart the web app. To revoke access, remove the username and restart. A listed username cannot be registered or deleted while it is reserved in the config. On upgrades, copy any intended administrators into the config before starting the new version.

Administrators can open **Edit** on a VOD to change metadata for each recording. Title, categories, offsets, tags, and thumbnail filename are written to the recording’s `recording.json`. Replacement images are kept beside that file. Stream privacy and audit history are written to the stream’s `stream.json`. Undo appends an audit entry and refuses to overwrite fields changed since the selected edit. The deployment service needs write access to the archive to save edits.

Community tag imports can look up a Twitch VOD’s creation time through Twitch Helix. Configure `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` in the server environment. If Twitch no longer lists the VOD, verify an estimate from matching tags or enter the recording start time manually.

## Headpat data


Headpat runs the original game rules with Python 3.10+ and stores game saves in `frontend/.headpat-data/headpat.db`. Set `HEADPAT_PYTHON` to the executable path if Python is unavailable on PATH. On the local Windows workspace, the server can also use the bundled Python runtime. Set `VAULT_HEADPAT_DB` to use another Headpat database. Linked saves use user IDs from the account database, which the game reads in read-only mode.

To migrate a fresh backup, stop writes to the destination and create a new game database from the workspace root.

```sh
python migration/migrate_headpat.py snapshots/users.db frontend/.headpat-data/headpat.db
```

Linked saves carry over under the same account IDs. To carry over guest saves automatically, deploy on the original cookie hostname over HTTPS and set the server-only `VAULT_HEADPAT_LEGACY_SECRET` to the previous Flask deployment's `SECRET_KEY` through the deployment's secret store. The default legacy cookie name is `session`. Set `VAULT_HEADPAT_LEGACY_COOKIE` for a different name, such as `henyavault_staging_session`. The bridge verifies the legacy cookie's signature and original 31-day age limit, and only uses it to locate an existing guest save. It issues the new Headpat cookie after recognizing the save. Leave the secret unset in local development and remove it from the new deployment after the legacy cookie window closes.

Guests whose old cookie has expired or been removed can still use a recovery code. Browsers only send the original cookie to its matching hostname and path, so a localhost instance cannot import the cookie from the public site.
