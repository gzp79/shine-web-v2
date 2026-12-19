import { config } from '#config';
import { testInEffectRoot } from '#testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { BuilderHub, builderHubUrl } from './hub.svelte';

type FakeEvent = { data?: unknown; code?: number; reason?: string };
type Listener = (event: FakeEvent) => void;

class FakeWebSocket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;

    static instances: FakeWebSocket[] = [];

    static last(): FakeWebSocket {
        const socket = FakeWebSocket.instances.at(-1);
        if (!socket) throw new Error('no FakeWebSocket created');
        return socket;
    }

    readonly #listeners = new Map<string, Set<Listener>>();
    readyState = FakeWebSocket.CONNECTING;

    constructor(readonly url: string) {
        FakeWebSocket.instances.push(this);
    }

    addEventListener(type: string, listener: Listener): void {
        const listeners = this.#listeners.get(type) ?? new Set<Listener>();
        listeners.add(listener);
        this.#listeners.set(type, listeners);
    }

    removeEventListener(type: string, listener: Listener): void {
        this.#listeners.get(type)?.delete(listener);
    }

    send(_data: string): void {}

    close(): void {
        this.readyState = FakeWebSocket.CLOSED;
        this.#dispatch('close', { code: 1000, reason: '' });
    }

    open(): void {
        this.readyState = FakeWebSocket.OPEN;
        this.#dispatch('open', {});
    }

    serverClose(code: number, reason = ''): void {
        this.readyState = FakeWebSocket.CLOSED;
        this.#dispatch('close', { code, reason });
    }

    receive(data: unknown): void {
        this.#dispatch('message', { data: JSON.stringify(data) });
    }

    #dispatch(type: string, event: FakeEvent): void {
        for (const listener of this.#listeners.get(type) ?? []) listener(event);
    }
}

const USER_ID = '11111111-2222-3333-4444-555555555555';
const CONNECTED = { type: 'connected', userId: USER_ID };

function connectedHub(onSessionInvalid = vi.fn()): { hub: BuilderHub; onSessionInvalid: typeof onSessionInvalid } {
    const hub = new BuilderHub({ url: 'ws://test/connect', onSessionInvalid });
    hub.connect();
    FakeWebSocket.last().open();
    FakeWebSocket.last().receive(CONNECTED);
    return { hub, onSessionInvalid };
}

describe('builderHubUrl', () => {
    test('derives the ws connect endpoint from the configured builder ws url', () => {
        const url = builderHubUrl();
        const wsScheme = config.builderWSUrl.startsWith('https') ? 'wss://' : 'ws://';
        expect(url.startsWith(wsScheme)).toBe(true);
        expect(url.endsWith('/api/connect')).toBe(true);
        expect(url).not.toContain('//api/connect');
    });
});

describe('BuilderHub', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        FakeWebSocket.instances = [];
        vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    test('reports live only after the server accepts the connection', () => {
        testInEffectRoot(() => {
            const hub = new BuilderHub({ url: 'ws://test/connect' });
            hub.connect();

            expect(hub.status.state).toBe('connecting');
            FakeWebSocket.last().open();
            expect(hub.status.state).toBe('connecting');
            expect(hub.isConnected).toBe(false);

            FakeWebSocket.last().receive(CONNECTED);
            expect(hub.status.state).toBe('live');
            expect(hub.isConnected).toBe(true);
            hub.destroy();
        });
    });

    test('updates its status when the shared connection changes', () => {
        testInEffectRoot(() => {
            const hub = new BuilderHub({ url: 'ws://test/connect' });
            hub.connect();
            FakeWebSocket.last().open();
            FakeWebSocket.last().serverClose(1006, 'network lost');

            expect(hub.status.state).toBe('reconnecting');
            expect(hub.status.retryAt).not.toBeNull();
            hub.destroy();
        });
    });

    test.each([
        [4001, 'replaced'],
        [4002, 'closed']
    ] as const)('maps terminal close %i to %s', (code, state) => {
        testInEffectRoot(() => {
            const { hub } = connectedHub();
            FakeWebSocket.last().serverClose(code, state);

            expect(hub.status.state).toBe(state);
            expect(hub.isConnected).toBe(false);
            hub.destroy();
        });
    });

    test('revalidates the session once after close 4002 without reconnecting', () => {
        testInEffectRoot(() => {
            const { hub, onSessionInvalid } = connectedHub();
            FakeWebSocket.last().serverClose(4002, 'session invalid');
            vi.advanceTimersByTime(60_000);

            expect(onSessionInvalid).toHaveBeenCalledTimes(1);
            expect(hub.status.state).toBe('closed');
            expect(FakeWebSocket.instances).toHaveLength(1);
            hub.destroy();
        });
    });

    test('close 4001 does not immediately reconnect or revalidate the session', () => {
        testInEffectRoot(() => {
            const { hub, onSessionInvalid } = connectedHub();
            FakeWebSocket.last().serverClose(4001, 'replaced');
            vi.advanceTimersByTime(100);

            expect(hub.status.state).toBe('replaced');
            expect(onSessionInvalid).not.toHaveBeenCalled();
            expect(FakeWebSocket.instances).toHaveLength(1);
            hub.destroy();
        });
    });

    test('dispose closes the socket and does not reconnect', () => {
        testInEffectRoot(() => {
            const hub = new BuilderHub({ url: 'ws://test/connect' });
            hub.connect();
            const socket = FakeWebSocket.last();

            hub.destroy();
            vi.advanceTimersByTime(60_000);

            expect(socket.readyState).toBe(FakeWebSocket.CLOSED);
            expect(FakeWebSocket.instances).toHaveLength(1);
        });
    });
});
