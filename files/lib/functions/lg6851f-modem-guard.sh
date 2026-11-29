#!/bin/sh

# Share the watchdog's directory lock and preserve recovery-before-MIPC order.
lg6851f_recovery_enter() {
	mkdir "$RECOVERY_LOCK" 2>/dev/null
}

lg6851f_recovery_leave() {
	rmdir "$RECOVERY_LOCK" 2>/dev/null || :
}
