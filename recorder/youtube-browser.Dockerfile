FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends chromium xvfb xauth ca-certificates fonts-liberation && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir playwright==1.66.0
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /run/vault-youtube /var/lib/vault-youtube && touch /run/vault-youtube/.volume /var/lib/vault-youtube/.volume && chown -R 10001:10001 /run/vault-youtube /var/lib/vault-youtube
COPY recorder/youtube_browser.py /app/youtube_browser.py
ENV HOME=/tmp PYTHONDONTWRITEBYTECODE=1
USER 10001:10001
CMD ["xvfb-run", "-a", "-e", "/dev/stderr", "python", "/app/youtube_browser.py"]
