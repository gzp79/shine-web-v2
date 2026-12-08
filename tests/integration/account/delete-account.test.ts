import type { Page } from '@playwright/test';
import guestUser from '../../../src/mocks/data/users/guestUser.json' with { type: 'json' };
import verifiedUser from '../../../src/mocks/data/users/verifiedUser.json' with { type: 'json' };
import { expect, test } from '../../fixtures/mock';
import { interceptIdentityAuth } from '../../helpers/auth-intercept';
import { simulateTabRefocus } from '../../helpers/page-lifecycle';
import { RequestGate } from '../../helpers/request-gate';

const MOCK_USERNAME = guestUser.name;

/// `resolve()` yields paths relative to the served route on the server (`../account`), so a target
/// carried in a query parameter is resolved against the URL of the response that emitted it.
const returnPath = (url: URL, emittedBy: string | URL): string =>
    new URL(url.searchParams.get('returnUrl') ?? '', emittedBy).pathname;

/// The token failure card. `/account` carries other alerts (the unlinked-account notice), so a bare
/// `alert` role is ambiguous.
const tokenError = (page: Page) => page.getByRole('alert').filter({ hasText: 'Something went wrong' });

/// Types the username, opens the confirmation dialog and confirms it: the flow every deletion starts with.
async function confirmDeletion(page: Page): Promise<void> {
    await page.getByPlaceholder(MOCK_USERNAME).fill(MOCK_USERNAME);
    await page.getByRole('button', { name: 'Delete Account', exact: true }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
}

test('delete account submits a native POST without client revalidation, with fields only in the body', async ({
    page
}) => {
    const requests: string[] = [];
    page.on('request', (request) => {
        requests.push(new URL(request.url()).pathname);
    });
    await interceptIdentityAuth(page, (url, request) => {
        expect(url.pathname).toMatch(/\/auth\/delete$/);
        expect(url.search).toBe('');
        expect(request.method()).toBe('POST');
        expect(request.isNavigationRequest()).toBe(true);
        expect(request.headers()['content-type']).toContain('application/x-www-form-urlencoded');
        const fields = new URLSearchParams(request.postData()!);
        expect(Object.fromEntries(fields)).toEqual({
            csrfToken: 'mock-delete-csrf-token',
            confirmation: MOCK_USERNAME,
            redirectUrl: new URL('/public/account-deleted', page.url()).href,
            errorUrl: new URL('/account/delete-error', page.url()).href
        });
        expect(requests.filter((path) => path.endsWith('/queryCurrentUserInfo'))).toHaveLength(0);
        expect(requests.filter((path) => path.endsWith('/queryDeleteCsrfToken'))).toHaveLength(0);
        return { redirect: fields.get('redirectUrl')! };
    });

    await page.goto('/account');

    await test.step('type confirmation and open dialog', async () => {
        const input = page.getByPlaceholder(MOCK_USERNAME);
        await input.fill(MOCK_USERNAME);

        const deleteButton = page.getByRole('button', { name: 'Delete Account' });
        await expect(deleteButton).toBeEnabled();
        await deleteButton.click();

        await expect(page.getByText('Delete Account Permanently?')).toBeVisible();
    });

    await test.step('confirm deletion', async () => {
        requests.length = 0;
        await page.getByRole('button', { name: 'Delete', exact: true }).click();
        await expect(page).toHaveURL(/\/public\/account-deleted/);
    });
});

test('token is fetched on mounting, is no-store, and is replaced when the card remounts', async ({ page, mock }) => {
    const tokenRequests: string[] = [];
    page.on('request', (request) => {
        if (request.url().includes('/queryDeleteCsrfToken')) {
            tokenRequests.push(request.url() + (request.postData() ?? ''));
        }
    });

    const gate = await RequestGate.forRemote(page, 'queryDeleteCsrfToken');
    try {
        const response = page.waitForResponse((response) => response.url().includes('/queryDeleteCsrfToken'));
        await page.goto('/__test/account/dangerzone');
        await gate.hold();
        await expect(page.getByText('Danger Zone', { exact: true })).toBeVisible();
        await expect(page.getByRole('status')).toContainText('Loading');
        await expect(page.getByRole('button', { name: 'Delete Account', exact: true })).toHaveCount(0);
        gate.release();
        expect((await response).headers()['cache-control']).toBe('no-store');
        await expect(page.locator('input[name="csrfToken"]')).toHaveValue('mock-delete-csrf-token');
    } finally {
        await gate.dispose();
    }

    await page.getByPlaceholder(MOCK_USERNAME).fill(MOCK_USERNAME);
    await page.getByRole('button', { name: 'Delete Account', exact: true }).click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('input[name="csrfToken"]')).toHaveValue('mock-delete-csrf-token');
    expect(tokenRequests).toHaveLength(1);
    await mock.add('deleteCsrfToken', { token: 'fresh-token', ttl: 300 });
    await page.goto('/public/bye');
    await page.goto('/__test/account/dangerzone');
    await expect(page.locator('input[name="csrfToken"]')).toHaveValue('fresh-token');
    expect(tokenRequests).toHaveLength(2);
    expect(tokenRequests[0]).toBe(tokenRequests[1]);
});

test('token endpoint failures: a 400 stays in the card and Retry recovers, a 401 leaves for login', async ({
    page,
    mock
}) => {
    await test.step('400 shows the error in the card and Retry fetches a fresh token', async () => {
        await mock.add('deleteCsrfTokenFailure', { status: 400 });
        const failed = page.waitForResponse((response) => response.url().includes('/queryDeleteCsrfToken'));
        await page.goto('/account');
        expect((await failed).headers()['cache-control']).toBe('no-store');
        await expect(tokenError(page)).toBeVisible();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Delete Account', exact: true })).toHaveCount(0);
        await expect(page).toHaveURL(/\/account$/);

        await mock.remove('deleteCsrfTokenFailure');
        await mock.add('deleteCsrfToken', { token: 'retry-token', ttl: 300 });
        await page.getByRole('button', { name: 'Retry', exact: true }).click();
        await expect(tokenError(page)).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Delete Account', exact: true })).toBeDisabled();
        await expect(page.locator('input[name="csrfToken"]')).toHaveValue('retry-token');
        await page.getByPlaceholder(MOCK_USERNAME).fill(MOCK_USERNAME);
        await expect(page.getByRole('button', { name: 'Delete Account', exact: true })).toBeEnabled();
    });

    await test.step('401 leaves the card for login instead of offering a local retry', async () => {
        // Overrides apply in registration order, first match wins: drop the working token from step one.
        await mock.remove('deleteCsrfToken');
        await mock.add('deleteCsrfTokenFailure', { status: 401 });
        await page.goto('/account');
        await expect(page).toHaveURL(/\/login\?.*hint=login-expired/);
    });
});

for (const errorType of ['auth-invalid-csrf', 'auth-not-confirmed', 'auth-input-error']) {
    test(`${errorType} from POST shows previous-failure text and a fresh form without forcing Retry`, async ({
        page,
        mock
    }) => {
        const submittedTokens: string[] = [];
        await interceptIdentityAuth(page, (_url, request) => {
            const fields = new URLSearchParams(request.postData()!);
            submittedTokens.push(fields.get('csrfToken')!);
            if (submittedTokens.length === 1) {
                const errorUrl = new URL(fields.get('errorUrl')!);
                errorUrl.searchParams.set('errorType', errorType);
                return { redirect: errorUrl.href };
            }
            expect(fields.get('confirmation')).toBe(MOCK_USERNAME);
            return { redirect: fields.get('redirectUrl')! };
        });
        await page.goto('/account');
        await page.getByPlaceholder(MOCK_USERNAME).fill(MOCK_USERNAME);
        await page.getByRole('button', { name: 'Delete Account', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled();
        await mock.add('deleteCsrfToken', { token: 'fresh-retry-token', ttl: 300 });
        await page.getByRole('button', { name: 'Delete', exact: true }).click();

        await expect(
            page.getByText('Something went wrong. Please try again. Your account has not been deleted.', {
                exact: true
            })
        ).toBeVisible();
        await expect(tokenError(page)).toHaveCount(0);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page).toHaveURL(new RegExp(`/account\\?deleteError=${errorType}$`));
        await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
        await expect(page.locator('input[name="csrfToken"]')).toHaveValue('fresh-retry-token');
        await expect(page.getByPlaceholder(MOCK_USERNAME)).toHaveValue('');
        await expect(page.getByRole('button', { name: 'Delete Account', exact: true })).toBeDisabled();
        await confirmDeletion(page);
        await expect(page).toHaveURL(/\/public\/account-deleted/);
        expect(submittedTokens).toEqual(['mock-delete-csrf-token', 'fresh-retry-token']);
    });
}

test('token is not reused after the authenticated identity changes', async ({ page, mock }) => {
    await page.goto('/account');
    await page.getByPlaceholder(MOCK_USERNAME).fill(MOCK_USERNAME);
    await page.getByRole('button', { name: 'Delete Account', exact: true }).click();
    await expect(page.locator('input[name="csrfToken"]')).toHaveValue('mock-delete-csrf-token');
    await mock.add('verifiedUser');
    await mock.add('deleteCsrfToken', { token: 'another-session-token', ttl: 300 });
    await simulateTabRefocus(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('input[name="csrfToken"]')).toHaveValue('another-session-token');
    await expect(page.getByPlaceholder(verifiedUser.name)).toHaveValue('');
});

test('session expiry during POST leaves the delete flow for login', async ({ page }) => {
    await interceptIdentityAuth(page, (_url, request) => {
        const fields = new URLSearchParams(request.postData()!);
        const errorUrl = new URL(fields.get('errorUrl')!);
        errorUrl.searchParams.set('errorType', 'auth-session-expired');
        return { redirect: errorUrl.href };
    });
    await page.goto('/account');
    await confirmDeletion(page);
    await expect(page).toHaveURL(/\/login\?/);
    const url = new URL(page.url());
    expect(url.searchParams.get('hint')).toBe('login-expired');
    expect(url.searchParams.get('prompt')).toBe('true');
    expect(returnPath(url, new URL('/account/delete-error', url))).toBe('/account');
    await expect(page.getByText('Your session has expired. Please sign in again to continue.')).toBeVisible();
});

test('login-required and unrecognized deletion errors escape local recovery without trusting redirect input', async ({
    request
}) => {
    const login = await request.get('/account/delete-error?errorType=auth-login-required', { maxRedirects: 0 });
    const loginLocation = login.headers().location;
    if (!loginLocation) throw new Error('Expected login redirect');
    const loginUrl = new URL(loginLocation, login.url());
    expect(login.status()).toBe(303);
    expect(loginUrl.pathname).toBe('/login');
    expect(returnPath(loginUrl, login.url())).toBe('/account');
    expect(loginUrl.searchParams.get('prompt')).toBe('true');

    const unknown = await request.get(
        '/account/delete-error?errorType=unexpected&returnUrl=https://example.com&redirectUrl=https://example.com',
        { maxRedirects: 0 }
    );
    const unknownLocation = unknown.headers().location;
    if (!unknownLocation) throw new Error('Expected error-page redirect');
    const unknownUrl = new URL(unknownLocation, unknown.url());
    expect(unknown.status()).toBe(303);
    expect(unknownUrl.pathname).toBe('/error');
    expect(unknownUrl.searchParams.get('errorType')).toBe('internal-error');
    expect(returnPath(unknownUrl, unknown.url())).toBe('/account');
});
