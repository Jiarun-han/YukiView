FROM node:24-alpine AS build
WORKDIR /work/web
RUN npm install -g pnpm@11.25.0
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY web/ ./
COPY contracts/api.d.ts /work/contracts/api.d.ts
RUN pnpm build
FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --from=build /work/web/dist /usr/share/nginx/html
COPY infra/containers/web.conf /etc/nginx/conf.d/default.conf
USER 101
