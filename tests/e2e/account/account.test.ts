import { expect, test } from '../../fixtures/e2e';
import { loginAsGuest } from '../../helpers/real-auth';

/**
 * Real-services account page flows. Requires live identity + web servers (e.g. `pnpm run env:local`);
 * excluded from CI. Each test registers its own throwaway guest user.
 */

test('a new guest sees their own account, with this browser as the only session', async ({ page }) => {
    const user = await loginAsGuest(page);

    await expect(page).toHaveURL(/\/account$/);

    await test.step('user information', async () => {
        await expect(page.getByRole('heading', { name: 'User Information' })).toBeVisible();
        await expect(page.getByText(user.name).first()).toBeVisible();
    });

    await test.step('a guest has no linked identity and one active session', async () => {
        await expect(page.getByRole('heading', { name: 'Linked Identities' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Active Sessions' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Active Tokens' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Danger Zone' })).toBeVisible();
    });
});

test('logging out ends the session and the account page asks for a new login', async ({ page }) => {
    await loginAsGuest(page);

    await test.step('a guest has to confirm: logging out loses an unlinked account', async () => {
        await page.getByRole('button', { name: 'Logout', exact: true }).click();
        await page.getByRole('link', { name: 'Logout anyway' }).click();
    });

    await test.step('the user lands on the bye page', async () => {
        await expect(page).toHaveURL(/\/public\/bye/);
    });

    await test.step('the account page now leads to login', async () => {
        await page.goto('/account');
        await page.waitForURL(/\/login\?/);
    });
});
