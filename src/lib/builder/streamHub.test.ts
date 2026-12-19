import { describe, expect, test } from 'vitest';
import { StreamConnection, type StreamHub, type StreamListener } from '#lib/stream-client';
import type { SocketLike } from '#lib/stream-client/stream-connection';

const USER_ID = '11111111-2222-3333-4444-555555555555';
const STREAM = 'chat:global';

type FakeEvent = { data?: unknown; code?: number; reason?: string };

class FakeWebSocket implements SocketLike {
    #listeners = {
        open: new Set<() => void>(),
        message: new Set<(event: MessageEvent) => void>(),
        close: new Set<(event: { code?: number; reason?: string }) => void>(),
        error: new Set<() => void>()
    };
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 3;
    readyState = FakeWebSocket.CONNECTING;
    readonly sent: object[] = [];

    addEventListener(type: 'open', listener: () => void): void;
    addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
    addEventListener(type: 'close', listener: (event: { code?: number; reason?: string }) => void): void;
    addEventListener(type: 'error', listener: () => void): void;
    addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (...args: never[]) => void): void {
        (this.#listeners[type] as Set<(...args: never[]) => void>).add(listener);
    }
    removeEventListener(type: 'open', listener: () => void): void;
    removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
    removeEventListener(type: 'close', listener: (event: { code?: number; reason?: string }) => void): void;
    removeEventListener(type: 'error', listener: () => void): void;
    removeEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (...args: never[]) => void): void {
        (this.#listeners[type] as Set<(...args: never[]) => void>).delete(listener);
    }
    send(data: string): void {
        this.sent.push(JSON.parse(data) as object);
    }
    close(): void {
        this.readyState = FakeWebSocket.CLOSED;
        for (const listener of this.#listeners.close) listener({ code: 1000 });
    }
    open(): void {
        this.readyState = FakeWebSocket.OPEN;
        for (const listener of this.#listeners.open) listener();
    }
    receive(frame: unknown): void {
        const event = { data: JSON.stringify(frame) } as MessageEvent;
        for (const listener of this.#listeners.message) listener(event);
    }
    closeFromServer(code: number, reason = ''): void {
        this.readyState = FakeWebSocket.CLOSED;
        for (const listener of this.#listeners.close) listener({ code, reason });
    }
}

function setup(): { connection: StreamConnection; socket: FakeWebSocket } {
    let socket: FakeWebSocket | undefined;
    const connection = new StreamConnection('ws://test/connect', {
        createSocket: () => {
            socket = new FakeWebSocket();
            return socket;
        },
        visibility: { hidden: false, subscribe: () => () => {} }
    });
    connection.connect();
    const createdSocket = socket;
    if (!createdSocket) throw new Error('socket was not created');
    createdSocket.open();
    createdSocket.receive({ type: 'connected', userId: USER_ID });
    return { connection, socket: createdSocket };
}

function recorder(): {
    events: string[];
    frames: unknown[];
    warnings: string[];
    listener: (userId: string) => StreamListener;
} {
    const events: string[] = [];
    const frames: unknown[] = [];
    const warnings: string[] = [];
    return {
        events,
        frames,
        warnings,
        listener: () => ({
            connected: () => events.push('connected'),
            disconnected: (info) => events.push(`disconnected:${info.state}`),
            frame: (frame) => frames.push(frame),
            warning: (reason) => warnings.push(reason)
        })
    };
}

describe('shared builder StreamHub', () => {
    test('subscribes and sends commands through the host connection', async () => {
        const { connection, socket } = setup();
        const subscription = connection.createSubscription(STREAM, () => recorder().listener(USER_ID));

        await subscription.subscribe();
        expect(socket.sent).toEqual([{ type: 'streamSubscribe', streamId: STREAM }]);
        expect(subscription.sendCommand('cmd-1', 'AA==')).toBe(true);
        expect(socket.sent[1]).toEqual({
            type: 'streamCommand',
            streamId: STREAM,
            commandId: 'cmd-1',
            command: 'AA=='
        });
        subscription.unsubscribe();
        expect(socket.sent[2]).toEqual({ type: 'streamUnsubscribe', streamId: STREAM });
        connection.dispose();
    });

    test('routes stream frames and socket warnings to listeners', async () => {
        const { connection, socket } = setup();
        const seen = recorder();
        const subscription = connection.createSubscription(STREAM, seen.listener);
        await subscription.subscribe();
        socket.receive({ type: 'streamSync', streamId: STREAM });
        socket.receive({ type: 'warning', reason: 'rateLimit' });

        expect(seen.events).toEqual(['connected']);
        expect(seen.frames).toEqual([{ type: 'streamSync', streamId: STREAM }]);
        expect(seen.warnings).toEqual(['rateLimit']);
        connection.dispose();
    });

    test('notifies stream listeners on reconnect and terminal close', async () => {
        const { connection, socket } = setup();
        const seen = recorder();
        const subscription = connection.createSubscription(STREAM, seen.listener);
        await subscription.subscribe();

        socket.closeFromServer(4002, 'session invalid');
        expect(seen.events).toEqual(['connected', 'disconnected:closed']);
        await expect(subscription.subscribe()).rejects.toMatchObject({ name: 'StreamConnectionClosedError' });
        connection.dispose();
    });

    test('the host connection satisfies the shared bundle contract structurally', () => {
        const { connection } = setup();
        const gameBundleHub: StreamHub = connection;
        expect(gameBundleHub.isConnected).toBe(true);
        expect(gameBundleHub.status.state).toBe('live');
        expect(typeof gameBundleHub.onChange).toBe('function');
        expect(typeof gameBundleHub.reconnect).toBe('function');
        connection.dispose();
    });
});
