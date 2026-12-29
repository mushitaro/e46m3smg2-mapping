'use client';

import { useEffect, useRef } from 'react';

import type { GateState } from '@/lib/owner-sync';
import { syncOwnDevices } from '@/lib/material/ownDevices';

/**
 * Brings the account's definitions to this device once per page, when the gate says who is signed in.
 * `onSettled` runs after it, so an image already open is decoded without a reload.
 */
export function useOwnXdf(gate: GateState, onSettled: () => void): void {
    const done = useRef(false);
    const settled = useRef(onSettled);
    useEffect(() => { settled.current = onSettled; }, [onSettled]);

    useEffect(() => {
        if (gate !== 'active' || done.current) return;
        done.current = true;
        void syncOwnDevices().then(result => {
            // Asked again on the next sign-in answer; the copy already here goes on working.
            if (result === 'unreachable') done.current = false;
            settled.current();
        });
    }, [gate]);
}
