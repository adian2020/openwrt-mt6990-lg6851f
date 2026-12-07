// SPDX-License-Identifier: GPL-2.0-only
import { readfile } from 'fs';

// A bulk read avoids querying the MT6990 modem once per sysfs byte counter.
export function read_counters(device, root) {
    if (type(device) != 'string' || !match(device, /^[A-Za-z0-9_.:-]{1,15}$/) ||
        device == '.' || device == '..') return null;
    for (let line in split(readfile((root ?? '') + '/proc/net/dev') ?? '', '\n')) {
        let row = match(line, /^\s*(\S+):\s+([0-9].*)$/);
        if (!row || row[1] != device) continue;
        let fields = split(trim(row[2]), /\s+/);
        if (length(fields) >= 16 && match(fields[0], /^[0-9]+$/) && match(fields[8], /^[0-9]+$/))
            return { rx: int(fields[0]), tx: int(fields[8]) };
    }
    return null;
};
