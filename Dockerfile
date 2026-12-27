# One container: the API, the staff website at / and the patient app at /app.
FROM node:24-alpine AS web
WORKDIR /web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
COPY mobile/src/lib/language.ts mobile/src/lib/words.ts /mobile/src/lib/
RUN npm run build

FROM node:24-alpine AS app
WORKDIR /mobile
ENV CI=1 EXPO_NO_TELEMETRY=1 WEB_BASE_URL=/app
COPY mobile/package*.json ./
RUN npm ci
COPY mobile/ ./
RUN npm run build:web

FROM node:24-alpine
WORKDIR /server
ENV NODE_ENV=production PORT=4000
COPY server/package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server/migrations ./migrations
COPY server/models ./models
COPY server/samples ./samples
COPY server/src ./src
COPY --from=web /web/dist ./public/web
COPY --from=app /mobile/dist ./public/app
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s CMD wget -qO- http://127.0.0.1:$PORT/api/health || exit 1
CMD ["node", "src/index.ts"]
