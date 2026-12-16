# Production cutover

This deployment uses Linux x86-64, Docker Compose, and an HTTPS reverse proxy. The included Compose file adds the web service to the external `henyavault-edge` network under `henya-vault-next:5000`. It keeps the recorder opt-in so staging the web service cannot start a competing capture.

## Prepare data

- Take a consistent SQLite backup of `$legacy/data/users.db` using SQLite's backup API. The live database uses WAL. Use the same backup for all exports and take the final backup after the legacy app and recorder have stopped writing. Keep the legacy stack and pre-migration filesystem backup available for rollback.
- Create a private persistent state directory owned by service UID/GID `10001:10001`. Use a fresh destination for each database. Run the archive migration and metadata export under that UID or ensure it owns and can write the generated sidecars. Confirm it can traverse and write the archive, Karaoke, models, and pictures directories.
- Use a staging copy or filesystem snapshot when rehearsing. The layout migration renames live directories in place, so the old Flask app cannot keep serving those paths during the final apply.

From the release root, use paths visible to the migration process. Omit `--apply` to preview the layout, metadata, catalog, and video preparation commands. The account and Headpat commands require new destination files.

Stage legacy thumbnails in `$state/migration-inputs/thumbnails` so the metadata exporter can use a verified copy. The exporter places the referenced thumbnails beside the recordings. The staged thumbnail directory is a migration input only.

```sh
python3 -B migration/migrate_archive.py "$archive" --twitch-stream 657 --apply
python3 -B migration/migrate_metadata.py "$archive" --database "$snapshot" --thumbnails "$state/migration-inputs/thumbnails" --apply
python3 -B migration/prepare_browser_video.py "$archive" --apply
python3 -B migration/copy_legacy_media.py "$legacy" "$state/assets" --apply
python3 -B migration/export_music_models.py "$snapshot" "$legacy/data/karaoke.json" "$state/assets" --apply
python3 -B migration/migrate_accounts.py "$snapshot" "$state/accounts.db"
python3 -B migration/migrate_headpat.py "$snapshot" "$state/headpat.db"
```

The video preparation step needs FFmpeg and FFprobe. It keeps the original MKVs available for download. It copies H.264 and AAC tracks when compatible and encodes incompatible tracks for browser playback. Allow time and disk space for the additional MP4 files.

The media copy stages independent `models/`, `pictures/`, and `branding/` directories under `$state/assets` and provides `home-hero.png`. It verifies existing files on repeat runs and stops if a destination differs. Run it under the service UID or pass `--owner 10001:10001` when running as root. Copy only the recorder settings into a private `$state/recorder` directory. Install a Linux x64 `TwitchDownloaderCLI` at `$state/bin/TwitchDownloaderCLI` and make it executable by the service. If carrying over old recorder archives, copy them into `$archive/Archived Live Recordings` so archive and restore can rename files on the same filesystem.

If media was staged before cutover, run the media copy again without `--apply` against the final legacy inventory. Review any conflicts before merging, so changes made through either editor are preserved.

## Configure the containers

Set these in the Compose environment. Keep application secrets in the separate private file specified by `VAULT_SERVICE_ENV`.

```dotenv
VAULT_STATE_ROOT=/srv/henya-vault
VAULT_MEDIA_ROOT=/srv/media/archive
VAULT_SERVICE_ENV=/srv/henya-vault/service.env
```

Save this as `$state/vault-data.json` and populate `administrators` with the intended existing account usernames.

```json
{
  "administrators": [],
  "archiveDir": "/archive",
  "assetsDir": "/vault/assets",
  "karaokeDir": "/archive/Karaoke",
  "accountsDb": "/vault/accounts.db",
  "headpatDb": "/vault/headpat.db",
  "emoteCacheDir": "/vault/emotes",
  "recorderStateDir": "/vault/recorder",
  "liveRecordingsDir": "/archive/Live Recordings",
  "archivedRecordingsDir": "/archive/Archived Live Recordings"
}
```

Set `VAULT_ORIGIN` to the exact public HTTPS origin. For automatic legacy guest Headpat recovery, supply the old Flask signing secret as `VAULT_HEADPAT_LEGACY_SECRET` and keep the original cookie hostname. Enable `VAULT_RECORDER_PUBLIC_URL` only after routing the signed Twitch EventSub endpoint successfully. Where the main app needs Twitch VOD timestamp lookup, supply its Twitch client credentials through the private service environment.

## Switch the edge and services

1. Build the release with `docker compose -f compose.production.yml build web` and stage only `web`. Verify the login, artwork, playback and range responses, uploads, and private VOD permissions using the new upstream.
2. Before exposing the new archive, disable the legacy direct `/media/vods/` Nginx alias on **every hostname that points at the shared Henya archive**, including staging and dev. It bypasses the app's privacy checks. Purge cached VOD assets where applicable and test that the direct alias returns 404. Update or retire the legacy Karaoke mount pointing at `[ Karaoke ]`.
3. Set the production upstream to `henya-vault-next:5000`, preserve the public Host and forwarded HTTPS protocol, and forward `/_next/`, `/assets`, `/picture-image`, and the app API routes. Retire the legacy production model, picture, branding, and thumbnail aliases or repoint any required compatibility routes at the new storage. Allow Karaoke upload sizes at the edge up to the app limit of 2 GiB. Verify the cutover through the public HTTPS origin.
4. Start the new recorder only after the old recorder has stopped, with `docker compose -f compose.production.yml --profile recorder up -d recorder`. Confirm it polls and can write to the archive before relying on it.

The legacy Discord notifier is a separate service and is outside this release's cutover. Confirm how it will receive the new archive events before retiring its legacy data source.

## Enable the YouTube sign-in browser

After deploying a release that includes the YouTube browser, start the optional service from the release directory with the existing deployment project name and environment file.

```sh
docker compose --project-name henya-vault --env-file /srv/henya-vault/compose.env -f compose.production.yml --profile youtube-browser up -d --build youtube-browser
```

Run this again when an update changes the browser service. Update the pinned recorder image separately while it is idle to pick up the saved-session mount.

Open **Admin tools → YouTube sign-in**, sign in inside the remote browser, and choose **Save YouTube session** after reaching YouTube. You can then use **Retry now** on a pending import. The browser has no published port or archive mount. The web container connects through a Unix socket, and the recorder reads the saved YouTube cookies from a separate private volume. **Clear saved session** removes the saved cookies. The sign-in browser closes after 15 minutes without input.
