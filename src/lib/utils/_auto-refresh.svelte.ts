import { SvelteDate } from 'svelte/reactivity';
import { logAPI } from '#lib/loggers';

export type AutoRefreshReason = 'ttl' | 'visible';

export type AutoRefreshOptions = {
    /** Refresh if the query is older than the given time-to-live in ms (default: 60000). A getter is re-read reactively. */
    maxTTL?: number | (() => number);
    /** Interval in milliseconds for updating reactive age property (default: 500) */
    ageCheckInterval?: number;
    /** How long to wait before retrying after a failed refresh, in ms (default: 30000) */
    retryDelay?: number;
};

export type AutoRefresh = {
    /** The timestamp of the last successful update */
    readonly lastUpdate: Date;
    /** The time-to-refresh in milliseconds until the next refresh is needed */
    readonly timeToRefresh: number;
};

/**
 * Automatically refreshes a query based on its age and the document visibility state.
 *
 * This sets up reactive tracking of the age of the query data, and triggers
 * the provided refresh function when the data is older than the specified TTL.
 * It also handles pausing the age tracking when the document is not visible,
 * and forces a refresh when the document becomes visible again.
 *
 * @param refresh - Function to call with `ttl` for scheduled refreshes or `visible` for tab-return checks.
 * @param canRefresh - Optional reactive getter that gates refreshes; treated as `true` when omitted.
 * @param options - Configuration options for TTL and age check interval.
 * @returns The last successful update time and time until the next refresh.
 */
export function autoRefresh(
    refresh: (reason: AutoRefreshReason) => Promise<void>,
    canRefresh?: () => boolean,
    options?: AutoRefreshOptions
) {
    const { maxTTL: maxTTLOption = 60000, ageCheckInterval = 500, retryDelay = 30000 } = options ?? {};
    const getMaxTTL = () => (typeof maxTTLOption === 'function' ? maxTTLOption() : maxTTLOption);

    const uniqueId = crypto.randomUUID();
    let interval: NodeJS.Timeout | null = null;
    let lastUpdate = $state(Date.now());
    let currentTime = $state(Date.now());
    let isRefreshing = $state(false);
    let refreshReason: AutoRefreshReason = 'ttl';
    const lastUpdateDate = $derived(new SvelteDate(lastUpdate));
    const maxTTL = $derived(getMaxTTL());
    const timeToRefresh = $derived(Math.clamp(maxTTL - (currentTime - lastUpdate), 0, maxTTL));
    const refreshAllowed = $derived(canRefresh?.() ?? true);

    const _startTimer = () => {
        if (!interval) {
            interval = setInterval(() => {
                currentTime = Date.now();
            }, ageCheckInterval);
        }
    };

    const _stopTimer = () => {
        if (interval) {
            clearInterval(interval);
            interval = null;
        }
    };

    // Update current time periodically for reactive age
    $effect(() => {
        const onVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                // When tab becomes visible, make age reflect an expired TTL to trigger immediate refresh
                logAPI.log(`[${uniqueId}] Tab visible, forcing refresh`);
                refreshReason = 'visible';
                lastUpdate = Date.now() - maxTTL - 1000;
                _startTimer();
            } else {
                logAPI.log(`[${uniqueId}] Tab hidden, pausing age timer`);
                _stopTimer();
                lastUpdate = Date.now();
            }
        };

        if (document.visibilityState !== 'hidden') {
            _startTimer();
        }
        document.addEventListener('visibilitychange', onVisibilityChange);

        return () => {
            _stopTimer();
            document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    });

    // Reactive TTL-based refresh: watch age and trigger refresh when TTL expires
    $effect(() => {
        if (timeToRefresh <= 0 && refreshAllowed && !isRefreshing) {
            const reason = refreshReason;
            refreshReason = 'ttl';
            logAPI.trace(`[${uniqueId}] Refreshing query (${reason})`);
            isRefreshing = true;
            refresh(reason)
                .then(() => {
                    logAPI.trace(`[${uniqueId}] Query refreshed successfully`);
                    lastUpdate = Date.now();
                })
                .catch((err) => {
                    // A failed visibility check must not turn into a renewal on retry.
                    if (reason === 'visible') refreshReason = 'visible';
                    const effectiveRetryDelay = Math.clamp(retryDelay, 0, maxTTL);
                    logAPI.error(`[${uniqueId}] Query refresh failed, retrying in ${effectiveRetryDelay}ms`, err);
                    lastUpdate = Date.now() - maxTTL + effectiveRetryDelay;
                })
                .finally(() => {
                    isRefreshing = false;
                });
        }
    });

    return {
        get lastUpdate(): Date {
            return lastUpdateDate;
        },
        get timeToRefresh(): number {
            return timeToRefresh;
        }
    };
}
