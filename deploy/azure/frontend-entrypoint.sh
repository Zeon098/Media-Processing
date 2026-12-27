#!/bin/sh
set -eu

: "${APP_PASSWORD:?APP_PASSWORD is required}"
: "${API_HOST:?API_HOST is required}"

printf 'admin:%s\n' "$(openssl passwd -apr1 "$APP_PASSWORD")" > /etc/nginx/.htpasswd
chown root:nginx /etc/nginx/.htpasswd
chmod 640 /etc/nginx/.htpasswd
envsubst '${API_HOST}' < /etc/nginx/frontend-nginx.conf.template > /etc/nginx/conf.d/default.conf

exec nginx -g 'daemon off;'
