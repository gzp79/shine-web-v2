import type { StreamHub } from '#shared/stream-client';
import { createContext } from '#lib/ui/utils';
import { getBuilderHubContext } from './hub.svelte';

/** The website's stream contract is the shared, host-owned connection. */
export type { StreamHub, StreamListener, StreamSubscription } from '#shared/stream-client';
export type StreamTransport = StreamHub;

const context = createContext<StreamHub>('BuilderStreamHubContext');

/** Publishes the host connection to stream consumers; the host retains connection lifetime. */
export function provideBuilderStreamHubContext(): StreamHub {
    const hub = getBuilderHubContext();
    context.set(hub);
    return hub;
}

/** Reads the shared stream hub published by {@link provideBuilderStreamHubContext}. */
export function getBuilderStreamHubContext(): StreamHub {
    const streams = context.tryGet();
    if (!streams) {
        throw new Error(
            'BuilderStreamHubContext was not provided: call provideBuilderStreamHubContext in the region layout.'
        );
    }
    return streams;
}
