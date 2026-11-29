#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
set -eu

fail() {
	logger -t lg6851f-vendor618 "$1"
	exit 1
}

# This netifd backend assigns its 2 GHz and 5 GHz interfaces to these names.
[ "$(uci -q get wireless.radio0.band)" = 2g ] &&
	[ "$(uci -q get wireless.radio1.band)" = 5g ] || fail '无线配置与厂商双频映射不符，保留原配置'

type0=$(uci -q get wireless.radio0.type)
type1=$(uci -q get wireless.radio1.type)
case "$type0:$type1" in
	vendor618:vendor618|mac80211:mac80211) ;;
	*) fail '无法识别原有无线驱动类型，保留原配置' ;;
esac

if uci -q show wireless | grep -Eq '(LG6851F-PUBLIC-|PUBLIC-FIRSTBOOT-REPLACES-THIS)'; then
	fail '公开版随机密码尚未初始化'
fi

if [ "$type0" = mac80211 ]; then
	uci set wireless.radio0.type=vendor618
	uci set wireless.radio1.type=vendor618
fi

# Rename only the unmodified, open LAN APs left by generic OpenWrt defaults.
for radio in radio0 radio1; do
	section="wireless.default_$radio"
	[ "$(uci -q get "$section" || :)" = wifi-iface ] &&
		[ "$(uci -q get "$section.device" || :)" = "$radio" ] &&
		[ "$(uci -q get "$section.mode" || :)" = ap ] &&
		[ "$(uci -q get "$section.network" || :)" = lan ] &&
		[ "$(uci -q get "$section.ssid" || :)" = OpenWrt ] &&
		[ "$(uci -q get "$section.encryption" || :)" = none ] &&
		[ -z "$(uci -q get "$section.key" || :)" ] || continue
	case "$radio" in radio0) band=2G;; radio1) band=5G;; esac
	uci set "$section.ssid=LG6851F-Pro-$band"
done
[ -z "$(uci -q changes wireless)" ] || uci commit wireless
