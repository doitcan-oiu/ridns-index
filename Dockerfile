FROM node:24-alpine AS data-runtime
WORKDIR /opt/ridns
RUN mkdir /data && chown node:node /data && chmod 700 /data
USER node

FROM data-runtime AS sqlite-init
COPY deploy/sqlite-init.mjs ./
CMD ["node", "sqlite-init.mjs"]

FROM data-runtime AS bonus
COPY server/*.mjs ./server/
CMD ["node", "server/bonus.mjs"]

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts index.html ./
COPY deploy/portal-proxy.ts ./deploy/
COPY src/ ./src/
COPY public/ ./public/
RUN VITE_DEMO=false npm run build

FROM nginx:stable-alpine AS portal
COPY deploy/portal-api-map.inc deploy/portal-server.inc deploy/docker-config.mjs /etc/nginx/ridns/
COPY deploy/docker-nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=755 deploy/docker-init.sh /docker-entrypoint.d/40-ridns.sh
COPY --from=build /app/dist/ /srv/www/ridns/
RUN mv /srv/www/ridns/index.html /etc/nginx/ridns/index.html.template \
    && NEW_API_ORIGIN=https://api.example.org PORTAL_ORIGIN=https://example.org,https://www.example.org /docker-entrypoint.d/40-ridns.sh
EXPOSE 8080
