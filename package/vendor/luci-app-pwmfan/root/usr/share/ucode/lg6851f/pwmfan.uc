'use strict';

import { glob, readfile, writefile } from 'fs';

export const SAFE_LEVELS = [ 115, 180, 220 ];
export const MANUAL = '/tmp/lg6851f-fan-control.manual';
export const STATE = '/tmp/lg6851f-fan-control.state';
const RECALIBRATE = '/tmp/lg6851f-fan-control.recalibrate';

export function supported_board() {
	let board = readfile('/tmp/sysinfo/board_name');
	return board != null && index(['fiberhome,lg6851f', 'fiberhome_lg6851f'], trim(board)) >= 0;
}

export function fan_paths() {
	let result = [];

	for (let path in glob('/sys/class/hwmon/hwmon*')) {
		let name = readfile(path + '/name');
		if (name != null && trim(name) == 'pwmfan' && readfile(path + '/pwm1') != null)
			push(result, path);
	}

	return result;
}

/* Accept the current direct-polarity levels. Obsolete cached pages are mapped
 * to the new, verified quiet manual level. */
function normalize_level(value) {
	if (value == 115 || value == 180 || value == 220)
		return value;

	/* Obsolete cached pages used unsafe low values.  Keep those requests from
	 * stopping a direct-polarity fan until the browser reloads current assets. */
	if (value == 20 || value == 40 || value == 60 || value == 80 || value == 100 || value == 125)
		return 115;

	return null;
}

export function set_pwm(requested) {
	if (!supported_board()) return { success: false, error: 'Unsupported board' };
	const value = normalize_level(requested);
	if (value == null) return { success: false, error: 'Unsafe PWM value' };
	if (!length(fan_paths())) return { success: false, error: 'PWM fan not found' };
	if (!writefile(MANUAL, `${value}\n`))
		return { success: false, error: 'Unable to hold manual PWM value' };
	return { success: true };
}

export function cycle_pwm() {
	const current = readfile(MANUAL);
	const idx = index(SAFE_LEVELS, current == null ? null : +trim(current));
	return set_pwm(SAFE_LEVELS[(idx + 1) % length(SAFE_LEVELS)]);
}

export function restore_auto() {
	if (!supported_board()) return { success: false, error: 'Unsupported board' };
	// A newline releases the manual override while allowing a successful write to be verified.
	if (!writefile(MANUAL, '\n'))
		return { success: false, error: 'Unable to restart automatic fan detection' };
	const controller = readfile(STATE);
	if (controller != null &&
	    (index(controller, 'status=stalled') >= 0 || index(controller, 'status=fallback') >= 0) &&
	    !writefile(RECALIBRATE, '1\n'))
		return { success: false, error: 'Unable to restart automatic fan detection' };
	return { success: true };
}
