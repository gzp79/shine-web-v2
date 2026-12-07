<script module lang="ts">
    import { config } from '#config';
    import { resolve } from '$app/paths';
    import { page } from '$app/state';
    import { queryDeleteCsrfToken } from '#lib/account/auth.remote';
    import { getAuthenticatedUserContext } from '#lib/account/authContext.svelte';
    import { authPages } from '#lib/api/authPages';
    import { getLocaleContext } from '#lib/i18n';
    import { logUser } from '#lib/loggers';
    import Typography from '#lib/ui/atoms/Typography.svelte';
    import Button from '#lib/ui/atoms/input/Button.svelte';
    import Field from '#lib/ui/atoms/input/Field.svelte';
    import Input from '#lib/ui/atoms/input/Input.svelte';
    import Card from '#lib/ui/atoms/layouts/Card.svelte';
    import Stack from '#lib/ui/atoms/layouts/Stack.svelte';
    import ConfirmationButton from '#lib/ui/components/buttons/ConfirmationButton.svelte';
    import ErrorCard from '#lib/ui/components/cards/ErrorCard.svelte';
    import LoadingCard from '#lib/ui/components/cards/LoadingCard.svelte';
</script>

<script lang="ts">
    const currentUser = getAuthenticatedUserContext();
    const userName = $derived(currentUser.user.name);
    const locale = getLocaleContext();

    let confirmationInput = $state('');
    let form = $state<HTMLFormElement>();
    const csrf = queryDeleteCsrfToken();
    const redirectUrl = `${config.webUrl}${resolve('/public/account-deleted')}`;
    const errorUrl = `${config.webUrl}${resolve('/(auth)/account/delete-error')}`;
    const confirmationMatches = $derived(confirmationInput === userName && userName !== '');
    const didDeletionFail = $derived(
        ['auth-invalid-csrf', 'auth-not-confirmed', 'auth-input-error'].includes(
            page.url.searchParams.get('deleteError') ?? ''
        )
    );

    const refreshToken = () => {
        csrf.refresh().catch((err) => logUser.warn('CSRF token refresh failed', err));
    };
    refreshToken();

    const retry = (reset: () => void) => {
        confirmationInput = '';
        refreshToken();
        reset();
    };

    const deleteAccount = () => {
        if (confirmationMatches && form) form.submit();
    };
</script>

<Card color="danger" width="md" title={locale.t('account.dangerZoneTitle')}>
    <Stack spacing={4}>
        <Typography variant="text">
            {locale.t('account.dangerZoneWarning')}
        </Typography>
        {#if didDeletionFail}
            <Typography variant="text">
                {locale.t('account.deleteRetryMessage')}
            </Typography>
        {/if}

        <svelte:boundary>
            {#snippet pending()}
                <Stack alignment="center">
                    <LoadingCard variant="ghost" />
                </Stack>
            {/snippet}
            {#snippet failed(error, reset)}
                <ErrorCard {error} width="full">
                    {#snippet actions()}
                        <Button onclick={() => retry(reset)}>{locale.t('common.retry')}</Button>
                    {/snippet}
                </ErrorCard>
            {/snippet}

            {@const csrfToken = (await csrf).token}
            <form
                bind:this={form}
                method="POST"
                action={authPages.deleteUserUrl()}
                onsubmit={(event) => event.preventDefault()}
            >
                <input type="hidden" name="csrfToken" value={csrfToken} />
                {#if confirmationInput}
                    <input type="hidden" name="confirmation" value={confirmationInput} />
                {/if}
                <input type="hidden" name="redirectUrl" value={redirectUrl} />
                <input type="hidden" name="errorUrl" value={errorUrl} />
                <Field label={locale.t('account.deleteConfirmLabel', { name: userName })}>
                    <Stack direction="row" spacing={2}>
                        <Input wide bind:value={confirmationInput} placeholder={userName} />
                        <ConfirmationButton
                            color="danger"
                            disabled={!csrfToken || !confirmationMatches}
                            confirmation={{
                                title: locale.t('account.deleteConfirmationTitle'),
                                question: locale.t('account.deleteConfirmationQuestion'),
                                confirm: locale.t('account.deleteConfirmationConfirmText'),
                                cancel: locale.t('account.deleteConfirmationCancelText'),
                                color: 'danger'
                            }}
                            confirmAction={{ onclick: deleteAccount }}
                        >
                            {locale.t('account.deleteButton')}
                        </ConfirmationButton>
                    </Stack>
                </Field>
            </form>
        </svelte:boundary>
    </Stack>
</Card>
