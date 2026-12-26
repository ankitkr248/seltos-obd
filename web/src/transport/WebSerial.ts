// Real adapter through Chrome's Web Serial API (PLAN.md section 9, "Technical points").
// The ELM327 must already be paired in the phone's or computer's Bluetooth settings.
import { Listeners, type Transport } from './Transport';

/** Standard Bluetooth serial port (SPP) service. */
export const SPP_UUID = '00001101-0000-1000-8000-00805f9b34fb';

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.serial;
}

export function isSecureContextOk(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext;
}

/** Must be called from a click handler. */
export async function requestAdapterPort(): Promise<SerialPort> {
  if (!navigator.serial) throw new Error('This browser has no Web Serial');
  // No filter, so classic COM ports (Windows "Standard Serial over Bluetooth link") are listed too;
  // allowedBluetoothServiceClassIds lets Chrome show RFCOMM serial services directly.
  return navigator.serial.requestPort({ allowedBluetoothServiceClassIds: [SPP_UUID] });
}

/** Adapters the user already allowed in the port picker. Needs no click. */
export async function allowedPorts(): Promise<SerialPort[]> {
  if (!navigator.serial || !isSecureContextOk()) return [];
  return navigator.serial.getPorts();
}

export class WebSerialTransport implements Transport {
  readonly kind = 'serial' as const;
  readonly name: string;
  private open_ = false;
  private closing = false;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private readLoopDone: Promise<void> = Promise.resolve();
  private readonly data = new Listeners<[string]>();
  private readonly closed = new Listeners<[string]>();
  private readonly encoder = new TextEncoder();

  constructor(
    private readonly port: SerialPort,
    private readonly baudRate = 38400,
  ) {
    const info = port.getInfo();
    this.name = info.bluetoothServiceClassId ? 'Bluetooth adapter' : 'Serial adapter';
    port.addEventListener('disconnect', () => {
      if (this.open_) this.lost('Adapter disconnected');
    });
  }

  get isOpen(): boolean {
    return this.open_;
  }

  async open(): Promise<void> {
    if (this.open_) return;
    this.closing = false;
    // Baud rate only matters for USB adapters; Bluetooth ignores it.
    await this.port.open({ baudRate: this.baudRate });
    if (!this.port.writable || !this.port.readable) throw new Error('Port opened without streams');
    this.writer = this.port.writable.getWriter();
    this.open_ = true;
    this.readLoopDone = this.readLoop();
  }

  private async readLoop(): Promise<void> {
    const decoder = new TextDecoder();
    while (this.open_ && this.port.readable) {
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          if (value) this.data.emit(decoder.decode(value, { stream: true }));
        }
      } catch (err) {
        if (!this.closing) {
          this.reader.releaseLock();
          this.reader = null;
          this.lost(`Read failed: ${String(err)}`);
          return;
        }
      } finally {
        this.reader?.releaseLock();
        this.reader = null;
      }
      if (this.closing) return;
    }
  }

  async write(text: string): Promise<void> {
    if (!this.writer) throw new Error('Port is not open');
    await this.writer.write(this.encoder.encode(text));
  }

  async close(): Promise<void> {
    if (!this.open_ && !this.writer) return;
    this.closing = true;
    this.open_ = false;
    try {
      await this.reader?.cancel();
    } catch {
      /* already gone */
    }
    await this.readLoopDone.catch(() => undefined);
    try {
      this.writer?.releaseLock();
    } catch {
      /* already released */
    }
    this.writer = null;
    try {
      await this.port.close();
    } catch {
      /* already closed */
    }
  }

  private lost(reason: string): void {
    this.open_ = false;
    try {
      this.writer?.releaseLock();
    } catch {
      /* ignore */
    }
    this.writer = null;
    this.port.close().catch(() => undefined);
    this.closed.emit(reason);
  }

  onData(listener: (chunk: string) => void) {
    return this.data.add(listener);
  }

  onClose(listener: (reason: string) => void) {
    return this.closed.add(listener);
  }
}
