FROM node:22-alpine AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web ./
RUN mkdir -p ../server/public && npm run build

FROM node:22-alpine AS server
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json ./
COPY server/src src
COPY server/test test
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
COPY --from=server /app/package.json ./
COPY --from=server /app/node_modules node_modules
COPY --from=server /app/dist/src dist/src
COPY server/migrations migrations
COPY server/public public
COPY --from=web /src/server/public ./public
USER node
EXPOSE 3000
CMD ["sh", "-c", "node dist/src/cli/migrate.js && exec node dist/src/main.js"]
