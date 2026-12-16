FROM node:24-bookworm-slim AS build
WORKDIR /app/frontend
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager')" && pnpm install --frozen-lockfile
COPY frontend/ ./
RUN VAULT_SAMPLE_MODE=0 pnpm build

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg python3 python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/vault-python
COPY recorder/requirements.txt /tmp/recorder-requirements.txt
RUN /opt/vault-python/bin/pip install --no-cache-dir -r /tmp/recorder-requirements.txt
ENV PATH="/opt/vault-python/bin:${PATH}" HOME=/tmp NODE_ENV=production VAULT_SAMPLE_MODE=0 FFMPEG_PATH=/usr/bin/ffmpeg
WORKDIR /app
COPY --from=build /app/frontend /app/frontend
COPY recorder/ /app/recorder/
COPY migration/ /app/migration/
COPY utilities/ /app/utilities/
RUN mkdir -p /app/frontend/.next/cache /run/vault-youtube /var/lib/vault-youtube && touch /run/vault-youtube/.volume /var/lib/vault-youtube/.volume && chown -R 10001:10001 /app/frontend/.next/cache /run/vault-youtube /var/lib/vault-youtube
USER 10001:10001
WORKDIR /app/frontend
EXPOSE 5000
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "5000"]
