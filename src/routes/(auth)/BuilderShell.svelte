<script lang="ts">
    import type { Snippet } from 'svelte';
    import { getAuthenticatedUserContext } from '#lib/account/authContext.svelte';
    import ChatPanel from '#lib/builder/chat/ChatPanel.svelte';
    import { provideBuilderHubContext } from '#lib/builder/hub.svelte';
    import { provideBuilderStreamHubContext } from '#lib/builder/streamHub';
    import { getLocaleContext } from '#lib/i18n';
    import { logAPI } from '#lib/loggers';
    import CenteredLayout from '#lib/ui/app/CenteredLayout.svelte';
    import { getConnectionStatusContext } from '#lib/ui/app/ConnectionStatus.svelte';
    import Button from '#lib/ui/atoms/input/Button.svelte';
    import ErrorCard from '#lib/ui/components/cards/ErrorCard.svelte';

    // Lives below AuthGuard on purpose: the hub opens a WebSocket as soon as
    // authenticated user information is provided.
    let { children }: { children: Snippet } = $props();

    const locale = getLocaleContext();
    const connectionStatus = getConnectionStatusContext();
    const authenticatedUser = getAuthenticatedUserContext();

    const hub = provideBuilderHubContext({
        onSessionInvalid: () => {
            authenticatedUser
                .reloadUserInfo()
                .catch((error: unknown) => logAPI.error('[hub] session revalidation failed', error));
        }
    });
    provideBuilderStreamHubContext();

    let chatOpen = $state(false);
    let chatPanel = $state<ChatPanel>();

    $effect(() => {
        connectionStatus.set({
            get status() {
                return hub.status.state;
            },
            get hasUnread() {
                return chatPanel?.hasUnread() ?? false;
            },
            onClick: () => {
                chatOpen = true;
            }
        });
        return () => connectionStatus.set(undefined);
    });
</script>

<svelte:boundary>
    {#snippet failed(error, reset)}
        <CenteredLayout>
            <ErrorCard {error}>
                <Button onclick={() => reset()}>{locale.t('common.refresh')}</Button>
            </ErrorCard>
        </CenteredLayout>
    {/snippet}

    {@render children()}
    <ChatPanel bind:this={chatPanel} bind:open={chatOpen} />
</svelte:boundary>
