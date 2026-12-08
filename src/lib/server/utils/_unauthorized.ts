import { config } from '#config';
import { type RequestEvent, redirect } from '@sveltejs/kit';
import { sanitizeLocalUrl, toQueryString } from '#lib/utils';

const LOGIN_PATH = '/login';

/// The page that made a remote call, as a local path; `undefined` when the `Referer` is absent,
/// foreign or not a local path. Never trusted beyond `sanitizeLocalUrl`.
export function callerPageUrl(request: Request): string | undefined {
    const referer = request.headers.get('referer');
    if (!referer) return undefined;
    try {
        const url = new URL(referer);
        if (url.origin !== new URL(config.webUrl).origin) return undefined;
        return sanitizeLocalUrl(url.pathname + url.search) ?? undefined;
    } catch {
        return undefined;
    }
}

/// Fast-fail for a dead session: an identity call that answers `401` while serving a remote function
/// ends in a redirect to the login page, instead of an error card that waits for the next session
/// check. Remote functions that turn `401` into a value themselves (`queryCurrentUserInfo`,
/// `renewSession`) opt out with `locals.allowUnauthorized`.
export function redirectUnauthorizedRemote(event: RequestEvent, request: Request, response: Response): void {
    if (response.status !== 401 || !event.isRemoteRequest || event.locals.allowUnauthorized) return;
    if (new URL(request.url).origin !== new URL(config.identityUrl).origin) return;

    const query = toQueryString({ returnUrl: callerPageUrl(event.request), hint: 'login-expired', prompt: 'true' });
    redirect(303, LOGIN_PATH + query);
}
