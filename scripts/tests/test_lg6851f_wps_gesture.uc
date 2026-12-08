import { gestures, INTERVAL_MS } from 'lg6851f.wps-gesture';

let actions = [];
let delay = null;
const state = gestures(ms => delay = ms, gesture => push(actions, gesture));

function check(expected) {
	if (sprintf('%J', actions) != sprintf('%J', expected))
		die(`Expected ${sprintf('%J', expected)}, got ${sprintf('%J', actions)}\n`);
	actions = [];
}

function tap() {
	state.event('pressed', 0);
	state.event('released', 0);
}

for (let count = 1; count <= 5; count++) {
	for (let n = 0; n < count; n++) tap();
	check([]);
	if (delay != INTERVAL_MS) die('Short presses did not arm the sequence window\n');
	state.finish();
	check([`press${count}`]);
}

for (let n = 0; n < 6; n++) tap();
state.finish();
check([]);

state.event('released', 3);
state.finish();
check([]);

tap();
state.event('pressed', 0);
state.finish();
check([]);
state.event('released', 3);
state.finish();
check(['hold']);

tap();
state.reset();
state.finish();
check([]);
print('WPS gesture sequences passed\n');
