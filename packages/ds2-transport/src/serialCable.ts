/** The desktop's Web Serial route: ds2-core's transport, which cannot be edited here, plus one answer. */

import { WebSerialTransport } from '@tsunagi/ds2-core';

import { CableGoneError } from './bufferedByteTransport';

/**
 * Says at once that the cable left.
 *
 * ds2-core recovers a read stream that ended by giving the line 400, 800 and 1,200 ms of silence. That is
 * right for a break. A stream that ended because the cable was pulled has no line to wait for.
 */
export class SerialCable extends WebSerialTransport {
    override async recoverRead(settleMs?: number): Promise<void> {
        if (this.peekReadError()?.name === 'NetworkError') throw new CableGoneError();
        return super.recoverRead(settleMs);
    }
}
