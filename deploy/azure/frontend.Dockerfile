FROM node:22-slim AS build
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ .
RUN npm run build

FROM nginx:alpine
RUN apk add --no-cache ca-certificates gettext openssl
COPY --from=build /ui/dist /usr/share/nginx/html
COPY deploy/azure/frontend-nginx.conf.template /etc/nginx/frontend-nginx.conf.template
COPY deploy/azure/frontend-entrypoint.sh /usr/local/bin/frontend-entrypoint
RUN chmod 755 /usr/local/bin/frontend-entrypoint
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/frontend-entrypoint"]
