# The full image has the compiler that better-sqlite3 needs; the final one below stays slim.
FROM node:22-bookworm AS build
WORKDIR /app
COPY api/package.json api/package-lock.json ./
RUN npm ci
COPY api/tsconfig.json ./
COPY api/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production DATABASE_PATH=/data/sugoi.db
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
# 401 is the healthy answer here: the server is up and asks for a login.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/auth/me').then((r) => process.exit(r.status === 401 ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/server.js"]
