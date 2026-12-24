#!/usr/bin/env python3
"""Exercise the Pro radio collector against simulated modem and RAM state."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
RPC = ROOT / "files/usr/share/rpcd/ucode/fiberhomedash"
CA = ROOT / "files/usr/share/ucode/lg6851f/cellular-ca.uc"


class RadioStatusTest(unittest.TestCase):
    def run_radio(self, program, replies=None):
        source = RPC.read_text().split("\n", 1)[1]
        source = re.sub(r"^import .*?;$", "", source, flags=re.M)
        start = source.index("function atrun(cmd)")
        end = source.index("function atfind(", start)
        source = source[:start] + '''
function atrun(cmd) {
 push(commands, cmd);
 return replies[cmd] ?? '';
}
''' + source[end:]
        source, marker, _ = source.partition("switch (cli_arg(0))")
        self.assertTrue(marker)
        with tempfile.TemporaryDirectory() as directory:
            fixture = Path(directory) / "radio.uc"
            fixture.write_text(f"import {{parse_ca, ca_view, ca_refresh_due, nr_arfcn_mhz, ca_primary_bandwidth}} from {json.dumps(str(CA))};\n" + '''
let files = { '/proc/sys/kernel/random/boot_id': 'test-boot' }, mtimes = {}, commands = [], jobs = [];
function system(cmd) { push(jobs, cmd); return 0; }
function popen(cmd) { push(jobs, cmd); return {close:() => 0}; }
function open(path, mode, permissions) { return {lock:() => true, close:() => true}; }
function readfile(path) { return files[path] ?? null; }
function glob(path) { return []; }
function wireless_peek() { return {source:'wireless-management',wifi:{boot_id:'test-boot',clients_n:0,clients:[]}}; }
function access(path) { return path in files; }
function stat(path) { return access(path) ? {mtime:mtimes[path]??time()} : null; }
function writefile(path, value) { files[path] = value; return length(value); }
function rename(from, to) { files[to] = files[from]; delete files[from]; return true; }
''' + source + program)
            result = subprocess.run(
                [os.environ.get("UCODE", "ucode"), "-D", "replies=" + json.dumps(replies or {}), str(fixture)],
                text=True, capture_output=True, check=False,
            )
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_realtime_device_lists_are_the_stock_cached_sources(self):
        result = self.run_radio(r'''
files[SAMPLER]=sprintf('0 %.3f',monotonic()-1);
files[LEASES]=sprintf('%d 02:00:00:00:00:01 192.168.1.20 Test *',time()+3600);
let rows=leases_list();
files[LIVE]=sprintf('%J',{info:{lan:{leases:length(rows),list:rows}}});
delete files[LEASES];
let base=methods.realtime.call({args:{}});
let lists=methods.realtime.call({args:{device_lists:true}});
printf('%J',{base,lists,jobs});
''')
        self.assertNotIn('lan', result['base'])
        self.assertNotIn('wireless', result['base'])
        self.assertEqual(result['lists']['wireless']['source'], 'wireless-management')
        self.assertEqual(result['lists']['lan']['leases'], 1)
        row = result['lists']['lan']['list'][0]
        self.assertEqual((row['host'], row['ip']), ('Test', '192.168.1.20'))
        self.assertGreater(row['left'], 3590)
        self.assertEqual(result['jobs'], [])

    def test_extended_lte_cesq_uses_eps_even_with_old_nr_hint(self):
        result = self.run_radio(r'''
files[STATE]="RAT=5G\n";
remember_radio(fast_radio());
printf('%J', {commands, cell:build_cell()});
''', {"AT+CESQ": "+CESQ: 10,99,255,255,18,43,255,255,255", "AT+CEREG?": "+CEREG: 2,1"})
        self.assertEqual(result["commands"], ["AT+CESQ", "AT+CEREG?"])
        cell = result["cell"]
        self.assertEqual(cell["reg"]["act"], 7)
        self.assertIsNone(cell["reg5g"])
        self.assertEqual(cell["health"]["registered"], 1)
        self.assertEqual(cell["sig"], {"rsrp": -97, "rsrq": -10.5, "sinr": None})

    def test_nr_signal_can_use_registered_lte_anchor(self):
        result = self.run_radio(r'''
let sample=fast_radio();
printf('%J', {commands,sample});
''', {"AT+CESQ": "+CESQ: 10,99,255,255,18,43,64,60,66",
      "AT+C5GREG?": "+C5GREG: 2,0", "AT+CEREG?": "+CEREG: 2,5"})
        self.assertEqual(result["commands"], ["AT+CESQ", "AT+C5GREG?", "AT+CEREG?"])
        self.assertEqual(result["sample"]["family"], "nr")
        self.assertEqual(result["sample"]["reg"], 5)
        self.assertEqual(result["sample"]["sig"]["rsrp"], -96)

    def test_lte_fallback_cannot_clear_nr_registration(self):
        result = self.run_radio(r'''
let now=time();
files[STATE]=sprintf('RAT=5G\nREGISTRATION=HOME\nREGISTRATION_TS=%d\nUPDATED=%d\n',now-26,now);
let prior={radio_context:radio_cache_scope(),ts:now-29,reg:1,reg_ts:now-29,reg_rat:'nr',
 family:'nr',signal_ok:1,signal_ts:now-29,sig:{rsrp:-94,rsrq:-10.5,sinr:24.5},response_ts:now-29,
 tput:{dl_mcs:2,ul_mcs:4}};
files[FAST_CACHE]=sprintf('%J',prior);
let serving={serving:true,rat:'nr',band:78,pci:17,arfcn:633984,rsrp:-94};
files[CACHE]=sprintf('%J',{radio_context:cell_context().scope,ecell:[serving],ecell_ts:now-50});
let sample=fast_radio(), observed={reg:sample.reg,ok:sample.ok};
remember_radio(sample);
printf('%J',{commands,observed,cell:build_cell()});
''', {"AT+CEREG?": "+CEREG: 2,0"})
        self.assertEqual(result["commands"], ["AT+CESQ", "AT+C5GREG?", "AT+CEREG?"])
        self.assertEqual(result["observed"], {"reg": None, "ok": 1})
        cell = result["cell"]
        self.assertEqual(cell["reg"]["act"], 11)
        self.assertEqual(cell["health"]["registered"], 1)
        self.assertEqual(cell["sig"]["rsrp"], -94)
        self.assertEqual([row["pci"] for row in cell["current_cells"]], [17])
        readings = cell["registration_readings"]
        self.assertEqual((readings["selected"], readings["at_stat"], readings["vendor_stat"]), ("vendor", 1, 1))
        primary = readings["at_queries"]["primary"]
        alternate = readings["at_queries"]["alternate"]
        self.assertEqual((primary["rat"], primary["stat"], primary["responded"]), ("nr", None, False))
        self.assertEqual((alternate["rat"], alternate["stat"], alternate["responded"]), ("lte", 0, True))

    def test_cell_reports_the_registration_sources_when_they_disagree(self):
        result = self.run_radio(r'''
let now=time();
let sample={radio_context:radio_cache_scope(),ts:now-4,reg:1,reg_ts:now-4,reg_rat:'nr',
 family:'nr',signal_ok:1,signal_ts:now-4,sig:{rsrp:-95},response_ts:now-4};
files[FAST_CACHE]=sprintf('%J',sample);
files[STATE]=sprintf('REGISTRATION=NOT_REGISTERED\nREGISTRATION_TS=%d\nUPDATED=%d\n',now-2,now);
let vendor=build_cell();
files[FAST_CACHE]=sprintf('%J',{...sample,ts:now-1,reg:0,reg_ts:now-1});
files[STATE]=sprintf('REGISTRATION=HOME\nREGISTRATION_TS=%d\nUPDATED=%d\n',now-2,now);
let at=build_cell();
printf('%J',{vendor,at});
''')
        vendor = result["vendor"]["registration_readings"]
        self.assertEqual((vendor["selected"], vendor["vendor_stat"], vendor["at_stat"]), ("vendor", 0, 1))
        self.assertEqual(vendor["at_rat"], "nr")
        self.assertGreater(vendor["at_age"], vendor["vendor_age"])
        at = result["at"]["registration_readings"]
        self.assertEqual((at["selected"], at["at_stat"], at["vendor_stat"]), ("at", 0, 1))
        self.assertEqual(result["at"]["error"], "not_registered")

    def test_dashboard_bler_schedules_only_stable_registered_nr(self):
        result = self.run_radio(r'''
let nr={health:{registered:1},radio_epoch:'test-boot::0',cfun:1,reg:{act:11},nr:{band:78}};
kick_radio_details(nr,89);
kick_radio_details({...nr,reg:{act:7}},120);
kick_radio_details({...nr,health:{registered:0}},120);
files[CONTROL_ACTIVE]='active';
kick_radio_details(nr,120);
delete files[CONTROL_ACTIVE];
let file='/tmp/lg6851f-radio-request.json';
files[file]=sprintf('%J',{status:'complete',radio_epoch:nr.radio_epoch,updated:time()-110});
kick_radio_details(nr,120);
let delayed=length(jobs);
files[file]=sprintf('%J',{status:'error',radio_epoch:nr.radio_epoch,updated:time()-31});
kick_radio_details(nr,120);
printf('%J',{delayed,jobs,commands});
''')
        self.assertEqual(result["delayed"], 0)
        self.assertEqual(result["commands"], [])
        self.assertEqual(result["jobs"], [
            "/usr/bin/lg6851f-radio-collect --auto 'test-boot::0' >/dev/null 2>&1 </dev/null &"
        ])

    def test_fresh_nr_pcc_can_start_bler_before_ecell_recovers(self):
        result = self.run_radio(r'''
let now=time();
remember_radio(fast_radio());
let scope=cell_context().scope;
let nr={serving:1,role:'pcc',rat:'nr',band:78,pci:17,arfcn:633984,dl_mcs:1,ul_mcs:15};
files[CACHE]=sprintf('%J',{radio_context:scope,ecell:[nr],ecell_ts:now-150});
let ca={radio_context:scope,ts:now-70,carriers:[nr]};
files[CA_CACHE]=sprintf('%J',ca);
let stale=build_cell();
files[CA_CACHE]=sprintf('%J',{...ca,radio_context:'other-radio',ts:now-7});
let other=build_cell();
files[CA_CACHE]=sprintf('%J',{...ca,ts:now-7});
let fresh=build_cell();
kick_radio_details(fresh,120);
printf('%J',{stale,other,fresh,jobs});
''', {"AT+CESQ": "+CESQ: 10,99,255,255,18,43,64,60,66", "AT+C5GREG?": "+C5GREG: 2,1"})
        self.assertIsNone(result['stale']['nr'])
        self.assertIsNone(result['other']['nr'])
        fresh = result['fresh']
        self.assertEqual(fresh['measurement']['state'], 'expired')
        self.assertEqual(fresh['neigh'], [])
        self.assertEqual((fresh['nr']['band'], fresh['nr']['arfcn'], fresh['nr']['pci']), (78, 633984, 17))
        self.assertTrue(fresh['nr']['serving'])
        self.assertEqual((fresh['ca']['carriers'][0]['dl_mcs'], fresh['ca']['carriers'][0]['ul_mcs']), (1, 15))
        self.assertEqual(result['jobs'], [
            f"/usr/bin/lg6851f-radio-collect --auto '{fresh['radio_epoch']}' >/dev/null 2>&1 </dev/null &"
        ])

    def test_nr_secondary_carrier_uses_its_own_ssb_receive_chain(self):
        result = self.run_radio(r'''
let raw=`get all info success!
pcc_type             = NR PCC
pcc_band             = 78
pcc_pci              = 17
pcc_arfcn            = 633984
pcc_dl_bandwidth     = 11
scc_type             = NR SCC 1"
scc_band             = 78
scc_pci              = 112
scc_arfcn            = 627264
scc_dl_bandwidth     = 11
Cmd Index=8
nr5g_sig_info: cc_type = NR PCC
nr5g_sig_info: ssb_rsrp_rx0 = -95 , ssb_rsrp_rx1 = -109 , ssb_rsrp_rx2 = -103 , ssb_rsrp_rx3 = -108
nr5g_sig_info: ssb_snr_rx0 = 23 , ssb_snr_rx1 = 11 , ssb_snr_rx2 = 14 , ssb_snr_rx3 = 10
nr5g_sig_info: cc_type = NR SCC 1
nr5g_sig_info: rssi_rx0 = -73 , rssi_rx1 = -78 , rssi_rx2 = -73 , rssi_rx3 = -78
nr5g_sig_info: trs_rsrp_rx0 = -101 , trs_rsrp_rx1 = -107 , trs_rsrp_rx2 = -104 , trs_rsrp_rx3 = -110
nr5g_sig_info: trs_snr_rx0 = 11 , trs_snr_rx1 = 9 , trs_snr_rx2 = 8 , trs_snr_rx3 = 6
nr5g_sig_info: ssb_rsrp_rx0 = -102 , ssb_rsrp_rx1 = -108 , ssb_rsrp_rx2 = -107 , ssb_rsrp_rx3 = -111
nr5g_sig_info: ssb_snr_rx0 = 4 , ssb_snr_rx1 = -2 , ssb_snr_rx2 = -1 , ssb_snr_rx3 = -1
Cmd Index=1`;
let ca={...parse_ca(raw),valid:1,age:1};
let neighbor={rat:'nr',pci:111,arfcn:627264,rsrp:-105,rsrq:-11.5,sinr:6.5};
let matching={...neighbor,pci:112};
let rows=current_cells(ca,[neighbor],null,null,{},false);
let exact=current_cells(ca,[matching],null,null,{},false);
let stale=current_cells({...ca,age:901},[neighbor],null,null,{},false);
let missing=parse_ca(replace(raw,'cc_type = NR SCC 1','cc_type = NR SCC 2'));
let duplicate=parse_ca(raw+'\nnr5g_sig_info: cc_type = NR SCC 1');
let otherRx=parse_ca(replace(raw,'ssb_rsrp_rx1 = -108','ssb_rsrp_rx1 = -100'));
let now=time(),previous={...ca,ts:now-300};
let retained=parse_ca(replace(raw,'cc_type = NR SCC 1','cc_type = NR SCC 2'));
retain_ca_signals(retained,previous,now);
let firstPaint=current_cells({...retained,valid:1,age:0},[neighbor],null,null,{},false);
let handover=parse_ca(replace(replace(raw,'cc_type = NR SCC 1','cc_type = NR SCC 2'),'scc_pci              = 112','scc_pci              = 113'));
retain_ca_signals(handover,previous,now);
printf('%J',{rows,exact,stale,missing,duplicate,otherRx,firstPaint,handover});
''')
        primary, secondary = result['rows']
        self.assertIsNone(primary['ssb_signal'])
        self.assertEqual((secondary['pci'], secondary['arfcn']), (112, 627264))
        self.assertEqual(secondary['rsrp'], -102)
        self.assertTrue(secondary['rsrp_from_ssb'])
        self.assertEqual(secondary['ssb_signal'], {'rx': 0, 'rsrp': -102, 'snr': 4, 'age': 1})
        self.assertIsNone(secondary['sinr'])
        self.assertIsNone(secondary['rsrq'])
        self.assertEqual((result['exact'][1]['rsrp'], result['exact'][1]['sinr']), (-105, 6.5))
        self.assertFalse(result['exact'][1]['rsrp_from_ssb'])
        self.assertIsNone(result['stale'][1]['ssb_signal'])
        self.assertIsNone(result['stale'][1]['rsrp'])
        for absent in ('missing', 'duplicate'):
            self.assertNotIn('ssb_signal', result[absent]['carriers'][1])
        self.assertEqual(result['otherRx']['carriers'][1]['ssb_signal'], {'rx': 1, 'rsrp': -100, 'snr': -2})
        self.assertEqual(result['firstPaint'][1]['rsrp'], -102)
        self.assertGreaterEqual(result['firstPaint'][1]['ssb_signal']['age'], 300)
        self.assertNotIn('ssb_signal', result['handover']['carriers'][1])

    def test_nr_secondary_serving_measurement_decodes_device_indices(self):
        result = self.run_radio(r'''
let ca_raw=`get all info success!
pcc_type             = NR PCC
pcc_band             = 78
pcc_pci              = 17
pcc_arfcn            = 633984
pcc_dl_bandwidth     = 11
scc_type             = NR SCC 1"
scc_band             = 78
scc_pci              = 112
scc_arfcn            = 627264
scc_dl_bandwidth     = 11`;
let nr_meas=`Cmd Index=27
cc_type        = NR PCC
serv_rsrp      = 61
serv_rsrq      = 65
ssb_snr_avg    = 17
ssb_rsrp_avg   = -101
serv_snr       = 93
cc_type        = NR SCC 1
serv_rsrp      = 55
serv_rsrq      = 63
ssb_snr_avg    = 1
ssb_rsrp_avg   = -106
serv_snr       = 58
Cmd Index=1`;
let raw=ca_raw+'\n'+nr_meas;
let parsed=parse_ca(raw,null,sig_decode);
let neighbor={rat:'nr',pci:113,arfcn:627264,rsrp:-103,rsrq:-11,sinr:10};
let rows=current_cells({...parsed,valid:1,age:1},[neighbor],null,null,{},false);
let invalid=replace(raw,'serv_rsrp      = 55','serv_rsrp      = 255');
invalid=replace(replace(invalid,'serv_rsrq      = 63','serv_rsrq      = 255'),'serv_snr       = 58','serv_snr       = 65535');
invalid=parse_ca(invalid,null,sig_decode);
let unavailable=current_cells({...invalid,valid:1,age:1},[],null,null,{},false);
let now=time(),cached=parse_ca(ca_raw,null,sig_decode);
retain_ca_signals(cached,{...parsed,ts:now-300},now);
let retained=current_cells({...cached,valid:1,age:0},[],null,null,{},false);
printf('%J',{rows,retained,unavailable});
''')
        primary, secondary = result['rows']
        self.assertIsNone(primary['rsrp'])
        self.assertEqual((secondary['pci'], secondary['arfcn']), (112, 627264))
        self.assertEqual((secondary['rsrp'], secondary['rsrq'], secondary['sinr']), (-101, -11.5, 6))
        self.assertFalse(secondary['rsrp_from_ssb'])
        self.assertEqual(secondary['ca_signal_ages'], {'rsrp': 1, 'rsrq': 1, 'sinr': 1})
        self.assertEqual(result['unavailable'][1]['rsrp'], -106)
        self.assertTrue(result['unavailable'][1]['rsrp_from_ssb'])
        self.assertIsNone(result['unavailable'][1]['sinr'])
        self.assertIsNone(result['unavailable'][1]['rsrq'])
        self.assertEqual(result['retained'][1]['sinr'], 6)
        self.assertGreaterEqual(result['retained'][1]['ca_signal_ages']['sinr'], 300)

    def test_bootstrap_prefills_only_bounded_same_session_bler(self):
        result = self.run_radio(r'''
let now=time(),epoch=cell_context().epoch;
let sample={sample_mono:monotonic(),boot_id:'test-boot',cell:{radio_epoch:epoch,cfun:1,reg:{act:11},health:{registered:1}}};
let report={boot_id:sample.boot_id,radio_epoch:epoch,bler_updated:now-301,
 parsed:{bler:{nr:{dl_raw:0,ul_raw:16}}},output:'raw modem response'};
let path='/tmp/lg6851f-modem-radio-details.json';
kick_sampler=()=>null;
files[PANEL]=sprintf('%J',sample);
files[path]=sprintf('%J',report);
let recent=methods.bootstrap.call().nr_bler;
files[path]=sprintf('%J',{...report,boot_id:'previous-boot'});
let otherBoot=methods.bootstrap.call().nr_bler;
files[path]=sprintf('%J',{...report,radio_epoch:'previous-session'});
let otherRadio=methods.bootstrap.call().nr_bler;
files[path]=sprintf('%J',{...report,bler_updated:now-901});
let expired=methods.bootstrap.call().nr_bler;
files[PANEL]=sprintf('%J',{...sample,cell:{...sample.cell,reg:{act:7}}});
files[path]=sprintf('%J',report);
let lte=methods.bootstrap.call().nr_bler;
printf('%J',{recent,otherBoot,otherRadio,expired,lte,commands});
''')
        self.assertEqual((result['recent']['dl_raw'], result['recent']['ul_raw']), (0, 16))
        self.assertGreaterEqual(result['recent']['age'], 301)
        self.assertEqual(set(result['recent']), {'radio_epoch', 'updated', 'age', 'dl_raw', 'ul_raw'})
        for state in ('otherBoot', 'otherRadio', 'expired', 'lte'):
            self.assertIsNone(result[state])
        self.assertEqual(result['commands'], [])

    def test_dashboard_tick_dispatches_the_bler_worker(self):
        result = self.run_radio(r'''
let now=120;
let nr={health:{registered:1},radio_epoch:'test-boot::0',cfun:1,reg:{act:11},nr:{band:78}};
monotonic=()=>now;
live_once=()=>({sample_mono:now});
dashboard_frame=()=>({cell:nr,status:{info:{wan:{up:1}}}});
kick_ca=()=>null;
kick_radio=()=>null;
files[WATCH]=''+now;
sampler_tick({traffic_interval:2},true);
let warming=length(jobs);
now+=2;
sampler_tick({traffic_interval:2},false);
now+=2;
sampler_tick({traffic_interval:2},false);
printf('%J',{warming,jobs,commands});
''')
        self.assertEqual(result["warming"], 0)
        self.assertEqual(result["commands"], [])
        self.assertEqual(result["jobs"], [
            "/usr/bin/lg6851f-radio-collect --auto 'test-boot::0' >/dev/null 2>&1 </dev/null &"
        ])

    def test_network_change_invalidates_vendor_and_dashboard_signal(self):
        result = self.run_radio(r'''
let t=time()-3;
files[STATE]=sprintf("RAT=5G\nREGISTRATION=HOME\nUPDATED=%d\nREGISTRATION_TS=%d\nSIGNAL_TS=%d\nRSRP=-96\n",time(),t,t);
let old={radio_context:radio_cache_scope(),ts:t,reg:1,signal_ts:t,signal_ok:1,
 family:'nr',sig:{rsrp:-96},response_ts:t,reg_ts:t};
files[FAST_CACHE]=sprintf('%J',old);
files[RADIO_GENERATION]=sprintf('%d:13',time()-1);
files[CONTROL_ACTIVE]='test transaction';
let switching=build_cell();
delete files[CONTROL_ACTIVE];
let empty=build_cell();
let prefill=build_cell(true), late=remember_radio(old);
printf('%J',{switching,empty,prefill,late});
''')
        self.assertEqual(result["switching"]["error"], "radio_switching")
        self.assertEqual(result["empty"]["health"]["registered"], 0)
        self.assertIsNone(result["empty"]["sig"]["rsrp"])
        self.assertIsNone(result["prefill"])
        self.assertIsNone(result["late"])

    def test_registered_lte_without_cesq_uses_recent_serving_measurement(self):
        result = self.run_radio(r'''
let t=time(), scope=cell_context().scope;
remember_radio(fast_radio());
let lte={serving:true,rat:'lte',band:3,pci:284,arfcn:1550,rsrp:-101,rsrq:-12,sinr:4};
files[CACHE]=sprintf('%J',{radio_context:scope,ecell:[lte],ecell_ts:t});
let current=build_cell();
files[CACHE]=sprintf('%J',{radio_context:scope,ecell:[lte],ecell_ts:t-46});
let expired=build_cell();
printf('%J',{current,expired});
''', {"AT+CESQ": "+CESQ: 99,99,255,255,255,255,255,255,255",
      "AT+CEREG?": "+CEREG: 2,1"})
        self.assertEqual(result["current"]["health"]["source"], "serving-cell")
        self.assertEqual(result["current"]["sig"]["rsrp"], -101)
        self.assertEqual(result["expired"]["health"]["registered"], 1)
        self.assertEqual(result["expired"]["health"]["signal_valid"], 0)
        self.assertIsNone(result["expired"]["sig"]["rsrp"])

    def test_lte_current_table_rejects_old_nr_carriers(self):
        result = self.run_radio(r'''
let now=time();
files[RADIO_GENERATION]=sprintf('%d:25',now-2);
files[NATIVE_MODE_CACHE]="The current nwomde:\nQL_NW_MODE_LTE\n";
mtimes[NATIVE_MODE_CACHE]=now-3;
let stale_mode=lte_only_mode();
let stale_epoch=cell_context().epoch;
mtimes[NATIVE_MODE_CACHE]=now;
let sample=remember_radio(fast_radio());
let lte={serving:true,rat:'lte',band:3,pci:284,arfcn:1550,rsrp:-97};
let nr={rat:'nr',band:78,pci:63,arfcn:633984};
let slow={radio_context:cell_context().scope,ecell:[lte,nr],ecell_ts:now};
files[CA_CACHE]=sprintf('%J',{radio_context:slow.radio_context,ts:now,
 carriers:[{...lte,role:'pcc'},{...nr,role:'scc'}]});
let waiting=build_cell();
files[CACHE]=sprintf('%J',slow);
let current=build_cell();
printf('%J',{stale_mode,stale_epoch,commands,sample,waiting,current});
''', {"AT+CESQ": "+CESQ: 10,99,255,255,18,43,64,60,66",
      "AT+CEREG?": "+CEREG: 2,1"})
        self.assertFalse(result["stale_mode"])
        self.assertEqual(result["commands"], ["AT+CESQ", "AT+CEREG?"])
        self.assertEqual(result["sample"]["family"], "lte")
        self.assertNotEqual(result["waiting"]["radio_epoch"], result["stale_epoch"])
        self.assertEqual(result["waiting"]["current_cells"], [])
        self.assertEqual([(r["rat"], r["pci"], r["arfcn"]) for r in result["current"]["current_cells"]],
                         [("lte", 284, 1550)])
        self.assertTrue(any(r["rat"] == "nr" for r in result["current"]["neigh"]))

    def test_auto_ecell_lte_metrics_survive_a_missing_cesq_snapshot(self):
        result = self.run_radio(r'''
let now=time();
files[NATIVE_MODE_CACHE]="The current nwomde:\nQL_NW_MODE_WCDMA_LTE_NR5G\n";
files[STATE]="RAT=5G\n";
let slow={radio_context:cell_context().scope};
let rawone='7,01,01,460,11,284,43,65,255,255,,46,255,,1550';
let rawtwo='7,FF,FF,,,155,35,62,255,255,,255,255,,2452';
let nr='11,01,01,460,11,63,55,65,255,255,,82,255,,633984';
let measured=parse_ecell('+ECELL: 2,'+rawone+','+rawtwo);
remember_ecell(slow,measured,now);
files[CACHE]=sprintf('%J',slow);
// The status daemon's LTE RAT arrives later. The observed cell has not changed.
files[STATE]="RAT=4G\n";
let cell=build_cell();
printf('%J',{cell, truncated:parse_ecell('+ECELL: 2,'+rawone),
 nr:parse_ecell('+ECELL: 1,'+nr)[0],
 bands: map([0,2399,2400,2452,2649,2650],x=>band_of(x,7))});
''')
        self.assertIsNone(result["truncated"])
        self.assertEqual(result["bands"], [1, None, 5, 5, 5, None])
        self.assertEqual([result["nr"][k] for k in ("band", "rsrp", "rsrq", "sinr")],
                         ["78", -101, -10.5, 18])
        cell = result["cell"]
        self.assertEqual(cell["health"]["signal_valid"], 0)
        self.assertEqual([(c["band"], c["rsrp"], c["rsrq"], c["sinr"]) for c in cell["current_cells"]],
                         [(3, -97, -10.5, 0)])
        self.assertEqual([(c["band"], c["rsrp"], c["rsrq"], c["sinr"]) for c in cell["neigh"] if not c["serving"]],
                         [(5, -105, -12, None)])

    def test_ecell_decodes_extended_lte_records_without_shifting_neighbors(self):
        result = self.run_radio(r'''
let lte='7,01,01,460,11,284,43,65,255,255,,46,255,,1,1550';
let neighbor='13,FF,FF,,,155,35,62,255,255,,255,255,,2452';
let unsupported='13,FF,FF,,,156,34,62,255,255,,255,255,,633984';
printf('%J',{mixed:parse_ecell('+ECELL: 3,'+lte+','+neighbor+','+unsupported),
 all_extended:parse_ecell('+ECELL: 2,'+lte+','+replace(neighbor,/,2452$/,',1,2452')),
 truncated:parse_ecell('+ECELL: 3,'+lte+','+neighbor)});
''')
        self.assertIsNone(result["truncated"])
        for response in ("mixed", "all_extended"):
            self.assertEqual(
                [(row["rat"], row["band"], row["pci"]) for row in result[response]],
                [("lte", 3, 284), ("lte", 5, 155)],
            )

    def test_lte_neighbor_refresh_publishes_native_measurements(self):
        result = self.run_radio(r'''
let now=time(), modes=['QL_NW_MODE_LTE','QL_NW_MODE_WCDMA_LTE_NR5G'];
let views=[];
for(let mode in modes){
 files[NATIVE_MODE_CACHE]='The current nwomde:\n'+mode+'\n';
 let scope=cell_context().scope;
 let snapshot={radio_context:scope,slow_ts:now-1,ecell:[{serving:true,rat:'lte'}]};
 let first=lte_neighbors_due(snapshot,now);
 let recent_attempt=lte_neighbors_due({...snapshot,ecell_attempt_ts:now-19},now);
 files[CACHE]=sprintf('%J',snapshot);
 kick_radio({at_interval:25,at_slow_interval:60},true);
 delete files[LOCK];
 collect_cells(snapshot,scope);
 let current=build_cell();
 let fresh=lte_neighbors_due(snapshot,now+21);
 let due=lte_neighbors_due(snapshot,snapshot.ecell_ts+60);
 let sampled_before_expiry=lte_neighbors_due(snapshot,snapshot.ecell_ts+99);
 let retry_limited=lte_neighbors_due({...snapshot,ecell_attempt_ts:snapshot.ecell_ts+95},snapshot.ecell_ts+99);
 let expired=lte_neighbors_due(snapshot,now+130);
 push(views,{first,recent_attempt,fresh,due,sampled_before_expiry,retry_limited,expired,current,slow_ts:snapshot.slow_ts,now});
}
printf('%J',{views,commands,jobs});
''', {"AT+ECELL": "+ECELL: 4," + ",".join([
            "7,01,01,460,11,142,44,15,255,255,,14,255,,1750",
            "7,FF,FF,,,142,40,26,255,255,,9,255,,100",
            "7,FF,FF,,,143,37,0,255,255,,14,255,,1750",
            "7,FF,FF,,,144,30,6,255,255,,9,255,,1750",
        ])})
        self.assertEqual(result["commands"], ["AT+ECELL", "AT+ECELL"])
        self.assertEqual(len(result["jobs"]), 2)
        self.assertTrue(all(" collect cells " in job for job in result["jobs"]))
        for view in result["views"]:
            self.assertTrue(view["first"])
            self.assertFalse(view["recent_attempt"])
            self.assertFalse(view["fresh"])
            self.assertTrue(view["due"])
            self.assertTrue(view["sampled_before_expiry"])
            self.assertFalse(view["retry_limited"])
            self.assertTrue(view["expired"])
            self.assertEqual(view["slow_ts"], view["now"] - 1)
            self.assertEqual([row["pci"] for row in view["current"]["current_cells"]], [142])
            neighbors = [row for row in view["current"]["neigh"] if not row["serving"]]
            self.assertEqual([(r["band"], r["arfcn"], r["pci"]) for r in neighbors[:2]],
                             [(1, 100, 142), (3, 1750, 143)])

    def test_neighbor_history_survives_lte_band_lock_but_not_sim_or_boot_change(self):
        result = self.run_radio(r'''
let now=time(), bands='AT+ECELL';
files[STATE]="ICCID=test-sim";
files[NATIVE_MODE_CACHE]="The current nwomde:\nQL_NW_MODE_LTE\n";
let scope=cell_context().scope;
let original={radio_context:scope};
collect_cells(original,scope);
let before=load_lte_history(lte_history_scope());
files[RADIO_GENERATION]=now+':new-band-lock';
scope=cell_context().scope;
replies[bands]='+ECELL: 1,7,01,01,460,11,142,44,15,255,255,,14,255,,100';
collect_cells({radio_context:scope},scope);
let locked=build_cell(), history=load_lte_history(lte_history_scope());
remember_lte_neighbors([{serving:false,rat:'lte',band:3,arfcn:1750,pci:143,rsrp:-98}],now+121);
let updated=load_lte_history(lte_history_scope());
files[STATE]="ICCID=other-sim";
let replaced=load_lte_history(lte_history_scope());
files[STATE]="ICCID=test-sim";
files['/proc/sys/kernel/random/boot_id']='restarted';
let rebooted=load_lte_history(lte_history_scope());
printf('%J',{before,locked,history,updated,replaced,rebooted});
''', {"AT+ECELL": "+ECELL: 3," + ",".join([
            "7,01,01,460,11,142,44,15,255,255,,14,255,,1750",
            "7,FF,FF,,,142,40,26,255,255,,9,255,,100",
            "7,FF,FF,,,143,37,0,255,255,,14,255,,1750",
        ])})
        self.assertEqual([r["arfcn"] for r in result["locked"]["current_cells"]], [100])
        self.assertEqual([r["arfcn"] for r in result["locked"]["neigh"]], [100])
        self.assertEqual(result["history"], result["before"])
        self.assertEqual([(r["arfcn"], r["pci"], r["rsrp"]) for r in result["updated"]],
                         [(1750, 143, -98), (100, 142, -100)])
        self.assertEqual(result["replaced"], [])
        self.assertEqual(result["rebooted"], [])

    def test_lte_serving_only_retains_neighbors_only_for_same_cell_and_time_limit(self):
        result = self.run_radio(r'''
let now=time(), scope=cell_context().scope;
let lte={rat:'lte',serving:true,band:3,pci:284,arfcn:1550,plmn:'46011',rsrp:-97};
let neighbor={rat:'lte',serving:false,band:5,pci:155,arfcn:2452,rsrp:-104};
let slow={radio_context:scope};
remember_ecell(slow,[lte,neighbor],now-119);
remember_ecell(slow,[lte],now);
files[CACHE]=sprintf('%J',slow);
let retained=build_cell();
remember_ecell(slow,[lte],now+2);
let expired=slow.ecell;
remember_ecell(slow,[lte,neighbor],now);
remember_ecell(slow,[{...lte,pci:285}],now+1);
printf('%J',{retained,expired,changed:slow.ecell});
''')
        neighbor = result["retained"]["neigh"][1]
        self.assertTrue(neighbor["retained"])
        self.assertEqual(neighbor["rsrp"], -104)
        self.assertEqual(len(result["expired"]), 1)
        self.assertEqual([c["pci"] for c in result["changed"]], [285])

    def test_current_lte_cell_fills_missing_metrics_only_from_serving_signal(self):
        result = self.run_radio(r'''
let now=time(), scope=cell_context().scope;
remember_radio(fast_radio());
let lte={rat:'lte',serving:true,band:3,pci:284,arfcn:1550,rsrp:null,rsrq:null,sinr:null};
let other={rat:'lte',serving:false,band:5,pci:155,arfcn:2452,rsrp:null,rsrq:null,sinr:null};
files[CACHE]=sprintf('%J',{radio_context:scope,ecell:[lte,other],ecell_ts:now});
printf('%J',build_cell());
''', {"AT+CESQ": "+CESQ: 10,99,255,255,18,43,255,255,255",
      "AT+CEREG?": "+CEREG: 2,1"})
        self.assertEqual(result["current_cells"][0]["rsrp"], -97)
        self.assertEqual(result["current_cells"][0]["rsrq"], -10.5)
        self.assertIsNone(result["neigh"][1]["rsrp"])

    def test_auto_mode_tracks_observed_lte_and_nr_without_waiting_for_vendor_rat(self):
        result = self.run_radio(r'''
let now=time();
files[NATIVE_MODE_CACHE]="The current nwomde:\nQL_NW_MODE_WCDMA_LTE_NR5G\n";
files[STATE]="ICCID=test-sim\nRAT=5G\n";
let sample=remember_radio(fast_radio());
let auto_lte_scope=cell_context().scope;
let lte={rat:'lte',serving:true,band:3,pci:284,arfcn:1550,plmn:'46011',rsrp:-97};
let neighbor={rat:'lte',serving:false,band:5,pci:155,arfcn:2452,rsrp:-104};
let slow={radio_context:auto_lte_scope};
remember_ecell(slow,[lte,neighbor],now-15);
remember_ecell(slow,[lte],now);
let lte_snapshot=sprintf('%J',slow);
files[CACHE]=lte_snapshot;
files[CA_CACHE]=sprintf('%J',{radio_context:auto_lte_scope,ts:now,carriers:[{...lte,role:'pcc'}]});
let before=build_cell();
files[STATE]="ICCID=test-sim\nRAT=4G\n";
let lte_observed=build_cell();
replies['AT+CESQ']='+CESQ: 10,99,255,255,18,43,64,60,66';
remember_radio(fast_radio());
let nr_wait=build_cell();
let nr={rat:'nr',serving:true,band:78,pci:63,arfcn:633984,plmn:'46011',rsrp:-96};
slow={radio_context:cell_context().scope};
remember_ecell(slow,[nr],now);
files[CACHE]=sprintf('%J',slow);
let nr_observed=build_cell();
replies['AT+CESQ']='+CESQ: 10,99,255,255,18,43,255,255,255';
remember_radio(fast_radio());
files[CACHE]=lte_snapshot;
printf('%J',{sample,before,lte_observed,nr_wait,nr_observed,lte_return:build_cell()});
''', {"AT+CESQ": "+CESQ: 10,99,255,255,18,43,255,255,255",
      "AT+CEREG?": "+CEREG: 2,1", "AT+C5GREG?": "+C5GREG: 2,1"})
        self.assertEqual(result["sample"]["family"], "lte")
        cell = result["lte_observed"]
        self.assertEqual(cell["radio_epoch"], result["before"]["radio_epoch"])
        self.assertEqual([r["band"] for r in cell["current_cells"]], [3])
        self.assertEqual([(r["band"], r["rsrp"], r["retained"]) for r in cell["neigh"] if not r["serving"]],
                         [(5, -104, True)])
        self.assertNotEqual(result["nr_wait"]["radio_epoch"], cell["radio_epoch"])
        self.assertEqual(result["nr_wait"]["current_cells"], [])
        self.assertEqual(result["nr_wait"]["neigh"], [])
        self.assertEqual([r["band"] for r in result["nr_observed"]["current_cells"]], [78])
        self.assertEqual(result["lte_return"]["reg"]["act"], 7)
        self.assertNotEqual(result["lte_return"]["radio_epoch"], cell["radio_epoch"])
        self.assertEqual(result["lte_return"]["current_cells"], [])


if __name__ == "__main__":
    unittest.main()
