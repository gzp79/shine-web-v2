import { resolve } from '$app/paths';
import { redirect } from '@sveltejs/kit';
import { logUser } from '#lib/loggers';
import { errorList, errorPageUrl, loginPageUrl, toQueryString } from '#lib/utils';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) => {
    const errorType = url.searchParams.get('errorType');
    switch (errorType) {
        case 'auth-invalid-csrf':
        case 'auth-not-confirmed':
        case 'auth-input-error':
            return redirect(303, resolve('/(auth)/account') + toQueryString({ deleteError: errorType }));
        case 'auth-login-required':
        case 'auth-session-expired':
        case 'auth-token-expired':
            return redirect(
                303,
                loginPageUrl({
                    returnUrl: resolve('/(auth)/account'),
                    hint: errorType === 'auth-login-required' ? undefined : 'login-expired',
                    prompt: true,
                    errorType
                })
            );
        default: {
            const knownError = errorList.find((type) => type === errorType);
            // The value comes from the query string: log it only when known, otherwise a bounded, printable form.
            logUser.error('Account deletion failed', {
                errorType: knownError ?? `unrecognized:${(errorType ?? '').slice(0, 64).replace(/[^\x20-\x7e]/g, '?')}`
            });
            return redirect(303, errorPageUrl(knownError ?? 'internal-error', resolve('/(auth)/account')));
        }
    }
};
