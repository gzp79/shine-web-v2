import { config } from '../../../src/generated/config';
import { expect, test } from '../../fixtures/e2e';
import { loginAsGuest } from '../../helpers/real-auth';

/**
 * Real-services account deletion: the CSRF token, the native form POST and the redirect all go through
 * the identity service. Requires live identity + web servers (e.g. `pnpm run env:local`); excluded from CI.
 */

test('a guest deletes their account and the session is gone afterwards', async ({ page }) => {
    const user = await loginAsGuest(page);
    await expect(page).toHaveURL(/\/account$/);

    await test.step('the delete button waits for the typed username', async () => {
        const deleteButton = page.getByRole('button', { name: 'Delete Account', exact: true });
        await expect(deleteButton).toBeDisabled();

        await page.getByPlaceholder(user.name).fill(user.name);
        await expect(deleteButton).toBeEnabled();
    });

    await test.step('confirming the dialog deletes the account', async () => {
        await page.getByRole('button', { name: 'Delete Account', exact: true }).click();
        await page.getByRole('button', { name: 'Delete', exact: true }).click();

        await expect(page).toHaveURL(/\/public\/account-deleted/, { timeout: 20000 });
    });

    await test.step('the identity service no longer knows the session', async () => {
        const response = await page.request.get(`${config.identityUrl.replace(/\/$/, '')}/api/auth/user/info`);
        expect(response.status()).toBe(401);
    });

    await test.step('the account page leads to login', async () => {
        await page.goto('/account');
        await page.waitForURL(/\/login\?/);
    });
});

test('a wrong confirmation never reaches the identity service', async ({ page }) => {
    const user = await loginAsGuest(page);

    const deleteRequests: string[] = [];
    page.on('request', (request) => {
        if (new URL(request.url()).pathname.endsWith('/auth/delete')) deleteRequests.push(request.url());
    });

    await page.getByPlaceholder(user.name).fill(`${user.name}-nope`);

    await expect(page.getByRole('button', { name: 'Delete Account', exact: true })).toBeDisabled();
    expect(deleteRequests).toHaveLength(0);
});
