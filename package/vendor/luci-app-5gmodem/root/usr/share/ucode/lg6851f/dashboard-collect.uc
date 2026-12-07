'use strict';
import { popen, readfile, glob } from 'fs';
import { cursor } from 'uci';
import * as dashboard from 'lg6851f.dashboard';
let deadline=0;
function quote(value){return "'"+replace(''+value,"'","'\\''")+"'";}
function capture(argv){
 if(time()>=deadline)return {code:124,output:''};
 let pipe=popen('/usr/bin/timeout 2 '+join(' ',map(argv,quote))+' 2>/dev/null','r');
 let output=pipe?.read?.('all')||'', code=pipe?.close?.();
 return {output,code:code ?? 5};
}
function read_json_command(argv){let r=capture(argv);try{return r.code==0?json(r.output):null;}catch(e){return null;}}
function network_state(){return read_json_command(['/bin/ubus','call','network.interface.modem5g','status']);}
function apn_values(){let u=cursor();u.load('network');let v=u.get_all('network','modem5g')||{};return {apn:v.apn||'',proto:v.proto,mtu:+(v.mtu||1500),password_set:!!v.password,data_roaming:v.dataroaming=='1'};}
export function parse_info(text){
 let channel=match(text,/Channel:\s*([0-9]+)/),frequency=match(text,/\(([0-9.]+) GHz\)/),power=match(text,/Tx-Power:\s*(-?[0-9.]+) dBm/);
 let mode=match(text,/HT Mode:\s*([^\r\n]+)/);
 return {channel:channel?+channel[1]:null,frequency:frequency?+frequency[1]*1000:null,txpower:power?+power[1]:null,width:mode?trim(mode[1]):null};
}
export function collect(publish) {
	deadline=time()+18;
	let data = dashboard.snapshot();
	let previous=null;try{previous=json(readfile('/tmp/lg6851f-dashboard-v2.json')||'null');}catch(e){}
	if(previous?.boot_id!=trim(readfile('/proc/sys/kernel/random/boot_id')||''))previous=null;
	for(let k in ['network','lan','wireless','storage','ipv6_global'])if(previous?.[k]!=null)data[k]=previous[k];
	publish(data, "system");
	let current_network=network_state();if(current_network!=null)data.network=current_network;
	data.ipv6_global = dashboard.global_ipv6(data.network);
	data.apn = apn_values();
	if(data.network?.up && data.network?.data?.apn != null)data.apn.apn=data.network.data.apn;
	let current_lan=read_json_command([ '/bin/ubus', 'call', 'network.interface.lan', 'status' ]);if(current_lan!=null)data.lan=current_lan;
	let wireless = read_json_command([ '/bin/ubus', 'call', 'network.wireless', 'status' ]);
	publish(data, "network");
	let next_wireless=[];
	for (let radio, entry in wireless || {}) {
		for (let iface in entry.interfaces || []) {
			if (length(next_wireless) >= 8) break;
			let dev = iface.ifname;
			if (!dev || !match(dev, /^[A-Za-z0-9_.:-]{1,15}$/)) continue;
			// Do not call rpcd's own iwinfo object from its request path.
			let raw_info=capture(['/usr/bin/iwinfo',dev,'info']);
			let info=raw_info.code==0?parse_info(raw_info.output):null;
			let old=filter(previous?.wireless||[],w=>w.device==dev)[0];
			push(next_wireless, { radio, device: dev, up: entry.up, ssid: iface.config?.ssid || info?.ssid,
				channel: info?.channel ?? old?.channel, frequency: info?.frequency ?? old?.frequency, txpower: info?.txpower ?? old?.txpower,
				width: info?.width ?? old?.width,
				country: info?.country || entry.config?.country, encryption: iface.config?.encryption,
				hidden: !!+iface.config?.hidden, information_available: info != null });
		}
	}
	if(wireless!=null){data.wireless=next_wireless;data.wireless_updated=time();}
	data.wireless_error=wireless==null;
	publish(data, "wireless");
	let storage = capture([ '/bin/df', '-Pk', '/overlay' ], 5);
	let rows = split(trim(storage.output), '\n');
	let columns = split(trim(rows[length(rows) - 1] || ''), /\s+/);
	if(storage.code == 0 && length(columns) >= 6)data.storage = {
		device: columns[0], total: +columns[1] * 1024, used: +columns[2] * 1024,
		available: +columns[3] * 1024, percent: +replace(columns[4], '%', ''), mount: '/overlay'
	};
	data.usb = map(glob('/sys/class/udc/*') || [], path => ({ controller: replace(path, /^.*\//, ''), state: trim(readfile(path + '/state') || '') }));
	data.cache_age = data.modem.updated == null ? null : time() - data.modem.updated;
	data.cached_modem_stale = data.cache_age == null || data.cache_age < 0 || data.cache_age > 180;
	publish(data, "complete");
	return data;
}
