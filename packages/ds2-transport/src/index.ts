/**
 * @tsunagi/ds2-transport — DS2 over the cables of @tsunagi/vehicle-link.
 *
 * The cables live in another repository, which every app copies. What is left here belongs to this
 * app: the line settings of DS2, which route to take and how the screen says it, and the trace.
 */

export { FTDI_VENDOR_ID } from '@tsunagi/vehicle-link';
export { CableTransport, DS2_LINE } from './cableTransport';
export {
    createDs2Transport,
    describeTransport,
    detectTransportKind,
    isAndroidPlatform,
    transportAvailability,
    type TransportAvailability,
    type TransportKind,
} from './select';
export {
    TracingTransport,
    formatTrace,
    type TraceEntry,
    type TraceSnapshot,
    type TracingOptions,
} from './tracingTransport';
