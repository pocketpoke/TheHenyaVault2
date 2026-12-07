# Release updater

The updater runs on the Docker host with Python 3.12 or newer. It checks the latest stable GitHub release, verifies the source bundle against its published SHA-256 checksum, builds the Docker image, and checks a temporary container without production mounts. It then updates the existing Compose web service and verifies the reported version. A failed switch restores the previous web image and Compose file. An interrupted update is recovered on the next run.

The recorder stays on its pinned image while web updates run. Use `VAULT_RECORDER_IMAGE` to select its version and switch it separately when no capture is active. Back up persistent databases before deploying versions with database schema changes. A web rollback does not restore data files.

## Register a running deployment

Complete the first deployment using the [production guide](production.md). Keep the Compose project name and environment file stable across releases. Use an updater directory writable only by the deploy account, which needs permission to manage Docker.

```sh
python3 deploy/update.py \
  --root /srv/henya-vault/updates \
  --project henya-vault \
  --compose-env /srv/henya-vault/compose.env \
  --adopt /srv/henya-vault/releases/v0.1.0
```

Copy `deploy/update.py` to a stable path outside the release directories, such as `/usr/local/lib/henya-vault/update.py`. Run it with the same first three options and no `--adopt` to apply updates, or add `--check` to see whether a newer release is available. Set `--repository` for a fork. Public repositories work without a token. For a private repository, supply a read-only token through `VAULT_GITHUB_TOKEN` in the updater's private environment.

## Schedule updates

The included systemd units use the paths and project name above. Adjust those values to match the deployment before installing the units. Enable the timer only after a manual check succeeds.

```sh
sudo install -D -m 0755 deploy/update.py /usr/local/lib/henya-vault/update.py
sudo install -m 0644 deploy/henya-vault-update.service deploy/henya-vault-update.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now henya-vault-update.timer
sudo journalctl -u henya-vault-update.service
```
