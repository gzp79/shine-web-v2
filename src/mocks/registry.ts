// src/mocks/registry.ts
/*
 * Registry Migration: Adding defaultParams structure
 * Old: registry = { mockName: () => handler }
 * New: registry = { mockName: { factory: (params) => handler, defaultParams: {...} } }
 */
import {
    activeTokensUnauthorizedHandler,
    completeEmailOperationFailureHandler,
    completeEmailOperationHandler,
    defaultActiveSessions,
    defaultActiveTokens,
    defaultLinkedIdentities,
    deleteCsrfTokenFailureHandler,
    deleteCsrfTokenHandler,
    revokeTokenFailureHandler,
    revokeTokenHandler,
    revokeTokenUnauthorizedHandler,
    startEmailChangeHandler,
    startEmailConfirmationHandler,
    unlinkIdentityHandler
} from './data/account/mocks';
import { defaultProviders } from './data/providers/mocks';
import {
    defaultGuestUser,
    defaultPublicUserInfo,
    guestSessionRefreshHandler,
    publicUserInfoUnauthorized,
    sessionRefreshExpiredHandler,
    sessionRefreshHandler,
    sessionRefreshUnavailableHandler,
    sessionUserHandler,
    unauthorizedUser,
    unverifiedUserHandler,
    verifiedUserHandler
} from './data/users/mock';
import { withDelay, withIdentityDown } from './middleware';

// Registry of all mock handlers for easy reference in tests and mock control API
export const registry = {
    defaultProviders: { factory: () => defaultProviders },
    unauthorizedUser: { factory: () => unauthorizedUser },
    defaultGuestUser: { factory: () => defaultGuestUser },
    sessionUser: {
        factory: (params: { remainingSessionTime: number; name: string }) =>
            sessionUserHandler(params.remainingSessionTime, params.name),
        defaultParams: { remainingSessionTime: 3, name: 'SessionGuest' }
    },
    guestSessionRefresh: {
        factory: (params: { remainingSessionTime: number; name: string }) =>
            guestSessionRefreshHandler(params.remainingSessionTime, params.name),
        defaultParams: { remainingSessionTime: 6, name: 'RenewedGuest' }
    },
    verifiedUser: { factory: () => verifiedUserHandler },
    unverifiedUser: { factory: () => unverifiedUserHandler },
    sessionRefresh: { factory: () => sessionRefreshHandler },
    sessionRefreshExpired: { factory: () => sessionRefreshExpiredHandler },
    sessionRefreshUnavailable: { factory: () => sessionRefreshUnavailableHandler },
    defaultPublicUserInfo: { factory: () => defaultPublicUserInfo },
    publicUserInfoUnauthorized: { factory: () => publicUserInfoUnauthorized },
    withIdentityDown: { factory: () => withIdentityDown },
    withDelay: {
        factory: (params: { ms: number }) => withDelay(params.ms),
        defaultParams: { ms: 5000 }
    },
    defaultActiveSessions: { factory: () => defaultActiveSessions },
    defaultActiveTokens: { factory: () => defaultActiveTokens },
    defaultLinkedIdentities: { factory: () => defaultLinkedIdentities },
    deleteCsrfToken: {
        factory: (params: { token: string; ttl: number }) => deleteCsrfTokenHandler(params.token, params.ttl),
        defaultParams: { token: 'mock-delete-csrf-token', ttl: 300 }
    },
    deleteCsrfTokenFailure: {
        factory: (params: { status: number }) => deleteCsrfTokenFailureHandler(params.status),
        defaultParams: { status: 503 }
    },
    revokeTokenHandler: { factory: () => revokeTokenHandler },
    revokeTokenFailure: { factory: () => revokeTokenFailureHandler },
    revokeTokenUnauthorized: { factory: () => revokeTokenUnauthorizedHandler },
    activeTokensUnauthorized: { factory: () => activeTokensUnauthorizedHandler },
    unlinkIdentityHandler: { factory: () => unlinkIdentityHandler },
    startEmailConfirmationHandler: { factory: () => startEmailConfirmationHandler },
    startEmailChangeHandler: { factory: () => startEmailChangeHandler },
    completeEmailOperationHandler: { factory: () => completeEmailOperationHandler },
    completeEmailOperationFailure: { factory: () => completeEmailOperationFailureHandler }
};

// Infer the MockHandlers type from the registry
export type MockHandlers = {
    [K in keyof typeof registry]: 'defaultParams' extends keyof (typeof registry)[K]
        ? (typeof registry)[K]['defaultParams']
        : void;
};
