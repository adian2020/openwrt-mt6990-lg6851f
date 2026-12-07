#!/usr/bin/env python3
"""Exercise the staged wireless shell with the pinned Pro inputs and fake hardware."""
import importlib.util
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("wireless_build", ROOT / "scripts/lg6851f-build-pro-wireless.py")
BUILD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BUILD)
VENDOR = "etc/lg6851f-vendor618"
CALIBRATION = "lg6851f-board-e2p"
RUNTIME = f"/tmp/lg6851f-vendor618/firmware/{CALIBRATION}"


class WirelessStartupTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for relative in (
            f"{VENDOR}/firmware/MT7990_EEPROM.bin", f"{VENDOR}/wireless/l1profile.dat",
            f"{VENDOR}/wireless/mediatek/e2p", f"{VENDOR}/wireless/mediatek/lg6851f24.dat",
            f"{VENDOR}/wireless/mediatek/lg6851f5.dat", "usr/sbin/lg6851f-vendor618-start",
            "usr/sbin/lg6851f-public-calibration", "usr/sbin/lg6851f-auth-recover",
        ):
            contents = subprocess.check_output([
                "git", "-C", str(self.pro_repo), "show", f"{BUILD.PRO_BUILD_REVISION}:files/{relative}",
            ])
            self.write(relative, contents)
        (self.root / VENDOR / "wireless/sigma_test").mkdir()
        BUILD.prepare_vendor_startup(self.root)

    def write(self, relative, content):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content if isinstance(content, bytes) else content.encode())
        return path

    def relocate(self, source):
        return re.sub(r"/(?:etc|tmp|sys|var|proc|fhdata|usr/sbin)/", lambda m: str(self.root) + m[0], source)

    def run_shell(self, source, **env):
        return subprocess.run(
            ["sh", "-c", self.relocate(source)], cwd=self.root, capture_output=True, text=True, timeout=10,
            env=dict(os.environ, TEST_ROOT=str(self.root), PATH=f"{self.root}/bin:{os.environ['PATH']}", **env),
        )

    def mock(self, command, script, directory="bin"):
        self.write(f"{directory}/{command}", f"#!/bin/sh\n{script}\n").chmod(0o755)

    def test_driver_reads_own_calibration_and_wo_can_become_ready_after_handoff(self):
        alias = self.root / VENDOR / "firmware" / CALIBRATION
        self.assertEqual(alias.readlink(), Path(RUNTIME))
        self.assertFalse((alias.parent / "MT7990_EEPROM.bin").exists())
        self.assertFalse((self.root / VENDOR / "wireless/mediatek/e2p").exists())
        self.assertIn(f"INDEX0_EEPROM_name={CALIBRATION}\n", (self.root / VENDOR / "wireless/l1profile.dat").read_text())
        alias.unlink()
        alias.symlink_to(self.root / RUNTIME.lstrip("/"))
        factory = self.write("fhdata/wlan/e2p", b"fixture\0" * 123392)
        self.write("sys/class/block/mmcblk0/device/cid", "fixture-cid\n")
        self.write("sys/module/firmware_class/parameters/path", "")
        self.write("proc/uptime", "48.81 50.42\n")
        for name in ("ra0", "rai0"):
            (self.root / f"sys/class/net/{name}").mkdir(parents=True)
        calibration = self.root / "usr/sbin/lg6851f-public-calibration"
        calibration.write_text(self.relocate(calibration.read_text()))
        calibration.chmod(0o755)
        for name in ("lg6851f-mwctl", "lg6851f-prepare-vendor-wireless"):
            self.mock(name, ":", "usr/sbin")
        for name in ("logger", "ucode", "sysctl", "modprobe", "sleep"):
            self.mock(name, ":")
        self.mock("uname", 'echo 6.18.44')
        self.mock("insmod", f'''cmp "$TEST_ROOT/fhdata/wlan/e2p" "$TEST_ROOT/{VENDOR}/firmware/{CALIBRATION}" || exit 3
test ! -L "$TEST_ROOT{RUNTIME}"''')
        self.mock("ubus", '''test "$*" = 'call network.wireless up' || exit 3
test ! -e "$TEST_ROOT/tmp/lg6851f-vendor618-ap-requested" || exit 3
: > "$TEST_ROOT/request"''')
        self.mock("dmesg", '''test -e "$TEST_ROOT/request" || exit 3
if [ ! -e "$TEST_ROOT/polled" ]; then
    : > "$TEST_ROOT/polled"
    exit 0
fi
printf '%s\\n' 'wocpu is ready' 'wocpu is ready' ''')
        run = self.run_shell((self.root / "usr/sbin/lg6851f-vendor618-start").read_text())
        self.assertEqual(run.returncode, 0, (run.stdout, run.stderr))
        self.assertIn("own EEPROM accessible to driver", run.stdout)
        self.assertIn("WO log ready_events=2", run.stdout)
        self.assertEqual(alias.read_bytes(), factory.read_bytes())
        self.assertTrue((self.root / "tmp/lg6851f-vendor618-ap-requested").is_file())

    def test_authentication_recovery_waits_for_ap_request(self):
        source = (self.root / "usr/sbin/lg6851f-auth-recover").read_text()
        function = re.search(r"^read_plan\(\) \{.*?^\}", source, re.M | re.S)[0]
        self.mock("ubus", ': > "$TEST_ROOT/auth-status"')
        self.mock("ucode", 'echo "PENDING 0"')
        self.assertEqual(self.run_shell(function + "\nread_plan").returncode, 1)
        self.assertFalse((self.root / "auth-status").exists())
        self.write("tmp/lg6851f-vendor618-ap-requested", "")
        self.assertEqual(self.run_shell(function + "\nread_plan").returncode, 0)
        self.assertTrue((self.root / "auth-status").is_file())

    def test_vendor_hotplug_does_not_create_generic_radios(self):
        relative = "etc/hotplug.d/ieee80211/10-wifi-detect"
        self.assertIn(relative, BUILD.IMAGE_RUNTIME)
        source = subprocess.check_output([
            "git", "-C", str(self.pro_repo), "show", f"{BUILD.PRO_BUILD_REVISION}:files/{relative}",
        ], text=True)
        self.write("etc/board.json", "{}")
        self.mock("wifi", 'printf "%s\n" "$*" >> "$TEST_ROOT/hotplug-actions"')
        self.mock("ubus", 'printf "%s\n" "$*" >> "$TEST_ROOT/hotplug-actions"')
        source = source.replace("/sbin/wifi", "wifi")
        self.write("tmp/lg6851f-vendor618-active", "")
        result = self.run_shell(source, ACTION="add")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.root / "hotplug-actions").exists())
        (self.root / "tmp/lg6851f-vendor618-active").unlink()
        result = self.run_shell(source, ACTION="add")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.root / "hotplug-actions").read_text().splitlines(),
                         ["config", "call network.wireless retry"])

    def test_queue_type_change_replaces_owned_handle(self):
        relative = "usr/sbin/lg6851f-qdisc"
        source = subprocess.check_output([
            "git", "-C", str(self.pro_repo), "show", f"{BUILD.PRO_BUILD_REVISION}:files/{relative}",
        ])
        script = self.write(relative, source)
        BUILD.prepare_qdisc(script)
        for name in ("fq_codel", "fq", "cake"):
            (self.root / f"sys/module/sch_{name}").mkdir(parents=True)
        (self.root / "sys/class/net/ccmni2").mkdir(parents=True)
        self.write("queue", "qdisc cake a100: root\n")
        self.mock("tc", '''state="$TEST_ROOT/queue"
if [ "$2" = show ]; then cat "$state"; exit; fi
[ "$1:$2:$3:$4:$5:$6" = qdisc:replace:dev:ccmni2:root:handle ] || exit 2
set -- "$7" "$8"
old_handle=$(awk '{print $3}' "$state")
old_kind=$(awk '{print $2}' "$state")
[ "$old_handle" != "$1" ] || [ "$old_kind" = "$2" ] || exit 22
printf 'qdisc %s %s root unlimited besteffort triple-isolate nonat nowash no-ack-filter no-split-gso\n' "$2" "$1" > "$state"
''')
        for kind, handle in (("fq_codel", "a200:"), ("fq", "a100:"), ("cake", "a200:")):
            with self.subTest(kind=kind):
                self.write("proc/sys/net/core/default_qdisc", kind + "\n")
                result = self.run_shell(script.read_text(), LG6851F_QDISC_LOCKED="1")
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertTrue((self.root / "queue").read_text().startswith(f"qdisc {kind} {handle} root "))

    def test_image_defaults_share_wpa2_credentials_and_use_eht160_on_5_ghz(self):
        source = subprocess.check_output([
            "git", "-C", str(self.pro_repo), "show", f"{BUILD.PRO_BUILD_REVISION}:files/etc/config/wireless",
        ])
        config = self.write("etc/config/wireless", source)
        BUILD.set_wireless_defaults(config)
        actual = config.read_text()
        self.assertEqual(actual.count("option ssid 'LG6851F-Pro'\n"), 2)
        self.assertEqual(actual.count("option encryption 'psk2'\n"), 2)
        self.assertEqual(actual.count("option key '123456789000'\n"), 2)
        self.assertNotIn("PUBLIC-FIRSTBOOT", actual)
        radio = actual.split("config wifi-device 'radio1'\n", 1)[1].split("config wifi-iface", 1)[0]
        self.assertIn("option band '5g'\n", radio)
        self.assertIn("option channel '44'\n", radio)
        self.assertIn("option htmode 'EHT160'\n", radio)
        radio_2g = actual.split("config wifi-device 'radio0'\n", 1)[1].split("config wifi-iface", 1)[0]
        self.assertIn("option htmode 'EHT40'\n", radio_2g)

    def test_legacy_ssid_migration_preserves_configured_5_ghz_width(self):
        self.mock("uci", """if [ "$1" = -q ]; then shift; fi
case "$1:$2" in
get:wireless.radio0.band) echo 2g ;;
get:wireless.radio1.band) echo 5g ;;
get:wireless.radio[01].type) echo vendor618 ;;
get:wireless.radio1.htmode) echo "$SAVED_WIDTH" ;;
get:wireless.radio1.channel) echo 44 ;;
get:wireless.default_radio[01]) echo wifi-iface ;;
get:wireless.default_radio0.device) echo radio0 ;;
get:wireless.default_radio1.device) echo radio1 ;;
get:wireless.default_radio[01].mode) echo ap ;;
get:wireless.default_radio[01].network) echo lan ;;
get:wireless.default_radio[01].encryption) echo none ;;
get:wireless.default_radio0.ssid) echo LG6851F-Pro-2G ;;
get:wireless.default_radio1.ssid) echo LG6851F-Pro-5G ;;
set:*) printf '%s\\n' "$2" >> "$TEST_ROOT/changes" ;;
show:wireless|changes:wireless|commit:wireless) : ;;
*) exit 1 ;;
esac""")
        source = (ROOT / "package/lg6851f/pro-material/prepare-vendor-wireless.sh").read_text()
        changes = self.root / "changes"
        for width in ("EHT80", "EHT160"):
            with self.subTest(width=width):
                changes.write_text("")
                result = self.run_shell(source, SAVED_WIDTH=width)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(changes.read_text().splitlines(), [
                    "wireless.default_radio0.ssid=LG6851F-Pro",
                    "wireless.default_radio1.ssid=LG6851F-Pro",
                ])

    def test_pro_control_overlay_preserves_explicit_uplink_bindings(self):
        paths = (*BUILD.PRO_CONTROL_RUNTIME, BUILD.STATUS_MENU, BUILD.STATUS_ACL)
        BUILD.extract_source(self.pro_repo, self.root, BUILD.PRO_BUILD_REVISION,
                             [f"files/{name}" for name in paths])
        payload = self.root / "files"
        BUILD.stage_pro_controls(payload, BUILD.ROOT / "package/lg6851f/pro-material")
        self.assertTrue((payload / BUILD.SCAN_RESULTS).stat().st_mode & 0o111)
        sta = (payload / "etc/init.d/lg6851f-sta-uplink").read_text()
        self.mock("uci", """if [ "$1" = -q ]; then shift; fi
case "$1:$2" in
get:network.wwan0|get:network.wwan1|get:network.custom) echo interface ;;
 get:network.wwan0.proto) echo static ;;
get:network.wwan1.proto|get:network.custom.proto|get:network.wwan.proto) echo dhcp ;;
 get:network.wwan1.metric) echo 20 ;;
 get:network.wwan1.device) echo radio1.network2 ;;
get:network.custom.device) echo radio1.network2backup ;;
get:network.wwan.device) echo radio0.network1 ;;
show:wireless) echo "wireless.client.network='other' 'wwan'" ;;
 get:*) exit 1 ;;
 delete:network.wwan1.device) echo "$2" >> "$TEST_ROOT/changes" ;;
 *) echo "unexpected: $*" >> "$TEST_ROOT/changes"; exit 1 ;;
esac""")
        result = self.run_shell(sta + '''
ensure_uplink wwan0 && exit 9
ensure_uplink custom && exit 10
ensure_uplink wwan1 || exit 11
remove_stale_uplink
config_get_bool() { disabled=0; }
config_get() {
    case "$1" in
        mode) mode=sta ;;
        radio) radio=radio1 ;;
        network) network=$SAVED_NETWORK ;;
    esac
}
SAVED_NETWORK=wwan0
migrate_iface client
SAVED_NETWORK='wwan0 other'
migrate_iface client
''')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.root / "changes").read_text(), "network.wwan1.device\n")


if __name__ == "__main__":
    WirelessStartupTest.pro_repo = Path(sys.argv[1]).resolve()
    unittest.main(argv=sys.argv[:1])
