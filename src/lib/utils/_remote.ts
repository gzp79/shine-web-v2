import type { RemoteCommand, RemoteQueryUpdate } from '$app/server';
import { loginPageUrl } from './_error';
import { currentLocationUrl } from './_url';

/// A `401` carried by an error from a remote function: a thrown `error(401)` arrives as an `HttpError`.
export function isUnauthorizedError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'status' in error && error.status === 401;
}

/// Awaits a remote command, the only remote kind that cannot redirect. The identity service answers
/// `401` only for an expired session, so the user is sent to login right away. The error is rethrown
/// so the caller's own error handling still runs while the page unloads.
export async function guardSession<T>(call: PromiseLike<T>): Promise<T> {
    try {
        return await call;
    } catch (error) {
        if (isUnauthorizedError(error)) {
            window.location.replace(loginPageUrl({ returnUrl: currentLocationUrl(), hint: 'login-expired' }));
        }
        throw error;
    }
}

/// Wraps a remote command with `guardSession`, keeping `.updates()`. The result is awaited lazily, so
/// the guard attaches to whichever promise the caller ends up awaiting. Pair it with
/// `unauthorizedAsError` on the server, which makes the command throw `error(401)`. Commands live in
/// `<feature>.commands.remote.ts` and are wrapped in `<feature>.commands.ts`.
export function guarded<Input, Output>(command: RemoteCommand<Input, Output>) {
    return (arg: Input) => {
        const pending = command(arg as Parameters<typeof command>[0]);
        return {
            then: <R1 = Output, R2 = never>(
                onfulfilled?: ((value: Output) => R1 | PromiseLike<R1>) | null,
                onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null
            ) => guardSession(pending).then(onfulfilled, onrejected),
            updates: (...updates: RemoteQueryUpdate[]) => guardSession(pending.updates(...updates))
        };
    };
}
