#!/usr/bin/ucode

import * as ubus from 'ubus';
import * as uci from 'uci';
import * as uloop from 'uloop';
import { gestures } from 'lg6851f.wps-gesture';

const CONFIG = 'lg6851f_wps_shortcuts';
const COMMAND = '/usr/libexec/lg6851f-wps-action.uc';

uloop.init();
const bus = ubus.connect(null, 2);
if (!bus) die('WPS shortcuts: ubus is unavailable\n');

let job = null;
function run(gesture) {
	let cfg = uci.cursor().get_all(CONFIG, 'main');
	let action = cfg?.[gesture];
	if (cfg?.enabled != '1' || !action || action == 'none')
		return;
	if (job) {
		warn(`WPS shortcuts: ignoring ${gesture} while an action is running\n`);
		return;
	}
	job = uloop.process('/usr/bin/ucode', [COMMAND, action, cfg.clash_group || ''], {
		PATH: '/usr/sbin:/usr/bin:/sbin:/bin'
	}, function(code) {
		job = null;
		if (code)
			warn(`WPS shortcuts: ${gesture} action failed (${code})\n`);
	});
	if (!job)
		warn('WPS shortcuts: failed to start the action\n');
}

let timer;
const state = gestures(ms => timer.set(ms), run);
timer = uloop.timer(-1, () => state.finish());
const object = bus.publish('lg6851f.wps-shortcuts', {
	event: {
		args: { action: '', seconds: 0 },
		call: function(req) {
			if (uci.cursor().get(CONFIG, 'main', 'enabled') != '1')
				state.reset();
			else if (type(req.args?.seconds) == 'int' && req.args.seconds >= 0)
				state.event(req.args.action, req.args.seconds);
			return {};
		}
	}
});
if (!object) die('WPS shortcuts: could not register the button handler: ' + ubus.error() + '\n');
uloop.run();
