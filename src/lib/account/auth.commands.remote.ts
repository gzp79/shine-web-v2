// Commands that need a live session. Components never import this file: they use `auth.commands.ts`
// (enforced by lint), which sends the user to login when one of these meets an expired session.
import { command, getRequestEvent, requested } from '$app/server';
import z from 'zod';
import { logAPI } from '#lib/loggers';
import { authApiRoutes } from '#lib/server/api/authApiRoutes';
import { getPassThroughHeaders, unauthorizedAsError } from '#lib/server/utils';
import { createFetchError, retryWithBackoff } from '#lib/utils';
import { queryActiveTokens, queryLinkedIdentities } from './auth.remote';

export const revokeToken = command(
    z.string(),
    unauthorizedAsError(async (tokenHash: string) => {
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
    })
);

export const unlinkIdentity = command(
    z.object({
        provider: z.string(),
        providerUserId: z.string()
    }),
    unauthorizedAsError(async (params: { provider: string; providerUserId: string }) => {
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
    })
);

export const startEmailConfirmation = command(
    unauthorizedAsError(async () => {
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
    })
);

export const startEmailChange = command(
    z.email(),
    unauthorizedAsError(async (newEmail: string) => {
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
    })
);

export const completeEmailOperation = command(
    z.string(),
    unauthorizedAsError(async (token: string) => {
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
    })
);
