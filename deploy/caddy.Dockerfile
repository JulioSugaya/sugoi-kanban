FROM node:22-bookworm-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY shared /app/shared
COPY web ./
RUN npm run build

# The stock Caddy has no Cloudflare support.
FROM caddy:2-builder AS caddy
RUN xcaddy build --with github.com/caddy-dns/cloudflare

FROM caddy:2
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY --from=web /app/web/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
