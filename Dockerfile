# Programmi pubblicati su GitHub, in una fase separata, per amd64 e arm64.
# Versioni e impronte stanno in docker/tools/.
FROM node:24-trixie-slim AS tools
COPY docker /docker
RUN set -eu; \
    node /docker/download-tool.js mkbrr /tmp/mkbrr; \
    node /docker/download-tool.js bdinfo /out/opt/bdinfo; \
    mkdir -p /out/usr/local/bin; \
    install -m 755 "$(find /tmp/mkbrr -type f -name mkbrr | head -n 1)" /out/usr/local/bin/mkbrr; \
    bin="$(find /out/opt/bdinfo -type f -name bdinfo | head -n 1)"; \
    test -n "$bin"; \
    chmod 755 "$bin"; \
    printf '#!/bin/sh\nexport DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 DOTNET_BUNDLE_EXTRACT_BASE_DIR=/tmp/.net\nexec "%s" "$@"\n' "${bin#/out}" > /out/usr/local/bin/bdinfo; \
    chmod 755 /out/usr/local/bin/bdinfo

FROM node:24-trixie-slim

# fonts-dejavu-core serve alle scritte sugli screenshot.
# mesa-vulkan-drivers serve alla conversione HDR con libplacebo, anche senza GPU.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core mesa-vulkan-drivers mkvtoolnix gosu tini \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY --from=tools /out/ /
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
