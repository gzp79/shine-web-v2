import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/mock';
import { interceptIdentityAuthWithRedirect } from '../../helpers/auth-intercept';

// An identity 401 inside a remote function must not leave the user on a failed page (see
// docs/account/user-session.md). A query redirects to login centrally. SvelteKit forbids redirects
// from commands (`remote_command_redirect`), so a command throws `error(401)` and the client
// sends the user to login through `guardSession`.

const TOKENS_PAGE = '/__test/account/activetokens';

async function openTokensPage(page: Page): Promise<void> {
    await page.goto(TOKENS_PAGE);
    await expect(page.getByText('hash-token-1')).toBeVisible();
}

async function confirmRevoke(page: Page): Promise<void> {
    await page.getByText('Revoke').first().click();
    await page.getByLabel('Revoke Token').getByRole('button', { name: 'Revoke' }).click();
}

test('a 401 from a query leaves the page for login, returning to the page that made the call', async ({
    page,
    mock
}) => {
    await mock.add('activeTokensUnauthorized');
    await page.goto(TOKENS_PAGE);

    await expect(page).toHaveURL(/\/login\?/);
    const url = new URL(page.url());
    expect(url.searchParams.get('hint')).toBe('login-expired');
    expect(url.searchParams.get('prompt')).toBe('true');
    expect(url.searchParams.get('returnUrl')).toBe(TOKENS_PAGE);
});

test('a 401 from a command leaves the page for login', async ({ page, mock }) => {
    await interceptIdentityAuthWithRedirect(page, 'errorUrl');
    await openTokensPage(page);

    await mock.add('revokeTokenUnauthorized');
    await confirmRevoke(page);

    await expect(page).toHaveURL(/\/login\?/);
    const url = new URL(page.url());
    expect(url.searchParams.get('hint')).toBe('login-expired');
    expect(url.searchParams.get('returnUrl')).toBe(TOKENS_PAGE);
});
