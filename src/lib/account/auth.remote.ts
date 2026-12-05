import { command, getRequestEvent, query, requested } from '$app/server';
import z from 'zod';
import { logAPI } from '#lib/loggers';
import { CurrentUserSchema, ProviderSchema, authApiRoutes } from '#lib/server/api/authApiRoutes';
import { getPassThroughHeaders, sanitizedReturnUrl } from '#lib/server/utils';
import { createFetchError, parseResponse, retryWithBackoff } from '#lib/utils';
import type { CurrentUser } from './authContext.svelte';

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
    const { fetch } = getRequestEvent();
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
export const refreshSession = command(async (): Promise<CurrentUser> => {
    logAPI.log('refreshSession...');
    const url = authApiRoutes.refreshSession();
    const { fetch } = getRequestEvent();
    const headers = getPassThroughHeaders();

    return await retryWithBackoff(async (retry) => {
        const response = await fetch(url, { method: 'POST', headers });
        if (response.ok) {
            const user = await parseResponse(CurrentUserSchema, response);
            logAPI.info('refreshSession completed');
            return toCurrentUser(user);
        } else if (response.status == 401) {
            logAPI.info('refreshSession failed with 401, the session is gone');
            return { authenticated: false };
        } else {
            const err = await createFetchError(response, 'Failed to refresh session');
            logAPI.error(`refreshSession failed, retry ${retry.current}/${retry.limit}`, err);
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

export const revokeToken = command(z.string(), async (tokenHash: string) => {
    logAPI.log('revokeToken...');
    const url = authApiRoutes.revokeToken(tokenHash);
    const { fetch } = getRequestEvent();
    const headers = getPassThroughHeaders();

    await retryWithBackoff(async (retry) => {
        const response = await fetch(url, {
            method: 'DELETE',
            headers
        });

        if (!response.ok) {
            const err = await createFetchError(response, 'Failed to revoke token');
            logAPI.error(`revokeToken failed, retry ${retry.current}/${retry.limit}`, err);
            if (response.status >= 500) {
                return retry(err);
            } else {
                throw err;
            }
        }

        logAPI.log('revokeToken completed');
    });

    await requested(queryActiveTokens, 1).refreshAll();
});

export const unlinkIdentity = command(
    z.object({
        provider: z.string(),
        providerUserId: z.string()
    }),
    async (params: { provider: string; providerUserId: string }) => {
        logAPI.log('unlinkIdentity...', params);
        const url = authApiRoutes.unlinkIdentity(params.provider, params.providerUserId);
        const { fetch } = getRequestEvent();
        const headers = getPassThroughHeaders();

        await retryWithBackoff(async (retry) => {
            const response = await fetch(url, {
                method: 'DELETE',
                headers
            });

            if (!response.ok) {
                const err = await createFetchError(response, 'Failed to unlink identity');
                logAPI.error(`unlinkIdentity failed, retry ${retry.current}/${retry.limit}`, err);
                if (response.status >= 500) {
                    return retry(err);
                } else {
                    throw err;
                }
            }

            logAPI.log('unlinkIdentity completed');
        });

        await requested(queryLinkedIdentities, 1).refreshAll();
    }
);

export const startEmailConfirmation = command(async () => {
    logAPI.log('startEmailConfirmation...');
    const url = authApiRoutes.startEmailConfirmationUrl();
    const { fetch } = getRequestEvent();
    const headers = getPassThroughHeaders();

    return await retryWithBackoff(async (retry) => {
        const response = await fetch(url, {
            method: 'POST',
            headers
        });

        if (!response.ok) {
            const err = await createFetchError(response, 'Failed to start email confirmation');
            logAPI.error(`startEmailConfirmation failed, retry ${retry.current}/${retry.limit}`, err);
            if (response.status >= 500) {
                return retry(err);
            } else {
                throw err;
            }
        }

        logAPI.log('startEmailConfirmation completed');
    });
});

export const startEmailChange = command(z.email(), async (newEmail: string) => {
    logAPI.log('startEmailChange...');
    const url = authApiRoutes.startEmailChange();
    const { fetch } = getRequestEvent();
    const headers = getPassThroughHeaders();
    headers.set('Content-Type', 'application/json');

    return await retryWithBackoff(async (retry) => {
        const response = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ email: newEmail })
        });

        if (!response.ok) {
            const err = await createFetchError(response, 'Failed to start email change');
            logAPI.error(`startEmailChange failed, retry ${retry.current}/${retry.limit}`, err);
            if (response.status >= 500) {
                return retry(err);
            } else {
                throw err;
            }
        }

        logAPI.log('startEmailChange completed');
    });
});

export const completeEmailOperation = command(z.string(), async (token: string) => {
    logAPI.log('completeEmailOperation...');
    const url = authApiRoutes.completeEmailOperation({ token });
    const { fetch } = getRequestEvent();
    const headers = getPassThroughHeaders();

    return await retryWithBackoff(async (retry) => {
        const response = await fetch(url, {
            method: 'POST',
            headers
        });

        if (!response.ok) {
            const err = await createFetchError(response, 'Failed to complete email operation');
            logAPI.error(`completeEmailOperation failed, retry ${retry.current}/${retry.limit}`, err);
            if (response.status >= 500) {
                return retry(err);
            } else {
                throw err;
            }
        }

        logAPI.log('completeEmailOperation completed');
    });
});
