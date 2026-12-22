# Programmi scaricati da GitHub, in una fase separata, per amd64 e arm64.
# Senza mkbrr i torrent si creano con Node; senza BDInfo l'interfaccia lo segnala.
FROM node:24-trixie-slim AS tools
RUN set -eu; \
    case "$(dpkg --print-architecture)" in \
        amd64) mkbrr_arch=x86_64; bdinfo_arch=x64 ;; \
        arm64) mkbrr_arch=arm64; bdinfo_arch=arm64 ;; \
        *) echo "Architettura non supportata"; exit 1 ;; \
    esac; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl; \
    mkdir -p /out/opt/bdinfo /out/usr/local/bin /tmp/mkbrr; \
    tag="$(basename "$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/autobrr/mkbrr/releases/latest)")"; \
    curl -fsSL --retry 3 -o /tmp/mkbrr.tar.gz "https://github.com/autobrr/mkbrr/releases/download/$tag/mkbrr_${tag#v}_linux_$mkbrr_arch.tar.gz"; \
    tar -xzf /tmp/mkbrr.tar.gz -C /tmp/mkbrr; \
    install -m 755 "$(find /tmp/mkbrr -type f -name mkbrr | head -n 1)" /out/usr/local/bin/mkbrr; \
    curl -fsSL --retry 3 -o /tmp/bdinfo.tar.gz "https://github.com/Audionut/BDInfoCLI-ng/releases/latest/download/bdinfo-linux-$bdinfo_arch.tar.gz"; \
    tar -xzf /tmp/bdinfo.tar.gz -C /out/opt/bdinfo; \
    bin="$(find /out/opt/bdinfo -type f -name bdinfo | head -n 1)"; \
    test -n "$bin"; \
    chmod 755 "$bin"; \
    printf '#!/bin/sh\nexport DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 DOTNET_BUNDLE_EXTRACT_BASE_DIR=/tmp/.net\nexec "%s" "$@"\n' "${bin#/out}" > /out/usr/local/bin/bdinfo; \
    chmod 755 /out/usr/local/bin/bdinfo

FROM node:24-trixie-slim

# mesa-vulkan-drivers serve alla conversione HDR con libplacebo, anche senza GPU.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg mesa-vulkan-drivers mkvtoolnix gosu tini \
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
