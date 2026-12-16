# The Henya Vault

The Vault indexes Henya's streams, community tags, karaoke, models, and pictures. It also includes account activity, favorites, and Headpat.

## Run locally

Use Node.js 24, the pnpm version in [frontend/package.json](frontend/package.json), and Python 3.10+ for Headpat and migrations.

```sh
cd frontend
pnpm install --frozen-lockfile
pnpm dev --hostname 127.0.0.1 --port 3048
```

The app can start with an empty catalog. Archive media, copied assets, catalog snapshots, local playback samples, account and Headpat databases, and emote caches stay outside Git. See the [frontend guide](frontend/README.md) for the layout and migration commands.

## Live recorder

Install [TwitchDownloaderCLI](https://github.com/lay295/TwitchDownloader/releases) on the recorder worker's `PATH` or set `TWITCHDL_BIN` in its environment. After a recording is published, the worker downloads the matching Twitch VOD's chat into the archive and updates the recording sidecar. If Twitch has yet to make the replay available, the worker retries in the background while the published video remains playable.

The VOD editor can queue a YouTube video for download by the recorder worker. Select the Twitch recording to link, set the YouTube part number if needed, and paste the exact YouTube video link. The editor shows failed attempts and lets administrators retry immediately or cancel scheduled retries. Enable the feature by updating both the web app and the recorder worker. The recorder image includes yt-dlp, Node, and FFmpeg.

## Cut a release

Use semantic versioning in `frontend/package.json`. The sidebar displays that version. Use a patch for fixes, a minor release for compatible additions, and a major release for breaking changes once the project reaches 1.0. The starting version is `0.1.0`.

GitHub Actions builds and smoke-tests `main`, then publishes a release for the package version if that release does not already exist. Version tags can also trigger publication and must match the package version. Releases include the source bundle, its SHA-256 checksum, and release notes.

Bump the package version and commit `releases/vX.Y.Z.md` with the changes since the previous published version. Start with `## What's new` and briefly describe what visitors can do or see, in plain language. Omit that section for releases without user-facing features. Finish with `## Technical changes and fixes` and briefly list the fixes, performance work, or deployment changes. The workflow requires this section and uses the Markdown file as the GitHub release description.

## Deploy or update

1. Download the selected release's `henya-vault-vX.Y.Z.tar.gz` and its `.sha256` file. Run `sha256sum -c henya-vault-vX.Y.Z.tar.gz.sha256` before extracting.
2. Extract each release to its own directory. Copy [the data config template](frontend/vault-data.example.json) to persistent storage, set its paths, and point `VAULT_DATA_CONFIG` at it. See [the environment template](frontend/.env.example) for service settings and the [frontend guide](frontend/README.md) for data config keys.
3. From the extracted `frontend` directory, run `pnpm install --frozen-lockfile`, `pnpm build`, and `pnpm start`. Run the service behind the HTTPS reverse proxy and set `VAULT_ORIGIN` to the public origin.
4. For updates, back up the persistent databases, build the new release alongside the active one, then switch the service to the new release. Keep the previous release and its database backups available for rollback.

24/7 Replay and VOD watch pages play MP4 and WebM from the configured archive, including MP4 playback copies prepared from legacy MKVs. See the [production cutover guide](deploy/production.md) for migration and initial deployment, and the [updater guide](deploy/updater.md) for subsequent releases.
