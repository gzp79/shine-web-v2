import type { CurrentUser } from './authContext.svelte';

/** Percentage of the session lifetime reserved for completing renewal before expiry. */
const SESSION_RENEWAL_BUFFER_PERCENT = 25;
/** Used while the session length is unknown (anonymous, not loaded). */
const FALLBACK_REFRESH_INTERVAL_MS = 15 * 60 * 1000;

/** Time to the next session refresh, derived from the session time the server reports. */
export function sessionRefreshInterval(user: CurrentUser | undefined, active = true): number {
    if (!user?.authenticated) return FALLBACK_REFRESH_INTERVAL_MS;
    return user.remainingSessionTime * 1000 * (active ? 1 - SESSION_RENEWAL_BUFFER_PERCENT / 100 : 1);
}
