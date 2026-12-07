import { command, getRequestEvent, query } from '$app/server';
import z from 'zod';
import { logAPI } from '#lib/loggers';
import { CsrfTokenSchema, CurrentUserSchema, ProviderSchema, authApiRoutes } from '#lib/server/api/authApiRoutes';
import { getPassThroughHeaders, sanitizedReturnUrl } from '#lib/server/utils';
import { createFetchError, parseResponse, retryWithBackoff } from '#lib/utils';
import type { CurrentUser } from './authContext.svelte';

export const queryDeleteCsrfToken = query(async () => {
    const { fetch, locals } = getRequestEvent();
    locals.noStore = true;
    const headers = getPassThroughHeaders();
    headers.set('Cache-Control', 'no-store');
    const response = await fetch(authApiRoutes.deleteCsrfToken(), {
        method: 'GET',
        headers,
        cache: 'no-store'
    });

    if (!response.ok) {
        const err = await createFetchError(response, 'Failed to get account deletion token');
        logAPI.error('queryDeleteCsrfToken failed', err);
        throw err;
    }

    return await parseResponse(CsrfTokenSchema, response);
});

export const queryExternalLoginProviders = query(async (): Promise<string[]> => {
    logAPI.log('getExternalLoginProviders...');
    const url = authApiRoutes.providers();
    const { fetch } = getRequestEvent();
    const headers = getPassThroughHeaders();

    return await retryWithBackoff(async (retry) => {
        const response = await fetch(url, {
            method: 'GET',
            headers
        });

        if (!response.ok) {
            const err = await createFetchError(response, 'Failed to get external login providers');
            logAPI.error(`getExternalLoginProviders failed, retry ${retry.current}/${retry.limit}`, err);
            if (response.status >= 500) {
                return retry(err);
            } else {
                throw err;
            }
        }

        const tokens = await parseResponse(ProviderSchema, response);
        logAPI.log('getExternalLoginProviders completed,', tokens);
        return tokens.providers;
    });
});

export const querySanitizedReturnUrl = query(
    z.string().optional().nullable(),
    async (rawUrl: string | null | undefined): Promise<string> => {
        return sanitizedReturnUrl(rawUrl) ?? '/game';
    }
);

function toCurrentUser(user: z.infer<typeof CurrentUserSchema>): CurrentUser {
    return {
        authenticated: true,
        id: user.userId,
        isLinked: user.isLinked,
        name: user.name,
        email: user.details.email || '',
        isEmailVerified: user.isEmailConfirmed,
        createdAt: user.details.createdAt,
        remainingSessionTime: user.remainingSessionTime
    };
}

export const queryCurrentUserInfo = query(async (): Promise<CurrentUser> => {
    logAPI.log('getCurrentUser...');
    const url = authApiRoutes.myInfo();
    const { fetch, locals } = getRequestEvent();
    locals.allowUnauthorized = true;
    const headers = getPassThroughHeaders();
    const params = new URLSearchParams({ method: 'full' });

    return await retryWithBackoff(async (retry) => {
        const response = await fetch(url + '?' + params, {
            method: 'GET',
            headers
        });
        if (response.ok) {
            const user = await parseResponse(CurrentUserSchema, response);
            logAPI.info('getCurrentUser completed');
            return toCurrentUser(user);
        } else if (response.status == 401) {
            logAPI.info('getCurrentUser failed with 401');
            return { authenticated: false };
        } else {
            const err = await createFetchError(response, 'Failed to get current user');
            logAPI.error(`getCurrentUser failed, retry ${retry.current}/${retry.limit}`, err);
            return retry(err);
        }
    });
});

/**
 * Extends the session and returns the current user info.
 * On error:
 *  - `401` means the session is gone and is answered as unauthenticated, never retried;
 *  - `5xx` mean a transient error and will be retried
 */
export const renewSession = command(async (): Promise<CurrentUser> => {
    logAPI.log('renewSession...');
    const url = authApiRoutes.refreshSession();
    const { fetch, locals } = getRequestEvent();
    locals.allowUnauthorized = true;
    const headers = getPassThroughHeaders();

    return await retryWithBackoff(async (retry) => {
        const response = await fetch(url, { method: 'POST', headers });
        if (response.ok) {
            const user = await parseResponse(CurrentUserSchema, response);
            logAPI.info('renewSession completed');
            return toCurrentUser(user);
        } else if (response.status == 401) {
            logAPI.info('renewSession failed with 401, the session is gone');
            return { authenticated: false };
        } else {
            const err = await createFetchError(response, 'Failed to renew session');
            logAPI.error(`renewSession failed, retry ${retry.current}/${retry.limit}`, err);
            if (response.status >= 500) {
                return retry(err);
            } else {
                throw err;
            }
        }
    });
});

const LinkedIdentitySchema = z.object({
    userId: z.string(),
    provider: z.string(),
    providerUserId: z.string(),
    linkedAt: z.iso.datetime().transform((dt) => new Date(dt)),
    name: z.string().nullable(),
    email: z.string().nullable()
});
export type LinkedIdentity = z.infer<typeof LinkedIdentitySchema>;

const LinkedIdentitiesSchema = z.object({
    links: z.array(LinkedIdentitySchema)
});
export type LinkedIdentities = z.infer<typeof LinkedIdentitiesSchema>;

export const queryLinkedIdentities = query(async (): Promise<LinkedIdentity[]> => {
    logAPI.log('getLinkedIdentities...');
    const url = authApiRoutes.linkedIdentities();
    const { fetch } = getRequestEvent();
    const headers = getPassThroughHeaders();

    return await retryWithBackoff(async (retry) => {
        const response = await fetch(url, {
            method: 'GET',
            headers
        });

        if (!response.ok) {
            const err = await createFetchError(response, 'Failed to get linked identities');
            logAPI.error(`getLinkedIdentities failed, retry ${retry.current}/${retry.limit}`, err);
            if (response.status >= 500) {
                return retry(err);
            } else {
                throw err;
            }
        }

        const identities = await parseResponse(LinkedIdentitiesSchema, response);
        logAPI.log('getLinkedIdentities completed,', identities);
        return identities.links;
    });
});

const ActiveSessionSchema = z.object({
    userId: z.string(),
    tokenHash: z.string(),
    fingerprint: z.string(),
    createdAt: z.iso.datetime().transform((dt) => new Date(dt)),
    agent: z.string(),
    country: z.string().nullable(),
    region: z.string().nullable(),
    city: z.string().nullable()
});
export type ActiveSession = z.infer<typeof ActiveSessionSchema>;

const ActiveSessionsSchema = z.object({
    sessions: z.array(ActiveSessionSchema)
});
export type ActiveSessions = z.infer<typeof ActiveSessionsSchema>;

export const queryActiveSessions = query(async (): Promise<ActiveSession[]> => {
    logAPI.log('getActiveSessions...');
    const url = authApiRoutes.activeSessions();
    const { fetch } = getRequestEvent();
    const headers = getPassThroughHeaders();

    return await retryWithBackoff(async (retry) => {
        const response = await fetch(url, {
            method: 'GET',
            headers
        });

        if (!response.ok) {
            const err = await createFetchError(response, 'Failed to get active sessions');
            logAPI.error(`getActiveSessions failed, retry ${retry.current}/${retry.limit}`, err);
            if (response.status >= 500) {
                return retry(err);
            } else {
                throw err;
            }
        }

        const sessions = await parseResponse(ActiveSessionsSchema, response);
        logAPI.log('getActiveSessions completed,', sessions);
        return sessions.sessions;
    });
});

const TokenKindSchema = z.enum(['singleAccess', 'persistent', 'access', 'emailAccess']);
export type TokenKind = z.infer<typeof TokenKindSchema>;

const ActiveTokenSchema = z.object({
    userId: z.string(),
    tokenHash: z.string(),
    kind: TokenKindSchema,
    createdAt: z.iso.datetime().transform((dt) => new Date(dt)),
    expireAt: z.iso.datetime().transform((dt) => new Date(dt)),
    isExpired: z.boolean(),
    agent: z.string(),
    country: z.string().nullable(),
    region: z.string().nullable(),
    city: z.string().nullable()
});
export type ActiveToken = z.infer<typeof ActiveTokenSchema>;

const ActiveTokensSchema = z.object({
    tokens: z.array(ActiveTokenSchema)
});
export type ActiveTokens = z.infer<typeof ActiveTokensSchema>;

export const queryActiveTokens = query(async (): Promise<ActiveToken[]> => {
    logAPI.log('getActiveTokens...');
    const url = authApiRoutes.activeTokens();
    const { fetch } = getRequestEvent();
    const headers = getPassThroughHeaders();

    return await retryWithBackoff(async (retry) => {
        const response = await fetch(url, {
            method: 'GET',
            headers
        });

        if (!response.ok) {
            const err = await createFetchError(response, 'Failed to get active tokens');
            logAPI.error(`getActiveTokens failed, retry ${retry.current}/${retry.limit}`, err);
            if (response.status >= 500) {
                return retry(err);
            } else {
                throw err;
            }
        }

        const tokens = await parseResponse(ActiveTokensSchema, response);
        logAPI.log('getActiveTokens completed,', tokens);
        return tokens.tokens;
    });
});
