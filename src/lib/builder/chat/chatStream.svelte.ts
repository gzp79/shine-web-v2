import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { ChatCommand, type ChatState, chatReplay, uuidFromBytes } from '#shared/game-bindings';
import {
    type DisconnectInfo,
    ReplicaStream,
    type SessionStatus,
    type StreamReplica,
    StreamSession,
    type StreamSessionOptions
} from '#shared/stream-client';
import type { StreamHub } from '#shared/stream-client';
import { isConnectionClosedError } from '#shared/stream-client/stream-hub';
import { logAPI } from '#lib/loggers';
import { CHAT_CMD_BURST, CHAT_CMD_PING, CHAT_CMD_STORM } from '#lib/utils';
import { type ChatCommands, type ChatDisplay, type ChatPresentation, createChatCommands } from './chatCommands';

export const CHAT_STREAM_ID = 'chat:global';

const MAX_ANNOTATIONS = 400;
const TEXT_DISPLAY: ChatDisplay = { kind: 'text' };
const isAsciiText = (text: string): boolean => {
    for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) > 0x7f) return false;
    }
    return true;
};

export type ChatConnectionState =
    'connecting' | 'syncing' | 'live' | 'reconnecting' | 'unsynced' | 'denied' | 'replaced' | 'closed';
export type ChatEntry = {
    id: string;
    from: string;
    text: string;
    edited: boolean;
    pending: boolean;
};

export type ChatItem = ChatEntry & { display: ChatDisplay };

export type ChatStreamOptions = {
    streamId?: string;
    commands?: ChatCommands;
    newCommandId?: () => string;
    resubscribeDelayMs?: number;
    onWarning?: (reason: string) => void;
};

/** The shared chat room, with website-owned presentation, unread tracking and commands. */
export class ChatStream {
    readonly #session: StreamSession;
    readonly #commands: ChatCommands;
    readonly #annotations = new SvelteMap<string, ChatPresentation>();
    readonly #unsubscribeSession: () => void;
    #replica: ReplicaStream<ChatState, ChatCommand> | null = null;
    #unsubscribeReplica: (() => void) | null = null;
    #revision = $state(0);
    #sessionStatus = $state.raw<SessionStatus>({
        connection: 'connecting',
        stream: 'waiting',
        canEdit: false,
        retryAt: null
    });
    #hasUnread = $state(false);
    #warning = $state<string | null>(null);
    #error = $state<'unsupportedText' | null>(null);

    readonly #messages = $derived.by<readonly ChatItem[]>(() => {
        void this.#revision;
        const messages = this.#replica?.state.messages ?? [];
        const pendingIds = new SvelteSet(this.#replica?.pending.map(({ commandId }) => commandId) ?? []);
        return messages.flatMap((message) => {
            const id = uuidFromBytes(message.id);
            const from = uuidFromBytes(message.userId);
            const display = this.#annotations.get(id) ?? this.#commands.describe(message.text);
            return display === 'hide'
                ? []
                : [
                      {
                          id,
                          from,
                          text: message.text,
                          edited: message.edited,
                          pending: pendingIds.has(id),
                          display
                      }
                  ];
        });
    });

    constructor(hub: StreamHub, options: ChatStreamOptions = {}) {
        this.#commands =
            options.commands ??
            createChatCommands({
                ping: CHAT_CMD_PING,
                burst: CHAT_CMD_BURST,
                storm: CHAT_CMD_STORM
            });
        const sessionOptions: StreamSessionOptions = {
            streamId: options.streamId ?? CHAT_STREAM_ID,
            retryDelayMs: options.resubscribeDelayMs,
            onWarning: (reason) => {
                this.#warning = reason;
                options.onWarning?.(reason);
            },
            onDisconnected: (info) => this.#onDisconnected(info),
            createReplica: (userId, session) => {
                const replica = new ReplicaStream(chatReplay, {
                    userId,
                    transport: session,
                    newCommandId: options.newCommandId
                });
                this.#replica = replica;
                this.#currentUserId = userId;
                this.#unsubscribeReplica = replica.onChange(() => {
                    this.#revision++;
                    this.#syncState();
                });
                replica.onCommands((header, command) => this.#onLiveCommand(replica, header, command));
                return this.#adaptReplica(replica);
            }
        };
        this.#session = new StreamSession(hub, sessionOptions);
        this.#sessionStatus = this.#session.status;
        this.#unsubscribeSession = this.#session.onChange(() => {
            this.#sessionStatus = this.#session.status;
            this.#syncState();
        });
    }

    get messages(): readonly ChatItem[] {
        return this.#messages;
    }

    get state(): ChatConnectionState {
        const { connection, stream } = this.#sessionStatus;
        if (connection === 'closed' || connection === 'replaced') return connection;
        if (connection === 'reconnecting') return 'reconnecting';
        if (stream === 'desynced') return this.#replicaRetryable() ? 'unsynced' : 'denied';
        if (connection === 'connecting') return 'connecting';
        if (connection === 'syncing' || stream === 'waiting') return 'syncing';
        return this.#session.canEdit ? 'live' : 'syncing';
    }

    get canSend(): boolean {
        return this.#session.canEdit;
    }

    get selfId(): string | null {
        return this.#replica ? this.#currentUserId : null;
    }

    #currentUserId: string | null = null;

    get hasUnread(): boolean {
        return this.#hasUnread;
    }

    get warning(): string | null {
        return this.#warning;
    }

    get error(): 'unsupportedText' | null {
        return this.#error;
    }

    markAllRead(): void {
        this.#hasUnread = false;
    }

    start(): void {
        void this.#subscribe();
    }

    send(text: string): boolean {
        const trimmed = text.trim();
        if (!trimmed || !this.#session.canEdit) return false;
        this.#error = null;
        if (
            this.#commands.run(trimmed, {
                selfId: this.selfId,
                send: (plain) => this.#sendText(plain)
            })
        )
            return true;
        return this.#sendText(trimmed);
    }

    destroy(): void {
        this.#unsubscribeReplica?.();
        this.#unsubscribeReplica = null;
        this.#unsubscribeSession();
        this.#session.end();
    }

    #adaptReplica(replica: ReplicaStream<ChatState, ChatCommand>): StreamReplica {
        return {
            status: () => replica.status(),
            handle: (frame) => {
                replica.handle(frame);
                if (replica.status() === 'desynced') this.#revision++;
            },
            connected: () => replica.connected(),
            resync: () => replica.resync(),
            retryable: () => replica.retryable()
        };
    }

    #onDisconnected(info: DisconnectInfo): void {
        this.#sessionStatus = { ...this.#sessionStatus, connection: info.state, canEdit: false };
        this.#syncState();
    }

    #syncState(): void {
        const status = this.#session.status;
        this.#sessionStatus = status;
        if (status.stream === 'desynced' && !this.#replicaRetryable()) {
            this.#sessionStatus = { ...status, stream: 'desynced' };
        }
    }

    #replicaRetryable(): boolean {
        return this.#replica?.retryable() ?? true;
    }

    #onLiveCommand(
        replica: ReplicaStream<ChatState, ChatCommand>,
        header: { commandId: string; userId: string },
        command: ChatCommand
    ): void {
        if (command.tag !== 'add') return;
        const text = command.value.text;
        const presentation = this.#commands.arrive({
            message: { id: header.commandId, from: header.userId, text },
            selfId: this.#currentUserId,
            now: Date.now(),
            send: (plain) => this.#sendText(plain)
        });
        if (presentation === 'hide' || presentation.kind !== TEXT_DISPLAY.kind) {
            this.#annotations.set(header.commandId, presentation);
            this.#pruneAnnotations(replica);
            this.#revision++;
        }
        if (presentation !== 'hide' && header.userId !== this.#currentUserId) this.#hasUnread = true;
    }

    #pruneAnnotations(replica: ReplicaStream<ChatState, ChatCommand>): void {
        if (this.#annotations.size <= MAX_ANNOTATIONS) return;
        const inRoom = replica.state.messages.map((message) => uuidFromBytes(message.id));
        for (const id of this.#annotations.keys()) {
            if (!inRoom.includes(id)) this.#annotations.delete(id);
        }
    }

    #sendText(text: string): boolean {
        const replica = this.#replica;
        if (!replica || !this.#session.canEdit) return false;
        if (!isAsciiText(text)) {
            this.#error = 'unsupportedText';
            logAPI.warn('[chat] non-ASCII text is not supported by the current shared codec');
            return false;
        }
        const result = replica.submit(ChatCommand.add(text));
        if (!result.ok) return false;
        this.#revision++;
        return true;
    }

    async #subscribe(): Promise<void> {
        try {
            await this.#session.subscribe();
        } catch (error: unknown) {
            if (isConnectionClosedError(error)) {
                this.#sessionStatus = { ...this.#sessionStatus, connection: error.info.state, canEdit: false };
                return;
            }
            logAPI.error('[chat] subscribe failed', error);
        }
    }
}
