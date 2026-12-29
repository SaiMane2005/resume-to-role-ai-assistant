# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    PORT=3000 \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates chromium chromium-sandbox dumb-init fonts-liberation \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node /app

WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
USER node
RUN --mount=type=cache,target=/home/node/.npm,uid=1000,gid=1000 npm ci --omit=dev --no-audit --no-fund
COPY --chown=node:node src ./src
COPY --chmod=755 docker/npm-start-shell.sh /usr/local/bin/npm-start-shell

EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/health', { signal: AbortSignal.timeout(3000) }).then(response => process.exit(response.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["dumb-init", "--single-child", "--"]
CMD ["env", "npm_config_script_shell=/usr/local/bin/npm-start-shell", "npm", "start"]
