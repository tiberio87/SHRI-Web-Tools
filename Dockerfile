FROM node:24-trixie-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends mkvtoolnix gosu tini \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY LICENSE ./
COPY app ./app
COPY assets ./assets
COPY server ./server
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh && mkdir -p /data /media

ENV NODE_ENV=production
EXPOSE 8080
VOLUME /data

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.SHRI_PORT || 8080}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

ENTRYPOINT ["tini", "--", "entrypoint.sh"]
CMD ["node", "server/index.js"]
