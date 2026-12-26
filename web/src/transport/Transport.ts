// Everything above this layer works the same with the simulator or the real adapter.

export type Unsubscribe = () => void;

export interface Transport {
  readonly name: string;
  readonly kind: 'serial' | 'simulator';
  readonly isOpen: boolean;
  /** Opens (or re-opens) the link. Listeners survive close and re-open. */
  open(): Promise<void>;
  close(): Promise<void>;
  write(text: string): Promise<void>;
  onData(listener: (chunk: string) => void): Unsubscribe;
  /** Called when the link drops without close() being called. */
  onClose(listener: (reason: string) => void): Unsubscribe;
}

/** Small helper for the listener lists the transports need. */
export class Listeners<T extends unknown[]> {
  private items = new Set<(...args: T) => void>();

  add(fn: (...args: T) => void): Unsubscribe {
    this.items.add(fn);
    return () => this.items.delete(fn);
  }

  emit(...args: T): void {
    for (const fn of [...this.items]) fn(...args);
  }
}
