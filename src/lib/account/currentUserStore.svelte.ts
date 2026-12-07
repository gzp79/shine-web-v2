import { browser } from '$app/env';
import { refreshAll } from '$app/navigation';
import type { RemoteQuery } from '$app/server';
import { logUser } from '#lib/loggers';
import {
    type AppError,
    type AutoRefresh,
    type AutoRefreshOptions,
    type QueryLike,
    WrappedPromise,
    autoRefresh
} from '#lib/utils';
import { queryCurrentUserInfo, renewSession } from './auth.remote';
import type { CurrentUser } from './authContext.svelte';
import { sessionRefreshInterval } from './sessionRefresh';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export type CurrentUserStoreOptions = AutoRefreshOptions;
export type CurrentUserStore = Omit<QueryLike<CurrentUser>, 'refresh'> &
    AutoRefresh & {
        reloadUserInfo: () => Promise<void>;
        renewSession: () => Promise<void>;
    };

/// The user store for server side, that disables any use query and always returns unauthenticated user.
/// This is to prevent any accidental use of user store in server side code, which may cause leaking of user information to other users.
class ServerCurrentUserStore extends WrappedPromise<CurrentUser> implements CurrentUserStore {
    protected readonly _promise = Promise.resolve({ authenticated: false } satisfies CurrentUser);

    get loading(): boolean {
        return false;
    }

    get error() {
        return undefined;
    }

    get current() {
        return { authenticated: false } satisfies CurrentUser;
    }

    get lastUpdate() {
        return new Date(Date.now());
    }

    get timeToRefresh() {
        return 0;
    }

    reloadUserInfo() {
        return Promise.resolve();
    }

    renewSession() {
        return Promise.resolve();
    }
}

/// The user store for browser side. Refresh the session while user is active.
class BrowserCurrentUserStore extends WrappedPromise<CurrentUser> implements CurrentUserStore {
    protected readonly _promise: RemoteQuery<CurrentUser>;
    private readonly _autoRefresh: AutoRefresh;
    private _lastIdentity: string | null = null;
    private _activeSinceRefresh = $state(false);
    private _inflight: { kind: 'read' | 'renew'; promise: Promise<void> } | null = null;

    constructor(options?: CurrentUserStoreOptions) {
        super();

        this._promise = queryCurrentUserInfo();
        this._autoRefresh = autoRefresh(
            async (reason) => {
                if (reason === 'visible' || !this._activeSinceRefresh || !this.current?.authenticated) {
                    // Reading session info detects expiry without extending an idle session.
                    await this.reloadUserInfo();
                } else {
                    await this.renewSession();
                }
            },
            () => !this.loading,
            {
                ...options,
                maxTTL:
                    options?.maxTTL ?? (() => sessionRefreshInterval(this._promise.current, this._activeSinceRefresh))
            }
        );

        // Listen to browser events to mark the user as active
        $effect(() => {
            const markActive = () => (this._activeSinceRefresh = true);
            for (const type of ACTIVITY_EVENTS) {
                window.addEventListener(type, markActive, { passive: true });
            }
            return () => {
                for (const type of ACTIVITY_EVENTS) {
                    window.removeEventListener(type, markActive);
                }
            };
        });

        // When a background refresh reveals a different identity - the user
        // switched accounts, logged in, or the session expired - re-run every
        // active remote function so the page drops the previous user's data.
        $effect(() => {
            const user = this._promise.current;
            if (!user) return;

            const identity = user.authenticated ? `user:${user.id}` : 'anonymous';
            if (this._lastIdentity !== null && this._lastIdentity !== identity && identity !== 'anonymous') {
                // Only refresh when switching between authenticated identities — going anonymous
                // means the auth layout will redirect away, so invalidating here would race with goto.
                logUser.log('Identity changed, refreshing all queries');
                void refreshAll();
            }
            this._lastIdentity = identity;
        });
    }

    get loading(): boolean {
        return this._promise.loading;
    }

    get error() {
        return this._promise.error as AppError | undefined;
    }

    get current() {
        return this._promise.current;
    }

    get lastUpdate() {
        return this._autoRefresh.lastUpdate;
    }

    get timeToRefresh() {
        return this._autoRefresh.timeToRefresh;
    }

    /// Re-reads user info without extending the session.
    reloadUserInfo() {
        return this._serialized('read', () => this._promise.refresh());
    }

    /// Extends the session and takes the answer as the current user.
    renewSession() {
        return this._serialized('renew', async () => {
            this._activeSinceRefresh = false;
            try {
                this._promise.set(await renewSession());
            } catch (err) {
                this._activeSinceRefresh = true;
                throw err;
            }
        });
    }

    /// Keeps one session request in flight, so answers cannot arrive out of order and a stale read
    /// cannot overwrite a newer renewal. A read joins whatever is running (a renewal answers with the
    /// current user too), a renewal joins a renewal and otherwise waits for the running read, because
    /// only a renewal extends the session.
    private _serialized(kind: 'read' | 'renew', task: () => Promise<void>): Promise<void> {
        const current = this._inflight;
        if (current && (kind === 'read' || current.kind === kind)) return current.promise;

        const promise: Promise<void> = (async () => {
            // The result of the running read is not needed here, only that it is over.
            if (current) await current.promise.catch(() => {});
            await task();
        })().finally(() => {
            if (this._inflight?.promise === promise) this._inflight = null;
        });
        this._inflight = { kind, promise };
        return promise;
    }
}

export function createCurrentUserStore(options?: CurrentUserStoreOptions): CurrentUserStore {
    return browser ? new BrowserCurrentUserStore(options) : new ServerCurrentUserStore();
}
