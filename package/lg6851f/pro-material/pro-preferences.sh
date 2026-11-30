#!/bin/sh
# Keep valid user settings. Archive a stale, incompatible file before using
# the matching defaults for its successor.
set -eu
umask 077
case "$(cat /tmp/sysinfo/board_name 2>/dev/null)" in
	fiberhome,lg6851f|fiberhome_lg6851f) ;;
	*) exit 0 ;;
esac

restore_default() {
	local name="$1" config="/etc/config/$1" backup replacement
	[ -f "/rom$config" ] || return 1
	[ ! -L "$config" ] || return 1
	mkdir -p /etc/lg6851f-pro-backups
	chmod 700 /etc/lg6851f-pro-backups
	if [ -f "$config" ]; then
		backup="$(mktemp "/etc/lg6851f-pro-backups/$name.XXXXXX")"
		cat "$config" > "$backup"
	fi
	replacement="$(mktemp "/etc/config/.$name.XXXXXX")"
	if ! cat "/rom$config" > "$replacement" || ! mv -f "$replacement" "$config"; then
		rm -f "$replacement"
		return 1
	fi
}

valid_fan() {
	local mode percent
	[ "$(uci -q get lg6851f_fan.main || :)" = fan ] || return 1
	mode="$(uci -q get lg6851f_fan.main.mode || :)"
	case "$mode" in auto|custom) ;; *) return 1;; esac
	percent="$(uci -q get lg6851f_fan.main.percent || :)"
	case "$percent" in ''|*[!0-9]*) return 1;; esac
	[ "$percent" -ge 0 ] && [ "$percent" -le 100 ]
}

valid_cpu() {
	local mode profile low high governor
	[ "$(uci -q get lg6851f-cpufreq.main || :)" = cpufreq ] || return 1
	mode="$(uci -q get lg6851f-cpufreq.main.mode || :)"
	case "$mode" in quiet|balanced|performance) ;; *) return 1;; esac
	for profile in quiet balanced performance; do
		[ "$(uci -q get "lg6851f-cpufreq.$profile" || :)" = profile ] || return 1
		low="$(uci -q get "lg6851f-cpufreq.$profile.min_freq" || :)"
		high="$(uci -q get "lg6851f-cpufreq.$profile.max_freq" || :)"
		case "$low:$high" in :*|*:|*[!0-9:]*) return 1;; esac
		[ "$low" -ge 100000 ] && [ "$low" -le "$high" ] && [ "$high" -le 2200000 ] || return 1
		governor="$(uci -q get "lg6851f-cpufreq.$profile.governor" || :)"
		case "$governor" in schedutil|performance|powersave|ondemand|conservative|userspace) ;; *) return 1;; esac
	done
}

valid_fan || restore_default lg6851f_fan
valid_cpu || restore_default lg6851f-cpufreq
