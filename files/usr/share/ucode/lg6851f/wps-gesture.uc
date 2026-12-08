'use strict';

export const MAX_PRESSES = 5;
export const HOLD_SECONDS = 3;
export const INTERVAL_MS = 650;

export function gestures(arm, dispatch) {
	let pressed = false;
	let clicks = 0;

	return {
		reset: function() {
			pressed = false;
			clicks = 0;
		},
		event: function(action, seconds) {
			if (action == 'pressed') {
				pressed = true;
				return;
			}
			if (action != 'released' || !pressed)
				return;

			pressed = false;
			if (seconds >= HOLD_SECONDS) {
				clicks = 0;
				dispatch('hold');
				return;
			}
			// Overflow invalidates the sequence and never fires the five-press action.
			if (clicks <= MAX_PRESSES)
				clicks++;
			arm(INTERVAL_MS);
		},
		finish: function() {
			if (pressed)
				return;
			let count = clicks;
			clicks = 0;
			if (count && count <= MAX_PRESSES)
				dispatch(`press${count}`);
		}
	};
}
