#!/usr/bin/env python3
"""执行真实 shell 回读校验函数，仅替换厂商传输，不改模组。"""
import os
import pathlib
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
FILES = ROOT / 'files'
HELPER = FILES / 'usr/bin/lg6851f-modem-lock'


class BandVerifyTest(unittest.TestCase):
    def run_case(self, response, lte, nr):
        source = HELPER.read_text().split('action="${1:-}"')[0]
        source = source.replace('/lib/functions/lg6851f-modem-guard.sh', str(FILES / 'lib/functions/lg6851f-modem-guard.sh'))
        script = source + '\nverify_bands "$1" "$2" "$TEST_RESPONSE"\n'
        return subprocess.run(['sh', '-c', script, 'test', lte, nr],
                              env=dict(os.environ, TEST_RESPONSE=response), text=True, capture_output=True)

    def test_requested_band_match_checks_all_bits_including_n76(self):
        response = 'lte band info = 0000000500000000\nnr band info = 000000000000000000002000'
        self.assertEqual(self.run_case(response, '1,3', '78').returncode, 0)
        response = response.replace('00002000', '00002800')  # unwanted n76
        self.assertEqual(self.run_case(response, '1,3', '78').returncode, 5)

    def test_restore_uses_reported_capability_masks(self):
        current = 'lte band info = 880800d5000027a0\nnr band info = 080800d5000001a000003c00'
        self.assertEqual(self.run_case(current+'\n'+current, '__supported__', '__supported__').returncode, 0)
        missing76 = current.replace('00003c00', '00003400')
        self.assertEqual(self.run_case(missing76+'\n'+current, '__supported__', '__supported__').returncode, 5)

    def test_restore_fails_if_supported_mask_missing(self):
        current = 'lte band info = 880800d5000027a0\nnr band info = 080800d5000001a000003c00'
        self.assertEqual(self.run_case(current, '__supported__', '__supported__').returncode, 5)

    def test_restore_rechecks_stale_masks_without_resending_the_write(self):
        source = HELPER.read_text()
        source = source.replace('/lib/functions/lg6851f-modem-guard.sh', str(FILES / 'lib/functions/lg6851f-modem-guard.sh'))
        source = source.replace('/var/lock/luci-modem5g-control.lock', '$TEST_DIR/control.lock')
        source = source.replace('/var/lock/lg6851f-modem-recovery.lock', '$TEST_DIR/recovery.lock')
        source = source.replace('/etc/modem5g-lock.state', '$TEST_DIR/state')
        prefix, main = source.split('action="${1:-}"', 1)
        mock = r'''
begin_transaction() { :; }
end_transaction() { return "$1"; }
run_sample() {
    input="$(cat)"
    printf '%s\n' "$input" >> "$TEST_DIR/requests"
    locked=0000000100000000
    supported=880800d5000027a0
    current="$locked"
    case "$(printf '%s\n' "$input" | sed -n '2p')" in
        20) [ "$TEST_CASE" != unacknowledged ] || return 0
            printf 'set or restore band success!\n' ;;
        19) [ "$TEST_CASE" != delayed ] || current="$supported" ;;
        *) return 22 ;;
    esac
    printf 'lte band info = %s\nnr band info = 080800d5000001a000003c00\n' "$current"
    printf 'lte band info = %s\nnr band info = 080800d5000001a000003c00\n' "$supported"
}
'''
        for scenario, count, returncode in [('delayed', 2, 0), ('still_locked', 2, 5), ('unacknowledged', 1, 5)]:
            with self.subTest(scenario=scenario), tempfile.TemporaryDirectory() as folder:
                work = pathlib.Path(folder)
                state = work / 'state'
                state.write_text('MODE=bands\nLTE=1\n')
                script = prefix + mock + '\naction="${1:-}"' + main
                result = subprocess.run(['sh', '-c', script, 'test', 'reset-bands'], capture_output=True,
                                        text=True, timeout=5, env=dict(os.environ, TEST_DIR=folder, TEST_CASE=scenario))
                self.assertEqual(result.returncode, returncode, result.stdout + result.stderr)
                requests = (work / 'requests').read_text()
                self.assertEqual(requests.count('0\n20\n2\n3\n'), 1)
                self.assertEqual(requests.splitlines().count('-1'), count)
                self.assertEqual(requests.splitlines().count('17'), 0)
                if scenario == 'delayed':
                    self.assertIn('MODE=none\n', state.read_text())
                    self.assertIn('VERIFIED_LTE_MASK=880800d5000027a0', result.stdout)
                    self.assertNotIn('0000000100000000', result.stdout)
                else:
                    self.assertEqual(state.read_text(), 'MODE=bands\nLTE=1\n')
                    self.assertIn('ERROR=', result.stdout)


if __name__ == '__main__':
    unittest.main()
