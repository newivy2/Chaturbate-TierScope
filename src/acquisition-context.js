import { acquisitionContextIsCurrent } from './acquisition-state.js';
import { getStorageKey } from './record-validation.js';
import { runtime } from './runtime.js';
import { getModelName } from './utils.js';

// The address can change before the navigation poll. During reinitialization
// the address is already current but no recording owns the new room yet.
export function isRoomSessionCurrent(room = getModelName()) {
    return location.href === runtime.lastUrl && room !== 'unknown' && runtime.activeSessionStorageKey === getStorageKey(room);
}

export function isAcquisitionCurrent(context) {
    return acquisitionContextIsCurrent(context, location.href) && isRoomSessionCurrent(context.room);
}

