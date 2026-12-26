import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionStatus } from '../obd/session';
import { AutoConnector, type AutoState } from './autoConnect';

function setup(over: { ports?: string[]; fail?: number; enabled?: boolean } = {}) {
  const env = {
    status: 'disconnected' as SessionStatus,
    ports: over.ports ?? ['A'],
    failuresLeft: over.fail ?? 0,
    enabled: over.enabled ?? true,
    tried: [] as string[],
    states: [] as AutoState[],
  };
  const auto = new AutoConnector<string>({
    enabled: () => env.enabled,
    status: () => env.status,
    ports: async () => env.ports,
    connect: async (p) => {
      env.tried.push(p);
      if (env.failuresLeft-- > 0) throw new Error('not reachable');
      env.status = 'live';
    },
    onState: (s) => env.states.push(s),
    delaysMs: [1000, 5000],
  });
  return { env, auto, last: () => env.states[env.states.length - 1] };
}

describe('auto-connect', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('does nothing before start, then keeps trying until the adapter answers', async () => {
    const { env, auto, last } = setup({ fail: 3 });
    auto.kick();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(env.tried).toHaveLength(0);
    auto.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(env.tried).toHaveLength(1);
    expect(last()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(5000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(env.tried).toHaveLength(4);
    expect(last()).toBe('connected');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(env.tried).toHaveLength(4);
  });

  it('connects again after the connection is lost, not after the user disconnects', async () => {
    const { env, auto, last } = setup();
    auto.start();
    await vi.advanceTimersByTimeAsync(0);
    env.status = 'lost';
    auto.statusChanged();
    await vi.advanceTimersByTimeAsync(1000);
    expect(env.tried).toHaveLength(2);

    auto.pause();
    env.status = 'disconnected';
    auto.statusChanged();
    auto.kick(); // screen back on
    await vi.advanceTimersByTimeAsync(60_000);
    expect(env.tried).toHaveLength(2);
    expect(last()).toBe('off');
    auto.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(env.tried).toHaveLength(3);
  });

  it('stays quiet when switched off, without an adapter, or while another connection is up', async () => {
    const off = setup({ enabled: false });
    off.auto.start();
    const none = setup({ ports: [] });
    none.auto.start();
    const busy = setup();
    busy.env.status = 'ready';
    busy.auto.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([off.last(), none.last(), busy.last()]).toEqual(['off', 'noAdapter', 'connected']);
    expect([...off.env.tried, ...none.env.tried, ...busy.env.tried]).toEqual([]);
  });

  it('tries every allowed adapter in turn', async () => {
    const { env, auto } = setup({ ports: ['A', 'B'], fail: 1 });
    auto.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(env.tried).toEqual(['A', 'B']);
  });
});
