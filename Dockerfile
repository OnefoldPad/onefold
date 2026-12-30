# The website and the engine in one small server. Its data (one SQLite file) lives in /data.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# the address people see, for the footer and link pictures
ARG SITE_URL
RUN node scripts/build-web.ts && MODELS_DIR=/models node scripts/fetch-models.ts && npm prune --omit=dev --no-audit --no-fund

FROM node:24-slim
ENV NODE_ENV=production DATA_DIR=/data MODELS_DIR=/models PORT=3700
WORKDIR /app
COPY --from=build --chown=node:node /models /models
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/config ./config
COPY --from=build --chown=node:node /app/lib ./lib
COPY --from=build --chown=node:node /app/engine ./engine
COPY --from=build --chown=node:node /app/keeper ./keeper
COPY --from=build --chown=node:node /app/web/dist ./web/dist
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3700
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "engine/main.ts"]
