#!/usr/bin/env python3
"""Build the pinned LG6851F-Pro wireless stack against this target's kernel."""

import argparse
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tarfile


PRO_REVISION = "0e1518ed632388e814032e0831560d22d9488981"
PRO_BUILD_REVISION = "b942f071af127ece3d40321aca41f4f96f2ab800"
REPAIR_SOURCE = "development-history/systemfix-source/systemfix-20261021-30/driver-build/repair-source"
RX_REPAIR = "development-history/V2.10/wifi-rebuild/patch-source.py"
INTRABSS_SOURCE = "development-history/systemfix-source/systemfix-20261027-82-nullframe/ap_data.c"
HOSTAPD_SOURCE = "development-history/V2.10/hostapd-native"
NETWORK_RESOURCES = (
    "network.js", "network_systemfix_v20261019_2.js", "firewall.js", "uqr.js",
    "lg6851f/wireless_v20261019_2.js", "lg6851f/wireless_v20261023_53.js",
    "tools/network.js", "tools/bridgevlan.js", "tools/dnsrecordhandlers.js",
    "tools/firewall.js", "tools/widgets.js",
    "view/network/interfaces_mbss_v20261027_81.js", "view/network/wireless_mbss_v20261027_86b.js",
    "view/network/switch.js", "view/network/switch-vlan.js", "view/network/switch-vlan.css",
    "view/network/routes.js", "view/network/dhcp.js", "view/network/dns.js",
    "view/network/diagnostics.js", "view/network/turboacc-lg6851f.js",
    "view/firewall/zones.js", "view/firewall/forwards.js", "view/firewall/rules.js",
    "view/firewall/snats.js", "view/firewall/ipsets.js", "view/firewall/custom.js",
)
NETWORK_RUNTIME = (
    "etc/config/turboacc", "etc/init.d/turboacc",
    "etc/init.d/lg6851f-qdisc", "etc/hotplug.d/net/99-lg6851f-qdisc",
    "usr/sbin/lg6851f-qdisc", "usr/sbin/lg6851f-qdisc-retry",
    "etc/init.d/lg6851f-wifi-steering", "etc/hotplug.d/net/99-lg6851f-wifi-steering",
    "usr/sbin/lg6851f-wifi-steering",
    "usr/libexec/lg6851f-nat-mode", "usr/libexec/lg6851f-turboacc",
    "usr/share/luci/menu.d/luci-mod-network.json", "usr/share/luci/menu.d/luci-app-firewall.json",
    "usr/share/luci/menu.d/luci-app-turboacc.json",
    "usr/share/rpcd/acl.d/luci-mod-network.json", "usr/share/rpcd/acl.d/luci-app-firewall.json",
    "usr/share/rpcd/acl.d/luci-app-turboacc.json", "usr/share/rpcd/acl.d/luci-lg6851f-wifi-power.json",
    "usr/share/rpcd/ucode/luci", "usr/share/rpcd/ucode/luci.turboacc",
    "usr/share/rpcd/ucode/lg6851f.wifi_power", "usr/share/ucode/fw4.uc",
) + tuple(f"www/luci-static/resources/{path}" for path in NETWORK_RESOURCES)
RETIRED_NETWORK_VIEWS = tuple(
    f"www/luci-static/resources/view/network/{name}.js" for name in ("interfaces", "wireless")
)
BASE_MENU = "usr/share/luci/menu.d/luci-base.json"
NETWORK_MENU = "usr/share/luci/menu.d/zz-lg6851f-pro-network.json"
PRO_CONTROL_RUNTIME = (
    "etc/config/lg6851f-cpufreq", "etc/init.d/lg6851f-cpufreq",
    "usr/sbin/lg6851f-cpu-profile", "usr/libexec/rpcd/lg6851f.cpufreq",
    "usr/share/luci/menu.d/luci-app-lg6851f-cpufreq.json",
    "usr/share/rpcd/acl.d/luci-app-lg6851f-cpufreq.json",
    "www/luci-static/resources/view/system/lg6851f-cpufreq-cards_v20261015_1.js",
    "usr/share/rpcd/ucode/lg6851f.scan", "usr/sbin/lg6851f-channel-scan",
    "www/luci-static/resources/view/status/channel_analysis_v20261021_27.js",
    "etc/init.d/lg6851f-sta-uplink", "etc/hotplug.d/iface/99-lg6851f-sta-connected-route",
    "etc/init.d/lg6851f_vendor_mlo_migrate", "usr/share/ucode/lg6851f/migrate-vendor-mlo.uc",
    "etc/init.d/lg6851f_power_tiers", "usr/share/ucode/lg6851f/migrate-power-tiers.uc",
    "etc/uci-defaults/zzz-lg6851f-power-tiers-20261020", "etc/init.d/lg6851f-wireless-warm",
    "etc/init.d/lg6851f-power", "usr/sbin/lg6851f-miio-power",
    "usr/sbin/lg6851f-memory-report", "usr/sbin/lg6851f-lan-accel",
)
PRO_CONTROL_SERVICES = (
    ("S18", "lg6851f_vendor_mlo_migrate"), ("S18", "lg6851f_power_tiers"),
    ("S19", "lg6851f-sta-uplink"), ("S20", "lg6851f-cpufreq"), ("K10", "lg6851f-cpufreq"),
    ("S96", "lg6851f-power"), ("K10", "lg6851f-power"), ("S99", "lg6851f-wireless-warm"),
)
CLOUD_UI_RUNTIME = (
    "etc/init.d/lg6851f-cellular-traffic", "etc/rc.d/K08lg6851f-cellular-traffic",
    "etc/rc.d/S99lg6851f-cellular-traffic", "etc/init.d/lg6851f-traffic", "etc/rc.d/S96lg6851f-traffic",
    "etc/rc.d/K01lg6851f-traffic", "etc/init.d/lg6851f-sms-forward", "etc/rc.d/S98lg6851f-sms-forward",
    "etc/rc.d/K10lg6851f-sms-forward", "etc/init.d/lg6851f-sms-inbox", "etc/init.d/lg6851f-sms-pool",
    "etc/rc.d/S99lg6851f-sms-pool", "etc/rc.d/K10lg6851f-sms-pool", "etc/uci-defaults/99-lg6851f-sms-pool",
    "etc/rc.d/S97lg6851f-sms-inbox", "etc/rc.d/K10lg6851f-sms-inbox", "etc/init.d/lg6851f-fan-control",
    "etc/rc.d/S96lg6851f-fan-control", "etc/rc.d/K10lg6851f-fan-control", "usr/sbin/lg6851f-fan-control",
    "usr/share/rpcd/ucode/luci.pwmfan", "usr/share/rpcd/acl.d/luci-app-pwmfan.json",
    "usr/share/luci/menu.d/luci-app-pwmfan.json", "usr/share/rpcd/ucode/luci.modem5g",
    "usr/share/rpcd/acl.d/luci-app-5gmodem.json", "usr/share/luci/menu.d/luci-app-fiberhome.json",
    "usr/share/rpcd/ucode/luci.lg6851fcell", "usr/share/rpcd/acl.d/luci-app-lg6851f-cellular.json",
    "usr/share/luci/menu.d/luci-app-5gmodem.json", "usr/libexec/lg6851f-traffic.uc",
    "usr/libexec/lg6851f-cellular", "usr/libexec/lg6851f-sms-pool.uc", "etc/uci-defaults/97-lg6851f-remove-legacy-fan",
    "usr/libexec/lg6851f-sms-forward.uc", "usr/libexec/lg6851f-dashboard-collect.uc",
    "usr/libexec/lg6851f-radio-collect.uc", "usr/bin/lg6851f-dashboard-collect",
    "usr/bin/lg6851f-radio-collect", "usr/bin/lg6851f-sms-list", "usr/bin/modem5g-sms-send",
    "usr/bin/lg6851f-modem-restart", "usr/bin/lg6851f-modem-details", "lib/functions/lg6851f-radio.sh",
) + tuple(f"usr/share/ucode/lg6851f/{name}.uc" for name in (
    "dashboard", "dashboard-collect", "forward", "radio", "sms", "sms-store", "traffic-core", "net-counters", "cellular-engine", "cellular-core",
)) + tuple(f"www/luci-static/resources/{path}.js" for path in (
    "modem5g/cellular_v3", "modem5g/cpe_v3", "modem5g/mu_v1", "modem5g/sms_mu_v1",
    "view/modem5g/dashboard_v5", "view/modem5g/traffic_v2", "view/modem5g/forward_v2", "view/modem5g/sms_v20261015_3", "view/modem5g/sms_v3",
    "pwmfan/visual_v1", "view/pwmfan/panel_v8", "view/pwmfan/control_v6",
    "view/pwmfan/control_ui_v20261026_71",
    "view/pwmfan/control", "view/pwmfan/control_v4", "view/pwmfan/panel_v2",
    "view/pwmfan/panel_v3", "view/pwmfan/panel_v5", "view/pwmfan/panel_v6",
    "view/modem5g/traffic_v20261015_1", "view/modem5g/traffic_v20261016_1", "fiberhome/common",
)) + tuple(f"www/luci-static/resources/view/fiberhome/{name}.js" for name in (
    "home", "home_ca_v20261017_1",
    "home_ca_v20261017_2", "home_ca_v20261017_5",
    "home_cached_v20261022_42", "home_cached_v20261022_44",
    "home_initial_v20261020_12", "home_initial_v20261020_19",
    "home_initial_v20261020_24", "home_initial_v20261020_8",
    "home_initial_v20261021_27", "home_power_v20261018_1",
    "home_power_v20261018_2", "home_power_v20261018_3",
    "home_stable_v20261026_71", "home_systemfix_v20261019_1",
    "home_systemfix_v20261019_2", "home_v20261014",
    "home_v20261014_2", "home_v20261014_3",
    "home_v20261014_4", "home_v20261014_5",
    "home_v20261015_1", "home_v20261015_2",
    "home_v20261015_3", "home_v20261016_1",
    "home_v20261016_2", "home_v20261016_3",
    "home_v20261016_4", "home_v20261016_5",
    "home_wireless_v20261019_1",
))
STATUS_MENU = "usr/share/luci/menu.d/luci-mod-status.json"
STATUS_ACL = "usr/share/rpcd/acl.d/luci-mod-status.json"
SCAN_RESULTS = "usr/bin/lg6851f-scan-results"
UPGRADE_EXCLUDES = "usr/share/lg6851f/upgrade-runtime.exclude"
IMAGE_RUNTIME = (
    "etc/config/lg6851f_fair_qos", "etc/init.d/lg6851f_fair_qos", "usr/sbin/lg6851f-fair-qos",
    "etc/hotplug.d/ieee80211/10-wifi-detect",
    "etc/config/wireless", "etc/init.d/lg6851f-vendor618", "etc/init.d/lg6851f_hostapd",
    "etc/init.d/wpad",
    "etc/lg6851f-vendor618/firmware", "etc/lg6851f-vendor618/wireless",
    "lib/netifd/hostapd.sh", "lib/netifd/netifd-wireless.sh", "lib/netifd/vendor618-client64.sh",
    "lib/netifd/wireless-device.uc", "lib/netifd/wireless.uc", "lib/netifd/wireless/vendor618.sh",
    "usr/libexec/lg6851f-detach", "usr/sbin/lg6851f-auth-recover", "usr/sbin/lg6851f-hostapd-ctl",
    "usr/sbin/lg6851f-hostapd-run", "usr/sbin/lg6851f-mwctl", "usr/sbin/lg6851f-public-calibration",
    "usr/sbin/lg6851f-vendor618-start", "usr/sbin/lg6851f-wifi-power",
    "usr/share/rpcd/acl.d/luci-vendor618-wireless.json",
    "usr/share/ucode/lg6851f/auth-plan.uc", "usr/share/ucode/lg6851f/bss-fingerprint.uc",
    "usr/share/ucode/lg6851f/bss-prepare.uc", "usr/share/ucode/lg6851f/client64-plan.uc",
    "usr/share/ucode/lg6851f/mlo-policy.uc", "usr/share/ucode/lg6851f/prepare-wireless-profile.uc",
    "usr/share/ucode/lg6851f/wifi-power-cli.uc", "usr/share/ucode/lg6851f/wifi-power-engine.uc",
    "usr/share/ucode/lg6851f/wifi-power-model.uc", "usr/share/ucode/wifi/hostapd.uc",
) + NETWORK_RUNTIME
PARTS = {
    "coex": ("wifi_md_coex", ("wifi_md_coex",)),
    "cmn": ("mt_wifi_cmn", ("mt_wifi_cmn",)),
    "warp": ("wifi/warp_driver/warp", ("mtk_warp",)),
    "wifi": ("wifi/mt_wifi_ap", ("mt_wifi",)),
    "hwifi": ("wifi/wlan_hwifi", ("mtk_hwifi", "connac_if", "mtk_pci", "mtk_wed", "mt7990", "mt7991")),
}
BACKPORT_HEADERS = (
    "mac80211-backport", "mac80211-backport/uapi", "mac80211", "mac80211/uapi",
)
ROOT = Path(__file__).resolve().parents[1]
DTS = ROOT / "target/linux/mediatek/dts/mt6990-fiberhome-lg6851f-pro-warp.dts"


def require_file(path):
    if not path.is_file() or not path.stat().st_size:
        raise ValueError(f"缺少有效构建输入 {path}")


def extract_source(repository, work, revision, paths):
    with subprocess.Popen(
        ["git", "-C", str(repository), "archive", revision, *paths],
        stdout=subprocess.PIPE,
    ) as archive:
        with tarfile.open(fileobj=archive.stdout, mode="r|") as source:
            source.extractall(work, filter="data")
        if archive.wait():
            raise ValueError(f"无法导出 Pro 源提交 {revision}")


def prepare_wifi_source(work):
    path = work / "vendor-source/wifi/mt_wifi/hw_ctrl/hwifi_main.c"
    source = path.read_bytes()
    before = b'#include "debug.h"\n#include "rt_config.h"'
    after = b'#include "rt_config.h"\n#include "debug.h"'
    if source.count(before) != 1:
        raise ValueError(f"厂商 Wi-Fi 头文件顺序与固定源码不符 {path}")
    # debug.h uses vendor typedefs declared through rt_config.h.
    path.write_bytes(source.replace(before, after))


def restore_intrabss_bridge(path, reference):
    source, donor = path.read_text(), reference.read_text()
    include = '#include "rt_config.h"\n'
    header_start = donor.index(include)
    header_end = donor.index('#ifdef TXRX_STAT_SUPPORT', header_start)
    branch_start = '\t\t\t\tto_air = TRUE;\n\t\t\t\tto_os = FALSE;\n'
    donor_start = '\t\t\t\t/* Keep standalone AP behavior; a bridge port uses its hairpin path. */\n'
    branch_end = '\t\t\t} else {\n'
    start = source.index(branch_start, source.index('if (wdev == dst_wdev) {'))
    end = source.index(branch_end, start)
    donor_start = donor.index(donor_start)
    donor_end = donor.index(branch_end, donor_start)
    if source.count(include) != 1 or 'intrabss_bridge' in source:
        raise ValueError('固定厂商 Wi-Fi 源码与同 BSSID 转发补丁不符')
    if 'pMbss->IsolateInterStaTraffic == 1' not in source[start:end]:
        raise ValueError('同 BSSID 转发补丁找不到客户端隔离判断')
    source = source[:start] + donor[donor_start:donor_end] + source[end:]
    path.write_text(source.replace(include, donor[header_start:header_end], 1))


def prepare_repairs(args):
    work = args.work_dir
    extract_source(args.vendor_repo, work, PRO_REVISION, [INTRABSS_SOURCE])
    extract_source(args.vendor_repo, work, PRO_BUILD_REVISION,
                   [REPAIR_SOURCE, RX_REPAIR, "scripts/cloud/vendor_repair.py", "scripts/cloud/elf64.py"])
    wifi = work / "vendor-source/wifi/mt_wifi_ap"
    shutil.copytree(work / REPAIR_SOURCE, wifi / "cloud-repairs")
    with (wifi / "Makefile").open("a", encoding="utf-8") as makefile:
        makefile.write("\n$(MOD_NAME)-objs += cloud-repairs/parser-repair.o cloud-repairs/action-repair.o "
                       "cloud-repairs/pmksa-repair.o\n")
    receive = work / "vendor-source/wifi/mt_wifi/ap/ap_data.c"
    if b"An authenticated STA may send a complete" not in receive.read_bytes():
        subprocess.run([sys.executable, work / RX_REPAIR, receive], check=True)
    restore_intrabss_bridge(receive, work / INTRABSS_SOURCE)
    cfg = work / "vendor-source/wifi/mt_wifi/os/linux/cfg80211/cfg80211.c"
    source = cfg.read_bytes()
    old = b"(sizeof(u32)+sizeof(u32))*6, vendor_event, GFP_KERNEL)"
    new = b"(sizeof(u32)+sizeof(u32))*6, vendor_event - 1, GFP_KERNEL)"
    if source.count(old) != 1:
        raise ValueError("厂商雷达事件源码与固定版本不符")
    cfg.write_bytes(source.replace(old, new))


def build_dtb(args, environment):
    preprocessed = args.work_dir / "pro-warp.pp.dts"
    dtb = args.work_dir / "pro-warp.dtb"
    log_path = args.work_dir / "dtb.log"
    with log_path.open("w", encoding="utf-8") as log:
        subprocess.run(
            [args.cross_compile + "gcc", "-E", "-nostdinc", "-undef", "-D__DTS__",
             "-x", "assembler-with-cpp", "-I", args.kernel / "include", DTS, "-o", preprocessed],
            env=environment, stderr=log, check=True,
        )
        subprocess.run(
            [args.kernel / "scripts/dtc/dtc", "-q", "-I", "dts", "-O", "dtb", "-o", dtb, preprocessed],
            env=environment, stderr=log, check=True,
        )
    require_file(dtb)
    print(dtb, flush=True)


def build_part(args, part, sources, includes, config, environment):
    path = sources[part]
    names = PARTS[part][1]
    flags = [f"-I{args.staging / 'usr/include' / header}" for header in BACKPORT_HEADERS]
    flags += ["-DBACKPORT_NOSTDINC", "-include", "backport/backport.h"]
    settings = {}
    symvers = args.kernel.parent / "symvers"
    symbols = [symvers / "mac80211.symvers"]

    if part == "coex":
        flags = [f"-I{args.kernel / 'drivers/misc/mediatek/include'}",
                 "-DCOEX_DIRECT_PATH", "-DCONFIG_WIFI_MD_COEX_SUPPORT=1"]
        symbols = []
        settings = {"CONFIG_SUPPORT_OPENWRT": "y", "CONFIG_COEXISTENCE_SUPPORT": "m"}
    elif part == "cmn":
        flags += ["-DMT_WIFI_COMMON_SUPPORT", "-DRT_CFG80211_SUPPORT", f"-I{path}"]
    elif part == "warp":
        flags = []
        symbols = []
        settings = {
            "CONFIG_WARP_VERSION": "2", "CONFIG_WARP_CHIPSET": "mt6990",
            "CONFIG_WARP_WO_EMBEDDED_LOAD": "y", "CONFIG_WED_HW_RRO_SUPPORT": "y",
            "CONFIG_WARP_DBG_SUPPORT": "y", "CONFIG_ARCH_MEDIATEK": "y",
            "PKG_BUILD_DIR": f"{path}/",
        }
    elif part == "wifi":
        flags += ["-DMT_WIFI_COMMON_SUPPORT", f"-I{path.parent}", f"-I{path.parent / 'include'}",
                  f"-I{includes / 'mtk_nl80211_inc'}", "-include", str(includes / "vendor618_wext.h")]
        settings = {f"CONFIG_{key}": value for key, value in config.items()}
        settings.update(CFG_CFG80211_VERSION="6.18.0", LINUX_DIR=str(args.kernel.parent))
        symbols += [sources[name] / "Module.symvers" for name in ("cmn", "coex")]
        symbols.append(symvers / "mt6990-hwnat.symvers")
    else:  # hwifi
        flags.append("-DMT_WIFI_COMMON_SUPPORT")
        settings = {
            "CONFIG_SUPPORT_OPENWRT": "y", "CONFIG_HWIFI_HIF_WED": "m",
            "CONFIG_HWIFI_HIF_NPU": "n", "CONFIG_HWIFI_MD_COEX_SUPPORT": "y",
        }
        for chip in ("MT7915", "MT7916", "BELLWETHER", "MT7992", "MT799A", "MT7993", "MT799B"):
            settings[f"CONFIG_HWIFI_CHIP_{chip}"] = "n"
            settings[f"CONFIG_HWIFI_CHIP_{chip}_DBG"] = "n"
        symbols += [sources[name] / "Module.symvers" for name in ("cmn", "wifi", "warp", "coex")]

    if not args.objects:
        for table in symbols:
            require_file(table)
    command = ["make", "-C", str(args.kernel), f"-j{args.jobs}", "ARCH=arm64",
               f"CROSS_COMPILE={args.cross_compile}", f"M={path}", "CONFIG_WERROR=n"]
    if args.ccache:
        command.append(f"CC={args.cc}")
    command += [f"{key}={value}" for key, value in settings.items()]
    command += [f"KCFLAGS=-Wno-error -include {includes / 'vendor618_compat.h'}",
                "NOSTDINC_FLAGS=" + " ".join(flags)]
    if args.objects:
        command += [f"{module}.o" for module in names]
    else:
        command += ["KBUILD_EXTRA_SYMBOLS=" + " ".join(map(str, symbols)),
                    "KBUILD_MODPOST_WARN=", "KBUILD_MODPOST_NOFINAL=", "modules"]

    log_path = args.work_dir / f"{part}.log"
    print(f"{part} → {log_path}", flush=True)
    with log_path.open("w", encoding="utf-8") as log:
        log.write(json.dumps(command, ensure_ascii=False) + "\n")
        log.flush()
        result = subprocess.run(command, env=environment, stdout=log, stderr=subprocess.STDOUT)
    if result.returncode:
        raise ValueError(f"{part} 构建失败，退出码 {result.returncode}，日志 {log_path}")
    suffix = "o" if args.objects else "ko"
    if part == "wifi" and not args.objects:
        subprocess.run([sys.executable, args.work_dir / "scripts/cloud/vendor_repair.py", path / "mt_wifi.ko",
                        args.work_dir / "driver-repair.json"], env=environment, check=True)
    for module in names:
        output = path / f"{module}.{suffix}"
        require_file(output)
        header = subprocess.check_output(["readelf", "-h", output], env=environment, text=True)
        if "AArch64" not in header:
            raise ValueError(f"产物架构不匹配 {output}")
        if not args.objects:
            metadata = subprocess.check_output(["readelf", "-p", ".modinfo", output], env=environment, text=True)
            release = (args.kernel / "include/config/kernel.release").read_text().strip()
            if f"vermagic={release} " not in metadata:
                raise ValueError(f"模块 vermagic 不匹配 {output}")
        print(output, flush=True)


def build_hostapd(args, includes, environment):
    extract_source(args.vendor_repo, args.work_dir, PRO_BUILD_REVISION, [HOSTAPD_SOURCE])
    tree = args.work_dir / HOSTAPD_SOURCE
    staging = args.staging / "usr"
    env = dict(environment, PKG_CONFIG_LIBDIR=str(staging / "lib/pkgconfig"),
               PKG_CONFIG_SYSROOT_DIR=str(args.staging),
               LDFLAGS=f"-L{staging / 'lib'} -Wl,-rpath-link,{args.staging / 'lib'} "
                       f"-Wl,-rpath-link,{staging / 'lib'}")
    command = ["make", "-C", tree / "hostapd", f"-j{args.jobs}", f"CC={args.cc}",
               "CONFIG_LIBNL32=y", "CONFIG_TLS=openssl", f"LIBNL_INC={staging / 'include/libnl3'}",
               f"EXTRA_CFLAGS=-I{staging / 'include'} -I{includes / 'mtk_nl80211_inc'} "
               f"-I{tree / 'wpa_supplicant'}", "hostapd"]
    log_path = args.work_dir / "hostapd.log"
    with log_path.open("w", encoding="utf-8") as log:
        result = subprocess.run(command, env=env, stdout=log, stderr=subprocess.STDOUT)
    if result.returncode:
        raise ValueError(f"厂商 hostapd 构建失败，日志 {log_path}")
    output = args.work_dir / "lg6851f-hostapd"
    shutil.copyfile(tree / "hostapd/hostapd", output)
    output.chmod(0o755)
    subprocess.run([args.cross_compile + "strip", "--strip-debug", output], env=env, check=True)
    header = subprocess.check_output(["readelf", "-h", output], env=env, text=True)
    libraries = subprocess.check_output(["readelf", "-d", output], env=env, text=True)
    required = ("libnl-3", "libnl-genl-3", "libssl", "libcrypto", "libubox", "libubus")
    if "AArch64" not in header or any(f"[{library}.so" not in libraries for library in required):
        raise ValueError("厂商 hostapd 的 ARM64 架构或目标动态链接库不符")
    print(output, flush=True)


def set_wireless_defaults(path):
    config = path.read_text()
    if config.count("\toption encryption 'psk2'\n") != 2:
        raise ValueError("固定 Pro 的两组 WPA2-PSK 默认配置与预期不符")
    replacements = (
        ("\toption ssid 'LG6851F-PUBLIC-Pro-2G'\n", "\toption ssid 'LG6851F-Pro'\n", 1),
        ("\toption ssid 'LG6851F-PUBLIC-Pro-5G'\n", "\toption ssid 'LG6851F-Pro'\n", 1),
        ("\toption key 'PUBLIC-FIRSTBOOT-REPLACES-THIS'\n", "\toption key '123456789000'\n", 2),
    )
    for original, replacement, count in replacements:
        if config.count(original) != count:
            raise ValueError("固定 Pro 的两组无线默认配置与预期不符")
        config = config.replace(original, replacement)
    donor_5g_width = "\toption htmode 'EHT80'\n"
    if config.count(donor_5g_width) != 1:
        raise ValueError('固定 Pro 的 5 GHz 默认带宽与预期不符')
    path.write_text(config.replace(donor_5g_width, "\toption htmode 'EHT160'\n"))


def add_luci_network_compat(path):
    source = path.read_text()
    method = "formatWifiRate:formatWifiRate,"
    if source.count(method) != 1:
        raise ValueError("固定 Pro 网络模块缺少速率格式化入口")
    source = source.replace(method, method + r"""
    formatWifiRateGeneration(rate) {
        const generation = rate.eht ? 7 : rate.he ? 6 : rate.vht ? 5 : rate.ht ? 4 : null;
        return generation == null ? null : _('Wi-Fi %d').format(generation).replace(/ /g, '\xa0');
    },
    fetchFingerprints() {
        if (!L.hasSystemFeature('ufpd'))
            return Promise.resolve(null);
        return rpc.declare({
            object: 'fingerprint',
            method: 'fingerprint',
            expect: { '': {} }
        })();
    },
    formatMACAddr(mac, fingerprints) {
        const address = String(mac ?? '').toUpperCase();
        const vendor = fingerprints?.[address.toLowerCase()]?.vendor;
        return vendor ? '%s (%s)'.format(address, vendor) : address;
    },""")
    path.write_text(source)


def prepare_turboacc(path):
    source = path.read_text()
    replacements = {
        '[ -f "/lib/modules/$(uname -r)/sch_$qdisc.ko" ] ||':
            '[ -f "/lib/modules/$(uname -r)/sch_$qdisc.ko" ] ||\n'
            'grep -Eq "(^|/)sch_$qdisc\\.ko$" "/lib/modules/$(uname -r)/modules.builtin" ||',
        'work=$(mktemp -d /tmp/lg6851f-turboacc.XXXXXX)':
            '[ -x /usr/sbin/lg6851f-qdisc ] || { echo "队列管理脚本缺失"; exit 1; }\n'
            'work=$(mktemp -d /tmp/lg6851f-turboacc.XXXXXX)',
        ' fw4 check >/dev/null':
            ' if ! result=$(fw4 check 2>&1); then printf "%s\\n" "$result"; exit 1; fi',
        ' /etc/init.d/firewall reload\n':
            ' if ! result=$(/etc/init.d/firewall reload 2>&1); then printf "%s\\n" "$result"; exit 1; fi\n',
    }
    # Saved firewall configurations may omit one or both offload options.
    for key in ('flow_offloading', 'flow_offloading_hw'):
        replacements[f'$(uci -q get \'firewall.@defaults[0].{key}\')'] = (
            f'$(uci -q get \'firewall.@defaults[0].{key}\' || echo 0)')
    for old, new in replacements.items():
        if source.count(old) != 1:
            raise ValueError(f'固定 Pro 的 TurboACC 脚本与预期不符 {old}')
        source = source.replace(old, new)
    path.write_text(source)


def prepare_qdisc(path):
    source = path.read_text()
    old_handle = '  a1[0-9a-f][0-9a-f]:) owned=1;;'
    old_replace = ''' if [ "$parent" = root ]; then
  set -- root handle a100:
 else
  minor=${parent#*:}
  case "$minor" in ''|*[!0-9a-fA-F]*) return 1;; esac
  [ "${#minor}" -le 2 ] || return 1
  handle=$(printf 'a1%02x:' "0x$minor") || return 1
  set -- parent "$parent" handle "$handle"
 fi'''
    new_replace = ''' # Linux cannot graft a different qdisc kind with the existing handle.
 local prefix=a1
 case "$handle" in a1[0-9a-f][0-9a-f]:) prefix=a2;; esac
 if [ "$parent" = root ]; then
  set -- root handle "${prefix}00:"
 else
  minor=${parent#*:}
  case "$minor" in ''|*[!0-9a-fA-F]*) return 1;; esac
  [ "${#minor}" -le 2 ] || return 1
  handle=$(printf '%s%02x:' "$prefix" "0x$minor") || return 1
  set -- parent "$parent" handle "$handle"
 fi'''
    if source.count(old_handle) != 1 or source.count(old_replace) != 1:
        raise ValueError('固定 Pro 队列管理的专用句柄与预期不符')
    path.write_text(source.replace('our reserved a1xx handles', 'our reserved a1xx/a2xx handles', 1)
                    .replace(old_handle, '  a[12][0-9a-f][0-9a-f]:) owned=1;;', 1)
                    .replace(old_replace, new_replace, 1))


def log_wireless_width(path):
    source = path.read_text()
    before = '  actual=$(iw dev "$vif" info | sed -n \'s/.*channel \\([0-9]*\\) .*/\\1/p\')'
    after = '''  local info observed_width
  info=$(iw dev "$vif" info)
  actual=$(printf '%s\\n' "$info" | sed -n 's/.*channel \\([0-9]*\\) .*/\\1/p')
  observed_width=$(printf '%s\\n' "$info" | sed -n 's/.*width: \\([0-9]*\\) MHz.*/\\1/p')'''
    anchor = '  if [ "$radio_changed" = 1 ] || [ "$power_changed" = 1 ]; then'
    if source.count(before) != 1 or source.count(anchor) != 1:
        raise ValueError('固定 Pro 无线配置缺少信道读回入口')
    source = source.replace(before, after, 1)
    readback = ''' if [ "$radio_changed" = 1 ] && [ -n "$observed_width" ]; then
  logger -t vendor618 "$__netifd_device: channel=$actual requested_width=$width actual_width=$observed_width MHz"
 fi
'''
    path.write_text(source.replace(anchor, readback + anchor, 1))


def prepare_vendor_startup(payload):
    vendor = payload / "etc/lg6851f-vendor618"
    (vendor / "firmware/MT7990_EEPROM.bin").unlink()
    # The driver opens this absolute path directly. Only the running device
    # can populate the link target from its own factory partition.
    (vendor / "firmware/lg6851f-board-e2p").symlink_to(
        "/tmp/lg6851f-vendor618/firmware/lg6851f-board-e2p"
    )
    for calibration in (vendor / "wireless/mediatek").glob("e2p*"):
        calibration.unlink()
    shutil.rmtree(vendor / "wireless/sigma_test")

    start = payload / "usr/sbin/lg6851f-vendor618-start"
    script = start.read_text()
    slot_gate = "grep -q 'bootslot=b' /proc/cmdline\n"
    firmware_loop = 'for file in "$cfg/firmware/"*; do\n'
    calibration = "/usr/sbin/lg6851f-public-calibration\n"
    list_devices = "iw dev\n"
    stage_function = 'stage() { echo "STAGE $* $(date) uptime=$(cut -d" " -f1 /proc/uptime)"; }\n'
    failure_log = '"Wireless initialization failed (status=$status)"'
    handoff = "touch /tmp/lg6851f-vendor618-ready\n/usr/bin/timeout -k 2 15 ubus call network.wireless up\n"
    health_start = "n=0\nuntil /usr/sbin/lg6851f-a-mark-healthy --now; do\n"
    health_end = "stage 'check both WO processors'\n"
    wo_checks = "! dmesg | grep -q 'WO FW DL failed'\ntest \"$(dmesg | grep -c 'wocpu is ready')\" -ge 2\n"
    if any(script.count(text) != 1 for text in (slot_gate, firmware_loop, calibration, list_devices,
                                                stage_function, failure_log, handoff, health_start, health_end, wo_checks)):
        raise ValueError("固定 Pro 启动脚本的校准、交接或确认流程与预期不符")
    script = script.replace(slot_gate, "/usr/sbin/lg6851f-prepare-vendor-wireless\n", 1)
    script = script.replace(firmware_loop, firmware_loop + ' [ "${file##*/}" != lg6851f-board-e2p ] || continue\n')
    script = script.replace(calibration, "stage 'prepare own EEPROM'\n" + calibration + '''test "$(readlink "$cfg/firmware/lg6851f-board-e2p")" = "$fw/lg6851f-board-e2p"
test -s "$cfg/firmware/lg6851f-board-e2p"
stage 'own EEPROM accessible to driver'
''')
    script = script.replace(list_devices, "", 1)
    script = script.replace(stage_function, stage_function.replace('stage() { ', 'stage() { last_stage="$*"; '))
    script = script.replace(failure_log, '"Wireless initialization failed (status=$status stage=${last_stage:-initial})"')
    script = script.replace(handoff, handoff + "touch /tmp/lg6851f-vendor618-ap-requested\n", 1)
    # Keep the original Pro handoff before the WO diagnostic. The log
    # message count must not decide whether netifd can start the APs.
    script = script[:script.index(health_start)] + script[script.index(health_end):]
    script = script.replace(wo_checks, """n=0
while :; do
 wo_log=$(dmesg | grep -E 'WO FW DL failed|wocpu is ready' || true)
 if printf '%s\\n' "$wo_log" | grep -q 'WO FW DL failed'; then
  echo 'WO firmware download failed after the AP handoff'
  exit 1
 fi
 wo_ready=$(printf '%s\\n' "$wo_log" | grep -c 'wocpu is ready' || true)
 if [ "$wo_ready" -ge 2 ]; then
  stage "WO log ready_events=$wo_ready"
  break
 fi
 n=$((n+1))
 if [ "$n" -ge 15 ]; then
  echo "WO readiness check incomplete after the AP handoff: ready_events=$wo_ready"
  exit 1
 fi
 sleep 1
done
""", 1)
    script, end, _ = script.partition('if [ -e "$cfg/enabled" ]; then\n')
    if not end:
        raise ValueError("固定 Pro 启动脚本的持久标记流程与预期不符")
    start.write_text(script)

    recovery = payload / "usr/sbin/lg6851f-auth-recover"
    script = recovery.read_text()
    plan = "read_plan() {\n"
    if script.count(plan) != 1:
        raise ValueError("固定 Pro 鉴权恢复脚本缺少状态读取入口")
    recovery.write_text(script.replace(plan, plan + ' [ -e /tmp/lg6851f-vendor618-ap-requested ] || return 1\n'))


def stage_pro_controls(payload, materials):
    worker = payload / SCAN_RESULTS
    worker.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(materials / "scan-results.sh", worker)
    worker.chmod(0o755)
    defaults = payload / "etc/uci-defaults/97-lg6851f-pro-preferences"
    shutil.copyfile(materials / "pro-preferences.sh", defaults)
    defaults.chmod(0o755)

    # The donor reserves wwan0/1. Leave explicitly configured static/bound
    # interfaces in place when upgrading a router with existing settings.
    uplink = payload / "etc/init.d/lg6851f-sta-uplink"
    text = uplink.read_text()
    anchors = {
        'ensure_uplink() {\n\tlocal name="$1"': '''legacy_radio_binding() {
	printf '%s\\n' "$1" | grep -Eq '^radio[01]\\.network[0-9]+$'
}

ensure_uplink() {
	local name="$1" option binding''',
        'safe_name "$name" || return 1\n\tif [ "$(uci -q get "network.$name")" != interface ]; then':
            '''safe_name "$name" || return 1
	case "$(uci -q get "network.$name" || :)" in ''|interface) ;; *) return 1;; esac
	case "$(uci -q get "network.$name.proto" || :)" in ''|dhcp) ;; *) return 1;; esac
	[ -z "$(uci -q get "network.$name.type" || :)" ] || return 1
	for option in device ifname; do
		binding=$(uci -q get "network.$name.$option" || :)
		[ -z "$binding" ] || legacy_radio_binding "$binding" || return 1
	done
	if [ "$(uci -q get "network.$name")" != interface ]; then''',
        '	ensure_uplink wwan0\n\tensure_uplink wwan1\n\tuplinks=" wwan0 wwan1"':
            '''	uplinks=
	for name in wwan0 wwan1; do
		if ensure_uplink "$name"; then
			uplinks="$uplinks $name"
		fi
	done''',
        '	. /lib/functions.sh\n\t# Keep both':
            '	local name\n\t. /lib/functions.sh\n\t# Keep both',
        '	[ "$count" = 1 ] && candidate="$1"\n\tif ! valid_uplink "$candidate"; then candidate="$default_uplink"; fi':
            '''	[ "$count" -le 1 ] || return 0
	[ "$count" = 1 ] && candidate="$1"
	if ! valid_uplink "$candidate"; then
		case "$candidate" in
			''|lan) ;;
			wwan|wwan0|wwan1)
				if [ -n "$(uci -q get "network.$candidate" || :)" ]; then
					[ "$(uci -q get "network.$candidate.proto" || :)" = dhcp ] || return 0
					legacy_radio_binding "$(uci -q get "network.$candidate.device" || :)" || return 0
				fi ;;
			*) [ -z "$(uci -q get "network.$candidate" || :)" ] || return 0 ;;
		esac
		candidate="$default_uplink"
	fi''',
        '''	device=$(uci -q get "network.$name.device")
	case "$device" in
		radio*.network*) ;;
		*) return 0 ;;
	esac
	if ! uci -q show wireless | grep -q "\\.network='$name'"; then''':
            '''	[ "$(uci -q get "network.$name.proto" || :)" = dhcp ] || return 0
	device=$(uci -q get "network.$name.device" || :)
	legacy_radio_binding "$device" || return 0
	if ! uci -q show wireless | grep -E "^[^=]+\\.network=" | grep -Eq "(^|[='[:space:]])$name([[:space:]']|$)"; then''',
    }
    for before, after in anchors.items():
        if text.count(before) != 1:
            raise ValueError("固定 Pro 无线客户端配置迁移入口与预期不符")
        text = text.replace(before, after, 1)
    uplink.write_text(text)


def stage_image(args, sources, environment):
    work = args.work_dir / "image-runtime"
    work.mkdir()
    extract_source(args.vendor_repo, work, PRO_BUILD_REVISION,
                   [f"files/{path}" for path in (*IMAGE_RUNTIME, *PRO_CONTROL_RUNTIME, BASE_MENU, STATUS_MENU, STATUS_ACL)])
    payload = work / "files"
    base_menu = payload / BASE_MENU
    network_entry = json.loads(base_menu.read_text())["admin/network"]
    (payload / NETWORK_MENU).write_text(json.dumps({"admin/network": network_entry}, ensure_ascii=False) + "\n")
    base_menu.unlink()
    # The Pro build turns the source rc wrapper into this init link at assembly.
    (args.work_dir / "network-runtime.txt").write_text("\n".join((*NETWORK_RUNTIME, NETWORK_MENU)) + "\n")
    set_wireless_defaults(payload / "etc/config/wireless")
    add_luci_network_compat(payload / "www/luci-static/resources/network.js")
    prepare_turboacc(payload / "usr/libexec/lg6851f-turboacc")
    prepare_qdisc(payload / "usr/sbin/lg6851f-qdisc")
    log_wireless_width(payload / "lib/netifd/wireless/vendor618.sh")
    prepare_vendor_startup(payload)

    materials = ROOT / "package/lg6851f/pro-material"
    stage_pro_controls(payload, materials)
    flow_defaults = "etc/uci-defaults/96-lg6851f-flow-offload"
    for filename, where in (("vendor618-prepare.init", "etc/init.d/lg6851f-vendor618-prepare"),
                            ("prepare-vendor-wireless.sh", "usr/sbin/lg6851f-prepare-vendor-wireless"),
                            ("pro-network-diag.init", "etc/init.d/lg6851f-pro-network-diag"),
                            ("pro-network-diag.sh", "usr/sbin/lg6851f-pro-network-diag"),
                            ("flow-offload-defaults.sh", flow_defaults)):
        shutil.copyfile(materials / filename, payload / where)
        (payload / where).chmod(0o755)
    rc = payload / "etc/rc.d"
    rc.mkdir()
    for order, name in (("S01", "lg6851f-vendor618-prepare"), ("S08", "lg6851f-pro-network-diag"),
                        ("S18", "turboacc"), ("S19", "lg6851f_hostapd"), ("S96", "lg6851f-qdisc"),
                        ("K20", "lg6851f_hostapd"), ("S95", "lg6851f-vendor618"),
                        ("S99", "lg6851f-wifi-steering"), ("K01", "lg6851f-wifi-steering"),
                        *PRO_CONTROL_SERVICES):
        (rc / (order + name)).symlink_to(f"../init.d/{name}")
    preferences = "etc/uci-defaults/97-lg6851f-pro-preferences"
    managed = (*IMAGE_RUNTIME, *PRO_CONTROL_RUNTIME, *CLOUD_UI_RUNTIME, NETWORK_MENU, STATUS_MENU,
               flow_defaults, "etc/uci-defaults/90-lg6851f-network",
               "etc/uci-defaults/99-lg6851f-smart-core", "etc/uci-defaults/zz-lg6851f-smart-core",
               "usr/libexec/lg6851f-openclash-smart-core", "usr/libexec/lg6851f-openclash-firewall",
               "etc/init.d/openclash", "etc/uci-defaults/luci-openclash",
               "usr/lib/mihomo-openclash/mihomo.gz", "etc/openclash/core", "etc/openclash/clash",
               "usr/bin/ql_speed_monitor_mgr", "usr/lib/libql_speed_monitor.so",
               *RETIRED_NETWORK_VIEWS,
               STATUS_ACL, SCAN_RESULTS, preferences, UPGRADE_EXCLUDES,
               "www/luci-static/resources/view/modem5g/sms_v1.css",
               "etc/uci-defaults/97-lg6851f-owner-ssh", "usr/share/lg6851f/owner-ssh-enrollment",
               "usr/sbin/lg6851f-prepare-vendor-wireless", "etc/init.d/lg6851f-vendor618-prepare",
               "etc/uci-defaults/99-lg6851f-fair-qos-enable",
               "etc/uci-defaults/99-lg6851f-swap", "etc/init.d/lg6851f-swap",
               "etc/rc.d/S96lg6851f-swap", "etc/rc.d/K05lg6851f-swap", "usr/sbin/lg6851f-swap",
               "etc/uci-defaults/99-lg6851f-remove-swap",
               "etc/uci-defaults/99-lg6851f-vendor-auto-qos", "etc/hotplug.d/iface/90-lg6851f-auto-qos-wan",
               "etc/init.d/lg6851f-hnat-qos", "etc/init.d/ql_entry_auto_qos", "etc/init.d/ql_speed_monitor_mgr",
               "etc/rc.d/K10lg6851f-hnat-qos", "etc/rc.d/K10ql_entry_auto_qos", "etc/rc.d/K11ql_speed_monitor_mgr",
               "etc/rc.d/S99lg6851f-hnat-qos", "etc/rc.d/S99ql_entry_auto_qos", "etc/rc.d/S98ql_speed_monitor_mgr",
               "usr/libexec/rpcd/luci.pwmfan", "usr/share/rpcd/ucode/lg6851f.cpufreq",
               "etc/modules.d/85-lg6851f-cpufreq", "etc/modules.d/85-lg6851f_cpufreq_hw",
               "lib/modules/6.18.44/lg6851f_cpufreq_hw.ko", "lib/modules/6.18.44/sch_cake.ko",
               "etc/uci-defaults/98-lg6851f-apk-compatible-feeds", "usr/bin/lg6851f-setup-apk-library",
               "usr/bin/lg6851f-modem-lock", "usr/bin/lg6851f-modem-status",
               "usr/libexec/lg6851f-dashboard.ucb", "usr/sbin/lg6851f-dashboard-sampler",
               "usr/share/rpcd/ucode/fiberhomedash",
               "www/luci-static/resources/view/modem5g/status_cells_ca_v20261021_27.js",
               "www/luci-static/resources/fiberhome/common_v20261016_3.js",
               "www/luci-static/resources/lg6851f/dashboard_cache_v20261022_44.js",
               "www/luci-static/resources/lg6851f/cells_v20261021_27.js",
               "etc/apk/repositories.d/firmware.list",
               *(f"usr/share/mt6990-apk/{name}" for name in
                 ("build.json", "public-key.pem", "repositories.list", "selection.json")),
               *(f"etc/rc.d/{order}{name}" for order, name in PRO_CONTROL_SERVICES))
    protected = {"etc/config/lg6851f_fan"}
    for path in managed:
        if path.startswith("etc/config/"):
            continue
        staged = payload / path
        if staged.is_dir() and not staged.is_symlink():
            protected.update(str(file.relative_to(payload)) for file in staged.rglob("*")
                             if file.is_file() or file.is_symlink())
        else:
            protected.add(path)
    (payload / UPGRADE_EXCLUDES).parent.mkdir(parents=True, exist_ok=True)
    (payload / UPGRADE_EXCLUDES).write_text("".join(
        f"{path}\n" for path in sorted(protected)))
    (args.work_dir / "pro-control-runtime.txt").write_text("\n".join(
        (*PRO_CONTROL_RUNTIME, STATUS_MENU, STATUS_ACL, SCAN_RESULTS, preferences, UPGRADE_EXCLUDES)) + "\n")

    modules = payload / "usr/lib/lg6851f-vendor618/modules"
    modules.mkdir(parents=True)
    for part, (_, names) in PARTS.items():
        for name in names:
            filename = name + ".ko"
            subprocess.run([args.cross_compile + "strip", "--strip-debug", sources[part] / filename,
                            "-o", modules / filename], env=environment, check=True)
    shutil.copy2(args.work_dir / "lg6851f-hostapd", payload / "usr/sbin/lg6851f-hostapd")
    shutil.copytree(payload, args.image_overlay, dirs_exist_ok=True, symlinks=True)
    for path in RETIRED_NETWORK_VIEWS:
        (args.image_overlay / path).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vendor-repo", required=True, type=Path, help="local LG6851F-Pro Git repository")
    parser.add_argument("--kernel", required=True, type=Path, help="prepared target Linux 6.18.44 directory")
    parser.add_argument("--staging", required=True, type=Path, help="matching OpenWrt target staging directory")
    parser.add_argument("--cross-compile", required=True, help="ARM64 cross-compiler prefix, including trailing -")
    parser.add_argument("--ccache", type=Path, help="use this staged ccache for the target C compiler")
    parser.add_argument("--work-dir", required=True, type=Path, help="new or empty output directory")
    parser.add_argument("--objects", action="store_true", help="compile linked objects without module ABI checks")
    parser.add_argument("--hostapd", action="store_true", help="also rebuild the vendor hostapd with target libraries")
    parser.add_argument("--image-overlay", type=Path, help="stage the experimental vendor wireless image overlay")
    parser.add_argument("-j", "--jobs", type=int, default=4)
    args = parser.parse_args()
    args.kernel = args.kernel.resolve()
    args.staging = args.staging.resolve()
    args.work_dir = args.work_dir.resolve()
    args.cc = args.cross_compile + "gcc"

    if args.image_overlay and (args.objects or not args.hostapd):
        parser.error("--image-overlay requires the ABI-checked module and hostapd builds")

    try:
        if args.jobs < 1:
            raise ValueError("编译并行数须为正整数")
        if not shutil.which(args.cross_compile + "gcc") or not shutil.which("readelf"):
            raise ValueError("缺少 ARM64 GCC 或 readelf")
        if args.ccache:
            args.ccache = args.ccache.resolve()
            if not args.ccache.is_file() or not os.access(args.ccache, os.X_OK):
                raise ValueError(f"缺少可执行的 ccache {args.ccache}")
            args.cc = shlex.join((str(args.ccache), args.cc))
        require_file(args.kernel / "include/config/kernel.release")
        release = (args.kernel / "include/config/kernel.release").read_text().strip()
        if release.split("-", 1)[0] != "6.18.44":
            raise ValueError(f"内核版本应为 6.18.44，实际为 {release}")
        require_file(args.staging / "usr/include/mac80211-backport/backport/backport.h")
        if not args.objects:
            for table in (args.kernel / "Module.symvers", args.kernel.parent / "symvers/mac80211.symvers",
                          args.kernel.parent / "symvers/mt6990-hwnat.symvers"):
                require_file(table)
        args.work_dir.mkdir(parents=True, exist_ok=True)
        if next(args.work_dir.iterdir(), None) is not None:
            raise ValueError(f"输出目录须为空 {args.work_dir}")
        environment = dict(os.environ, STAGING_DIR=str(args.staging), LC_ALL="C")
        build_dtb(args, environment)
        extract_source(args.vendor_repo, args.work_dir, PRO_REVISION,
                       ["vendor-source", "vendor-include", "vendor-config.json"])
        prepare_wifi_source(args.work_dir)
        if not args.objects:
            prepare_repairs(args)
        config = json.loads((args.work_dir / "vendor-config.json").read_text())
        sources = {part: args.work_dir / "vendor-source" / path for part, (path, _) in PARTS.items()}
        includes = args.work_dir / "vendor-include"
        for part in PARTS:
            build_part(args, part, sources, includes, config, environment)
        if args.hostapd:
            build_hostapd(args, includes, environment)
        if args.image_overlay:
            stage_image(args, sources, environment)
    except (OSError, ValueError, tarfile.TarError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
