#!/bin/sh
# The Pro scan worker consumes the standard iwinfo scan JSON response.
set -eu
[ "$#" = 1 ] || exit 2
case "$1" in ''|*[!A-Za-z0-9_.-]*) exit 2;; esac
[ "${#1}" -le 15 ] || exit 2
exec /bin/ubus -S call iwinfo scan "$(printf '{"device":"%s"}' "$1")"
