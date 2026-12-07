import { expect, test } from '../../fixtures/e2e';
import { loginAsGuest } from '../../helpers/real-auth';

/**
 * Real-services login flows. Requires live identity + web servers (e.g. `pnpm run env:local`);
 * excluded from CI. Each test registers its own throwaway guest user.
 */

test('a visitor without a session is sent to the login page and keeps the return url', async ({ page }) => {
    await page.goto('/account');

    await page.waitForURL(/\/login\?/);
    expect(new URL(page.url()).searchParams.get('returnUrl')).toBe('/account');
    await expect(page.getByRole('heading', { name: 'Sign in to your account' })).toBeVisible();
});

test('a guest login lands on the page it was started for', async ({ page }) => {
    const user = await loginAsGuest(page);

    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByText(user.name).first()).toBeVisible();
});

test('the remember-me token signs a user back in after the session cookie is gone', async ({ page, context }) => {
    const user = await loginAsGuest(page);

    // Only the short-lived session goes away, as if the browser had been closed.
    await context.clearCookies({ name: 'sid' });

    await page.goto('/login?returnUrl=/account');

    await page.waitForURL(/\/account$/, { timeout: 20000 });
    await expect(page.getByText(user.name).first()).toBeVisible();
});
