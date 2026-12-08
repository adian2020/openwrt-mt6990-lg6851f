#!/usr/bin/ucode

import * as fs from 'fs';
import * as ubus from 'ubus';
import * as uci from 'uci';

const FAN_LEVELS = { fan_quiet: 115, fan_standard: 180, fan_strong: 220 };

function fan(action) {
	const bus = ubus.connect(null, 3);
	if (!bus) return false;
	if (action == 'fan_auto')
		return bus.call('luci.pwmfan', 'restore_auto', {})?.success === true;

	let pwm = FAN_LEVELS[action];
	if (action == 'fan_cycle') {
		const levels = values(FAN_LEVELS);
		const state = bus.call('luci.pwmfan', 'get_status', {});
		if (!state?.available) return false;
		pwm = levels[(index(levels, state.manual_pwm) + 1) % length(levels)];
	}
	return bus.call('luci.pwmfan', 'set_pwm', { value: pwm })?.success === true;
}

function openclash_service(enable) {
	const service = '/etc/init.d/openclash';
	const config = uci.cursor();
	if (!fs.access(service, 'x') || !config.get('openclash', 'config'))
		return false;
	const expected = enable ? '1' : '0';
	if (config.get('openclash', 'config', 'enable') != expected &&
	    (!config.set('openclash', 'config', 'enable', expected) || !config.commit('openclash')))
		return false;
	return system([service, enable ? 'start' : 'stop'], 45000) == 0;
}

function encode_path(value) {
	let result = '';
	for (let i = 0; i < length(value); i++) {
		const byte = substr(value, i, 1);
		result += match(byte, /^[A-Za-z0-9._~-]$/) ? byte : sprintf('%%%02X', ord(value, i));
	}
	return result;
}

function switch_proxy(request, group) {
	const proxies = request('/proxies')?.proxies;
	const selector = proxies?.[group];
	if (selector?.type != 'Selector' || type(selector.all) != 'array')
		return false;
	const options = selector.all;
	const current = index(options, selector.now);
	for (let step = 1; step <= length(options); step++) {
		const name = options[(current + step) % length(options)];
		const option = proxies[name];
		if (!option || name == selector.now || type(option.all) == 'array' ||
		    match(lc(option.type || ''), /^(direct|reject|rejectdrop|compatible|pass|dns)$/))
			continue;
		const path = '/proxies/' + encode_path(group);
		return request(path, { name }) === true && request(path)?.now == name;
	}
	return false;
}

function openclash_next(group) {
	const config = uci.cursor();
	const port = config.get('openclash', 'config', 'cn_port');
	const secret = config.get('openclash', 'config', 'dashboard_password') || '';
	if (!group || !port || !match(port, /^[0-9]{1,5}$/) || +port < 1 || +port > 65535 ||
	    match(secret, /[[:cntrl:]]/))
		return false;

	const dir = fs.mkdtemp('/tmp/lg6851f-wps-clash.XXXXXX');
	if (!dir) return false;
	const headers = dir + '/headers';
	const response = dir + '/response';
	function request(path, data) {
		const args = ['/usr/bin/curl', '--disable', '--noproxy', '*', '--fail', '--silent',
		              '--connect-timeout', '2', '--max-time', '5', '--max-filesize', '4194304', '-o', response];
		if (secret) push(args, '-H', '@' + headers);
		if (data)
			push(args, '-X', 'PUT', '-H', 'Content-Type: application/json', '--data-binary', sprintf('%J', data));
		push(args, '--', `http://127.0.0.1:${port}${path}`);
		if (system(args, 6000) != 0) return null;
		return data ? true : json(fs.readfile(response) || '{}');
	}

	let success = false;
	try {
		if (!secret || fs.writefile(headers, `Authorization: Bearer ${secret}\n`))
			success = switch_proxy(request, group);
	} catch (e) {
		// An unavailable controller or invalid JSON cannot trigger a switch.
	}
	fs.unlink(headers);
	fs.unlink(response);
	fs.rmdir(dir);
	return success;
}

function run(action, group) {
	switch (action) {
	case 'wps':
		return system(['/usr/bin/env', 'ACTION=released', 'SEEN=0', '/etc/rc.wps/40-wps_ap'], 6000) == 0;
	case 'openclash_on': return openclash_service(true);
	case 'openclash_off': return openclash_service(false);
	case 'openclash_next': return openclash_next(group);
	case 'reboot': return system(['/sbin/reboot'], 10000) == 0;
	case 'fan_auto':
	case 'fan_cycle':
	case 'fan_quiet':
	case 'fan_standard':
	case 'fan_strong': return fan(action);
	default: return false;
	}
}

exit(run(ARGV[0], ARGV[1]) ? 0 : 1);
