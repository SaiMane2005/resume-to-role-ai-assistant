# syntax=docker/dockerfile:1
FROM node:24-trixie-slim AS dependencies

ENV PUPPETEER_SKIP_DOWNLOAD=true

WORKDIR /home/node/app
RUN chown node:node .
COPY --chown=node:node package.json package-lock.json ./
USER node
RUN --mount=type=cache,target=/home/node/.npm,uid=1000,gid=1000 npm ci --omit=dev --no-audit --no-fund

FROM debian:trixie-slim AS runtime

ENV NODE_ENV=production \
    PORT=3000 \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-headless-shell

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates chromium-headless-shell dumb-init fonts-liberation \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 node \
    && useradd --uid 1000 --gid node --create-home --no-log-init node \
    && install -d -o node -g node /app \
    && install -d -m 0700 -o node -g node /app/renderer-ipc \
    && touch /app/renderer-ipc/.volume-init

WORKDIR /app
COPY --from=dependencies /usr/local/bin/node /usr/local/bin/node
COPY --from=dependencies --chown=node:node /home/node/app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
USER node

EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/health', { signal: AbortSignal.timeout(3000) }).then(response => process.exit(response.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["dumb-init", "--single-child", "--"]
CMD ["node", "src/server.js"]
