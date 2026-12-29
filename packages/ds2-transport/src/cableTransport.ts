/**
 * Puts a cable from @tsunagi/vehicle-link behind the contract `Ds2Link` calls.
 *
 * The cable does not know DS2, so the line settings of DS2 are here.
 */
import type { Ds2ByteTransport, LinkTiming } from '@tsunagi/ds2-core';
import type { CablePort, LineSettings } from '@tsunagi/vehicle-link';

/**
 * DS2 uses even parity. With 8N1 every byte that has an even number of set bits is a framing error,
 * and that includes the first byte of every answer. DTR and RTS stay low, as they were in the reads
 * on record.
 */
export const DS2_LINE: LineSettings = {
    baudRate: 9600,
    dataBits: 8,
    parity: 'even',
    stopBits: 1,
    dtr: false,
    rts: false,
};

export class CableTransport implements Ds2ByteTransport {
    constructor(private readonly cable: CablePort) {}

    open(): Promise<void> { return this.cable.connect(); }
    close(): Promise<void> { return this.cable.disconnect(); }
    write(bytes: Uint8Array): Promise<void> { return this.cable.send(bytes); }
    readExact(length: number, timeoutMs: number): Promise<Uint8Array> { return this.cable.take(length, timeoutMs); }
    purge(): void { this.cable.discard(); }
    bufferedLength(): number { return this.cable.queued; }
    hasReadError(): boolean { return this.cable.fault !== null; }
    peekReadError(): Error | null { return this.cable.fault; }
    recoverRead(settleMs?: number): Promise<void> { return this.cable.resume(settleMs); }

    setTiming(timing: LinkTiming | null): void {
        this.cable.observe(timing && {
            arrived: (at) => timing.rx(at),
            sendStarted: (at) => timing.writeStart(at),
            sendFinished: (at) => timing.writeEnd(at),
            waitStarted: (at) => timing.parkStart(at),
            waitFinished: (at) => timing.parkEnd(at),
        });
    }
}
