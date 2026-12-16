FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl xvfb xauth xdotool imagemagick fonts-liberation && curl --fail --silent --show-error --location https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb -o /tmp/google-chrome.deb && apt-get install -y --no-install-recommends /tmp/google-chrome.deb && rm /tmp/google-chrome.deb && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /run/vault-youtube /var/lib/vault-youtube /etc/opt/chrome/policies/managed && touch /run/vault-youtube/.volume /var/lib/vault-youtube/.volume && chown -R 10001:10001 /run/vault-youtube /var/lib/vault-youtube
COPY recorder/youtube-chrome-policy.json /etc/opt/chrome/policies/managed/vault.json
COPY recorder/youtube_browser.py /app/youtube_browser.py
ENV HOME=/tmp PYTHONDONTWRITEBYTECODE=1
USER 10001:10001
CMD ["xvfb-run", "-a", "-e", "/dev/stderr", "-s", "-screen 0 960x720x24", "python", "/app/youtube_browser.py"]
