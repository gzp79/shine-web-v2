import { config } from '#config';
import {
    type HubStatus,
    StreamConnection,
    type StreamHub,
    type StreamListener,
    type StreamSubscription
} from '#shared/stream-client';
import { onDestroy } from 'svelte';
import { createContext } from '#lib/ui/utils';

export type ServerFrame = { type: string } & Record<string, unknown>;

export type BuilderHubOptions = {
    /** Override the websocket endpoint. Defaults to the configured builder WS url. */
    url?: string;
    /** Runs when the server invalidates the authenticated session (close code 4002). */
    onSessionInvalid?: () => void;
};

/** Builds the `wss://.../builder/api/connect` endpoint from the configured builder WS base url. */
export function builderHubUrl(): string {
    const base = config.builderWSUrl.replace(/^http/, 'ws').replace(/\/$/, '');
    return `${base}/api/connect`;
}

/** The authenticated website host for the shared builder stream connection. */
export class BuilderHub implements StreamHub {
    readonly #connection: StreamConnection;
    #status = $state.raw<HubStatus>({ state: 'connecting', retryAt: null });
    #isConnected = $state(false);
    #disposed = false;
    readonly #onSessionInvalid?: () => void;
    readonly #unsubscribe: () => void;

    constructor(options: BuilderHubOptions = {}) {
        this.#connection = new StreamConnection(options.url ?? builderHubUrl());
        this.#onSessionInvalid = options.onSessionInvalid;
        this.#status = this.#connection.status;
        this.#isConnected = this.#connection.isConnected;
        this.#unsubscribe = this.#connection.onChange(() => {
            const previousState = this.#status.state;
            this.#status = this.#connection.status;
            this.#isConnected = this.#connection.isConnected;
            if (previousState !== 'closed' && this.#status.state === 'closed') {
                this.#onSessionInvalid?.();
            }
        });
    }

    get status(): HubStatus {
        return this.#status;
    }

    get isConnected(): boolean {
        return this.#isConnected;
    }

    get connection(): StreamHub {
        return this;
    }

    onChange(listener: () => void): () => void {
        return this.#connection.onChange(listener);
    }

    reconnect(): void {
        this.#connection.reconnect();
    }

    createSubscription(streamId: string, createListener: (userId: string) => StreamListener): StreamSubscription {
        return this.#connection.createSubscription(streamId, createListener);
    }

    /** Opens the connection. Call once from the authenticated region provider. */
    connect(): void {
        if (this.#disposed) return;
        this.#connection.connect();
    }

    /** Permanently disposes the connection and all stream subscriptions. */
    destroy(): void {
        if (this.#disposed) return;
        this.#disposed = true;
        this.#unsubscribe();
        this.#connection.dispose();
    }
}

const context = createContext<BuilderHub>('BuilderHubContext');

/** Creates the shared connection, publishes it to descendants and disposes it with the provider. */
export function provideBuilderHubContext(options?: BuilderHubOptions): BuilderHub {
    const hub = new BuilderHub(options);
    context.set(hub);
    hub.connect();
    onDestroy(() => hub.destroy());
    return hub;
}

/** Reads the hub published by {@link provideBuilderHubContext}. */
export function getBuilderHubContext(): BuilderHub {
    const hub = context.tryGet();
    if (!hub) {
        throw new Error('BuilderHubContext was not provided: call provideBuilderHubContext in the region layout.');
    }
    return hub;
}
