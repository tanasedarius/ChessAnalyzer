# Frontend image: build the SPA, then serve it with nginx.
#
# A production build behind nginx rather than the Vite dev server: it is the
# robust option for someone who just wants to run the app (no HMR websocket to
# get wrong, one port, and nginx proxies /api to the backend so the browser
# talks to a single origin).

# ---- build stage ----
FROM node:22-slim AS build

WORKDIR /app

# Copy manifests first so dependency install is cached independently of source.
# `npm ci` installs exactly what package-lock.json pins, which is what makes the
# build reproducible.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# ---- serve stage ----
FROM nginx:1.27-alpine

COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=5 \
    CMD wget -qO- http://127.0.0.1/ >/dev/null 2>&1 || exit 1
