#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only

defaults='firewall.@defaults[0]'
[ "$(uci -q get "$defaults")" = defaults ] || exit 1

# Either option being present represents an existing choice, including software-only.
if uci -q get "$defaults.flow_offloading" >/dev/null ||
   uci -q get "$defaults.flow_offloading_hw" >/dev/null; then
	exit 0
fi

uci set "$defaults.flow_offloading=1" &&
	uci set "$defaults.flow_offloading_hw=1" &&
	uci commit firewall
