import { expect, test } from '../../fixtures/mock';

// The identity service takes three URLs for an email login: where the link in the email leads once the
// login completes, where the user waits for that email, and where failures go.
test('email login passes the return, pending and error URLs to the identity service', async ({ page }) => {
    await page.goto('/login?prompt=true&returnUrl=/account');

    await page.getByRole('button', { name: 'Email' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox').fill('player@example.com');

    const submit = dialog.getByRole('link', { name: 'Send Login Link' });
    await expect(submit).toHaveAttribute('href', /auth\/email\/login\?/);

    const url = new URL((await submit.getAttribute('href'))!);
    expect(url.searchParams.get('email')).toBe('player@example.com');
    expect(new URL(url.searchParams.get('redirectUrl')!).pathname).toBe('/account');
    expect(new URL(url.searchParams.get('pendingUrl')!).pathname).toBe('/public/email-login');
    expect(new URL(url.searchParams.get('errorUrl')!).pathname).toBe('/error');
});

test('the pending page tells the user to check their email', async ({ page }) => {
    await page.goto('/public/email-login');

    await expect(page.getByText('Check Your Email').first()).toBeVisible();
    await expect(page.getByText(/sent you a login link/i)).toBeVisible();
});
