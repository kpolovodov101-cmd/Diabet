FROM caddy:2-alpine AS proxy
COPY --chmod=0644 Caddyfile /etc/caddy/Caddyfile

FROM python:3.13-slim AS app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 LEVEL_DATA_DIR=/srv/level/data
WORKDIR /srv/level
COPY requirements.txt ./
COPY vendor/ /tmp/wheels/
RUN pip install --no-cache-dir --no-index --find-links=/tmp/wheels --require-hashes -r requirements.txt \
    && mkdir -p data && chown 10001:10001 data && chmod 700 data
COPY --chown=10001:10001 . ./
USER 10001:10001
HEALTHCHECK --interval=20s --timeout=5s --start-period=8s --retries=3 \
    CMD python -c "import os, urllib.request as u; r = u.Request('http://127.0.0.1:8000/healthz', headers={'Host':os.environ['LEVEL_DOMAIN']}); u.urlopen(r,timeout=3).close()"
CMD ["python", "production.py"]
