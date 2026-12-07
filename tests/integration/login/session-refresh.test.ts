import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/mock';
import { interceptIdentityAuthWithRedirect } from '../../helpers/auth-intercept';
import { simulateTabRefocus } from '../../helpers/page-lifecycle';
import { RequestGate } from '../../helpers/request-gate';

test.beforeEach(async ({ page, mock }) => {
    await mock.add('sessionUser', { remainingSessionTime: 1800, name: 'InitialGuest' });
    const clockStart = new Date();
    await page.clock.install({ time: clockStart });
    await page.goto('/account');
    await expect(page.getByRole('heading', { level: 1, name: 'Account', exact: true })).toBeVisible();
    // Fast-forward to a fixed pause point; reading "now" first can race the running clock.
    await page.clock.pauseAt(new Date(clockStart.getTime() + 60_000));

    // Bootstrap with a long-lived session, then anchor the short lifetime to frozen time.
    await mock.add('sessionUser', { remainingSessionTime: 3, name: 'SessionGuest' });
    await mock.add('guestSessionRefresh', { remainingSessionTime: 6, name: 'RenewedGuest' });
    const gate = await RequestGate.forRemote(page, 'queryCurrentUserInfo');
    const reloaded = page.waitForResponse((response) => response.url().includes('/queryCurrentUserInfo'));
    try {
        await simulateTabRefocus(page);
        await page.clock.runFor(500);
        await gate.hold();
        gate.release();
        expect((await reloaded).ok()).toBe(true);
        await expect(page.getByText('SessionGuest', { exact: true })).toBeVisible();
    } finally {
        await gate.dispose();
    }
});

test('inactive user expires without renewing and returns to login', async ({ page, mock }) => {
    const renewals: string[] = [];
    page.on('request', (request) => {
        if (request.url().includes('/renewSession')) renewals.push(request.url());
    });
    await interceptIdentityAuthWithRedirect(page, 'errorUrl');

    await mock.remove('sessionUser');
    await mock.add('unauthorizedUser');
    await page.clock.runFor(2500);
    await expect(page).toHaveURL(/\/account$/);
    expect(renewals).toHaveLength(0);
    await page.clock.runFor(1000);

    await expect(page).toHaveURL(/\/login\?/);
    const url = new URL(page.url());
    expect(url.searchParams.get('hint')).toBe('login-expired');
    expect(url.searchParams.get('returnUrl')).toBe('/account');
    // The login flow navigates again after silent sign-in fails; let each new document render.
    await page.clock.resume();
    await expect(page).toHaveURL(/\/login\?.*prompt=true/);
    await expect(page.getByText('Your session has expired. Please sign in again to continue.')).toBeVisible();
    expect(renewals).toHaveLength(0);
});

test('active user renews before expiry and stays authenticated past the original deadline', async ({ page, mock }) => {
    const renewals: string[] = [];
    page.on('request', (request) => {
        if (request.url().includes('/renewSession')) renewals.push(request.url());
    });
    const heading = page.getByRole('heading', { level: 1, name: 'Account', exact: true });

    const renewed = page.waitForResponse((response) => response.url().includes('/renewSession'));
    await page.keyboard.press('Shift');
    await page.clock.runFor(2000);
    expect(renewals).toHaveLength(0);
    await page.clock.runFor(500);
    expect((await renewed).ok()).toBe(true);
    await expect(page.getByText('RenewedGuest', { exact: true })).toBeVisible();

    await mock.remove('sessionUser');
    await mock.add('unauthorizedUser');
    await page.clock.runFor(1000);

    await expect(heading).toBeVisible();
    await expect(page).toHaveURL(/\/account$/);
    expect(renewals).toHaveLength(1);
});

test('renewed session expires once activity stops', async ({ page, mock }) => {
    const renewals: string[] = [];
    page.on('request', (request) => {
        if (request.url().includes('/renewSession')) renewals.push(request.url());
    });
    await interceptIdentityAuthWithRedirect(page, 'errorUrl');

    const renewed = page.waitForResponse((response) => response.url().includes('/renewSession'));
    await page.keyboard.press('Shift');
    await page.clock.runFor(2500);
    expect((await renewed).ok()).toBe(true);
    await expect(page.getByText('RenewedGuest', { exact: true })).toBeVisible();

    await mock.remove('sessionUser');
    await mock.add('unauthorizedUser');
    await page.clock.runFor(5500);
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByText('RenewedGuest', { exact: true })).toBeVisible();
    expect(renewals).toHaveLength(1);
    await page.clock.runFor(1000);

    await expect(page).toHaveURL(/\/login\?/);
    expect(new URL(page.url()).searchParams.get('hint')).toBe('login-expired');
    expect(renewals).toHaveLength(1);
});

const inputs: Record<string, (page: Page) => Promise<void>> = {
    keydown: (page) => page.keyboard.press('Shift'),
    pointerdown: (page) => page.mouse.click(10, 10),
    wheel: (page) => page.mouse.wheel(0, 50)
};
for (const [name, act] of Object.entries(inputs)) {
    test(`${name} counts as activity and the session is renewed`, async ({ page }) => {
        const renewed = page.waitForResponse((response) => response.url().includes('/renewSession'));
        await act(page);
        await page.clock.runFor(2500);
        expect((await renewed).ok()).toBe(true);
        await expect(page.getByText('RenewedGuest', { exact: true })).toBeVisible();
    });
}

test('a renewal answered with 401 ends the session at once', async ({ page, mock }) => {
    await interceptIdentityAuthWithRedirect(page, 'errorUrl');
    await mock.remove('guestSessionRefresh');
    await mock.add('sessionRefreshExpired');

    await page.keyboard.press('Shift');
    await page.clock.runFor(2500);

    await expect(page).toHaveURL(/\/login\?/);
    const url = new URL(page.url());
    expect(url.searchParams.get('hint')).toBe('login-expired');
    expect(url.searchParams.get('returnUrl')).toBe('/account');
});

test('a failing renewal keeps the session and the next try renews it', async ({ page, mock }) => {
    const renewals: string[] = [];
    page.on('response', (response) => {
        if (response.url().includes('/renewSession')) renewals.push(response.url());
    });
    await mock.remove('guestSessionRefresh');
    await mock.add('sessionRefreshUnavailable');

    await page.keyboard.press('Shift');
    await page.clock.runFor(2500);
    await expect.poll(() => renewals.length).toBe(1);
    // The failure keeps the last known user: no redirect, no error page.
    await expect(page.getByText('SessionGuest', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/account$/);

    await mock.remove('sessionRefreshUnavailable');
    await mock.add('guestSessionRefresh', { remainingSessionTime: 6, name: 'RenewedGuest' });
    await page.clock.runFor(2500);

    await expect(page.getByText('RenewedGuest', { exact: true })).toBeVisible();
    expect(renewals).toHaveLength(2);
});
