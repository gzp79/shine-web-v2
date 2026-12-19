import { testInEffectRoot } from '#testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ChatCommand, type ChatMessage, uuidToBytes } from '#lib/game-bindings';
import type { DisconnectInfo, HubStatus, StreamHub, StreamListener, StreamSubscription } from '#lib/stream-client';
import { type ChatCommands, type ChatPresentation } from './chatCommands';
import { CHAT_STREAM_ID, ChatStream } from './chatStream.svelte';

const ME = '00000000-0000-0000-0000-00000000000a';
const OTHER = '00000000-0000-0000-0000-00000000000b';
const id = (n: number): string => `00000000-0000-0000-0000-${n.toString(16).padStart(12, '0')}`;

type Wire = { version: number; commandId: string; userId: string; command: string };
const wire = (version: number, userId: string, text: string, commandId = id(version)): Wire => ({
    version,
    commandId,
    userId,
    command: ChatCommand.encode(ChatCommand.add(text))
});
const syncFrame = (commands: Wire[] = []) => ({
    type: 'streamSync',
    streamId: CHAT_STREAM_ID,
    snapshot: null,
    commands
});
const commandsFrame = (commands: Wire[]) => ({ type: 'streamCommands', streamId: CHAT_STREAM_ID, commands });

class FakeStreamHub implements StreamHub {
    status: HubStatus = { state: 'connecting', retryAt: null };
    isConnected = false;
    streamId: string | null = null;
    listener: StreamListener | null = null;
    readonly changes = new Set<() => void>();
    readonly sent: { commandId: string; command: string }[] = [];
    readonly subscribe = vi.fn(() => Promise.resolve());
    readonly unsubscribe = vi.fn();

    onChange(listener: () => void): () => void {
        this.changes.add(listener);
        return () => this.changes.delete(listener);
    }
    reconnect(): void {}
    createSubscription(streamId: string, createListener: (userId: string) => StreamListener): StreamSubscription {
        this.streamId = streamId;
        const subscription: StreamSubscription = {
            subscribe: this.subscribe,
            sendCommand: (commandId, command) => {
                this.sent.push({ commandId, command });
                return true;
            },
            unsubscribe: this.unsubscribe
        };
        this.#createListener = createListener;
        return subscription;
    }

    #createListener: ((userId: string) => StreamListener) | null = null;

    connect(userId = ME): void {
        this.status = { state: 'live', retryAt: null };
        this.isConnected = true;
        this.listener ??= this.#createListener?.(userId) ?? null;
        this.listener?.connected();
        this.#notify();
    }
    disconnect(info: DisconnectInfo = { state: 'reconnecting', code: 1006 }): void {
        this.status = { state: info.state, retryAt: null };
        this.isConnected = false;
        this.listener?.disconnected(info);
        this.#notify();
    }
    receive(frame: Record<string, unknown>): void {
        this.listener?.frame(frame);
    }
    warn(reason: string): void {
        this.listener?.warning?.(reason);
    }
    #notify(): void {
        for (const listener of this.changes) listener();
    }
}

const plainCommands: ChatCommands = {
    run: () => false,
    arrive: () => ({ kind: 'text' }),
    describe: () => ({ kind: 'text' })
};

function setup(commands: ChatCommands = plainCommands): { hub: FakeStreamHub; chat: ChatStream } {
    const hub = new FakeStreamHub();
    let next = 100;
    const chat = new ChatStream(hub, {
        newCommandId: () => id(next++),
        commands,
        resubscribeDelayMs: 1000
    });
    return { hub, chat };
}

function liveChat(commands: ChatCommands = plainCommands): { hub: FakeStreamHub; chat: ChatStream } {
    const fixture = setup(commands);
    fixture.chat.start();
    fixture.hub.connect();
    fixture.hub.receive(syncFrame());
    return fixture;
}

function view(chat: ChatStream): { messages: ChatMessage[]; state: string } {
    return {
        messages: chat.messages.map(({ id: messageId, from, text, edited }) => ({
            id: uuidToBytes(messageId),
            userId: uuidToBytes(from),
            text,
            edited
        })),
        state: chat.state
    };
}

describe('ChatStream shared session', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    test('subscribes once and becomes live after sync', () => {
        testInEffectRoot(() => {
            const { hub, chat } = setup();
            chat.start();
            expect(hub.streamId).toBe('chat:global');
            expect(hub.subscribe).toHaveBeenCalledTimes(1);
            hub.connect();
            expect(chat.selfId).toBe(ME);
            expect(chat.state).toBe('syncing');
            hub.receive(syncFrame([wire(1, OTHER, 'hello')]));
            expect(chat.state).toBe('live');
            expect(chat.canSend).toBe(true);
            expect(chat.messages.map((message) => message.text)).toEqual(['hello']);
        });
    });

    test('optimistically shows and sends a canonical chat command', () => {
        testInEffectRoot(() => {
            const { hub, chat } = liveChat();
            expect(chat.send(' hello ')).toBe(true);
            expect(hub.sent).toEqual([{ commandId: id(100), command: ChatCommand.encode(ChatCommand.add('hello')) }]);
            expect(chat.messages.map(({ text, pending }) => [text, pending])).toEqual([['hello', true]]);
        });
    });

    test('runs live dev-command arrivals only for commands accepted from the live stream', () => {
        testInEffectRoot(() => {
            const answers: string[] = [];
            const commands: ChatCommands = {
                run: () => false,
                arrive: ({ message, send }) => {
                    if (message.text === '@ping') {
                        send('pong response');
                        return { kind: 'ping' };
                    }
                    return { kind: 'text' };
                },
                describe: () => ({ kind: 'text' })
            };
            const { hub, chat } = setup(commands);
            chat.start();
            hub.connect();
            hub.receive(syncFrame([wire(1, OTHER, '@ping')]));
            expect(hub.sent).toEqual([]);

            hub.receive(commandsFrame([wire(2, OTHER, '@ping')]));
            answers.push(...hub.sent.map(({ command }) => command));
            expect(answers).toEqual([ChatCommand.encode(ChatCommand.add('pong response'))]);
            expect(chat.messages.map(({ display }) => display.kind)).toEqual(['text', 'ping', 'text']);
        });
    });

    test('marks only newly accepted live messages unread, not sync history', () => {
        testInEffectRoot(() => {
            const { hub, chat } = setup();
            chat.start();
            hub.connect();
            hub.receive(syncFrame([wire(1, OTHER, 'history')]));
            expect(chat.hasUnread).toBe(false);

            hub.receive(commandsFrame([wire(2, OTHER, 'new')]));
            expect(chat.hasUnread).toBe(true);
            expect(chat.messages.map((message) => message.text)).toEqual(['history', 'new']);
        });
    });

    test('does not retry an unauthorized subscription failure', () => {
        testInEffectRoot(() => {
            const { hub, chat } = liveChat();
            hub.receive({ type: 'streamSubscribeFailed', streamId: CHAT_STREAM_ID, reason: 'unauthorized' });
            hub.subscribe.mockClear();
            vi.advanceTimersByTime(10_000);
            expect(chat.canSend).toBe(false);
            expect(hub.subscribe).not.toHaveBeenCalled();
        });
    });

    test('retries a transient desync after the shared session delay', () => {
        testInEffectRoot(() => {
            const { hub, chat } = liveChat();
            hub.receive({ type: 'streamDesynced', streamId: CHAT_STREAM_ID });
            hub.subscribe.mockClear();
            expect(chat.state).toBe('unsynced');
            vi.advanceTimersByTime(1000);
            expect(hub.subscribe).toHaveBeenCalledTimes(1);
        });
    });

    test('reports warnings without resubscribing or resending', () => {
        testInEffectRoot(() => {
            const { hub, chat } = liveChat();
            hub.warn('rateLimit');
            expect(chat.warning).toBe('rateLimit');
            expect(hub.subscribe).toHaveBeenCalledTimes(1);
            expect(hub.sent).toEqual([]);
        });
    });

    test('terminal disconnect is shown and later retries are suppressed', () => {
        testInEffectRoot(() => {
            const { hub, chat } = liveChat();
            hub.disconnect({ state: 'closed', code: 4002, reason: 'session invalid' });
            expect(chat.state).toBe('closed');
            expect(chat.canSend).toBe(false);
            expect(chat.send('hello')).toBe(false);
        });
    });

    test('destroy ends the shared session and cancels delayed retry', () => {
        testInEffectRoot(() => {
            const { hub, chat } = liveChat();
            hub.receive({ type: 'streamDesynced', streamId: CHAT_STREAM_ID });
            chat.destroy();
            vi.advanceTimersByTime(10_000);
            expect(hub.unsubscribe).toHaveBeenCalledTimes(1);
            expect(hub.subscribe).toHaveBeenCalledTimes(1);
        });
    });

    test('rejects non-ASCII text before optimistic display or command send', () => {
        testInEffectRoot(() => {
            const { hub, chat } = liveChat();
            expect(chat.send('こんにちは')).toBe(false);
            expect(chat.messages).toEqual([]);
            expect(hub.sent).toEqual([]);
            expect(chat.error).toBe('unsupportedText');
        });
    });

    test('rejects non-ASCII text generated by a chat command', () => {
        testInEffectRoot(() => {
            const commands: ChatCommands = {
                run: (_text, { send }) => {
                    send('こんにちは');
                    return true;
                },
                arrive: () => ({ kind: 'text' }) satisfies ChatPresentation,
                describe: () => ({ kind: 'text' }) satisfies ChatPresentation
            };
            const { hub, chat } = liveChat(commands);
            expect(chat.send('@special')).toBe(true);
            expect(chat.messages).toEqual([]);
            expect(hub.sent).toEqual([]);
            expect(chat.error).toBe('unsupportedText');
        });
    });
});
