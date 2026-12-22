# BDInfo si scarica in una fase separata. Esiste solo per amd64: altrove manca e
# l'interfaccia lo segnala.
FROM node:24-trixie-slim AS bdinfo
ARG BDINFO_URL=https://github.com/Audionut/BDInfoCLI-ng/releases/latest/download/bdinfo-linux-x64.tar.gz
RUN set -eu; \
    mkdir -p /out/opt/bdinfo /out/usr/local/bin; \
    if [ "$(dpkg --print-architecture)" = amd64 ]; then \
        apt-get update; \
        apt-get install -y --no-install-recommends ca-certificates curl; \
        curl -fsSL --retry 3 "$BDINFO_URL" | tar -xz -C /out/opt/bdinfo; \
        bin="$(find /out/opt/bdinfo -type f -name bdinfo | head -n 1)"; \
        test -n "$bin"; \
        chmod 755 "$bin"; \
        printf '#!/bin/sh\nexport DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 DOTNET_BUNDLE_EXTRACT_BASE_DIR=/tmp/.net\nexec "%s" "$@"\n' "${bin#/out}" > /out/usr/local/bin/bdinfo; \
        chmod 755 /out/usr/local/bin/bdinfo; \
    fi

FROM node:24-trixie-slim

# mesa-vulkan-drivers serve alla conversione HDR con libplacebo, anche senza GPU.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg mesa-vulkan-drivers mkvtoolnix gosu tini \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY --from=bdinfo /out/ /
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
