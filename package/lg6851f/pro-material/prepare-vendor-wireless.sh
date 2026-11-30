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

# Migrate the pair of previous, open LAN defaults together. Saved names,
# encryption and passwords belong to the user and must survive upgrades.
old_default_ssid() {
	local radio="$1" previous="$2" section ssid
	section="wireless.default_$radio"
	[ "$(uci -q get "$section" || :)" = wifi-iface ] &&
		[ "$(uci -q get "$section.device" || :)" = "$radio" ] &&
		[ "$(uci -q get "$section.mode" || :)" = ap ] &&
		[ "$(uci -q get "$section.network" || :)" = lan ] &&
		[ "$(uci -q get "$section.encryption" || :)" = none ] &&
		[ -z "$(uci -q get "$section.key" || :)" ] || return 1
	ssid="$(uci -q get "$section.ssid" || :)"
	case "$ssid" in OpenWrt|"$previous") printf '%s\n' "$ssid";; *) return 1;; esac
}

if ssid0="$(old_default_ssid radio0 LG6851F-Pro-2G)" &&
	ssid1="$(old_default_ssid radio1 LG6851F-Pro-5G)"; then
	if [ "$ssid0:$ssid1" = LG6851F-Pro-2G:LG6851F-Pro-5G ] &&
		[ "$(uci -q get wireless.radio1.channel || :)" = 44 ] &&
		[ "$(uci -q get wireless.radio1.htmode || :)" = EHT160 ]; then
		uci set wireless.radio1.htmode=EHT80
	fi
	uci set wireless.default_radio0.ssid=LG6851F-Pro
	uci set wireless.default_radio1.ssid=LG6851F-Pro
fi

# Older images ran generic detection when the vendor wiphy appeared.
for radio in radio2 radio3; do
	device="wireless.$radio"
	section="wireless.default_$radio"
	uci -q get "$device.path" | grep -Eq '(^|/)000[01]:01:00\.0(\+[0-9]+)?$' || continue
	case "$(uci -q get "$device.country" || :)" in
		''|00) ;;
		*) continue ;;
	esac
	[ "$(uci -q get "$device.type" || :)" = mac80211 ] &&
		[ "$(uci -q get "$device.band" || :)" = 6g ] &&
		[ "$(uci -q get "$device.channel" || :)" = auto ] &&
		[ "$(uci -q get "$device.htmode" || :)" = EHT80 ] &&
		[ -z "$(uci -q get "$device.num_global_macaddr" || :)" ] &&
		[ "$(uci -q get "$section" || :)" = wifi-iface ] &&
		[ "$(uci -q get "$section.device" || :)" = "$radio" ] &&
		[ "$(uci -q get "$section.mode" || :)" = ap ] &&
		[ "$(uci -q get "$section.network" || :)" = lan ] &&
		[ "$(uci -q get "$section.ssid" || :)" = OpenWrt ] &&
		[ "$(uci -q get "$section.encryption" || :)" = owe ] &&
		[ "$(uci -q get "$section.disabled" || :)" = 1 ] &&
		[ -z "$(uci -q get "$section.key" || :)" ] || continue

	# Retain any radio with additional clients or manually set options.
	if uci -q show wireless | grep -F ".device='$radio'" | grep -Fvxq "$section.device='$radio'"; then
		continue
	fi
	if uci -q show "$device" | cut -d= -f1 | grep -Evq "^wireless\.$radio(\.(type|path|radio|band|channel|htmode|country|num_global_macaddr))?$" ||
		uci -q show "$section" | cut -d= -f1 | grep -Evq "^wireless\.default_$radio(\.(device|network|mode|ssid|encryption|key|disabled))?$"; then
		continue
	fi
	uci delete "$section"
	uci delete "$device"
done
[ -z "$(uci -q changes wireless)" ] || uci commit wireless
