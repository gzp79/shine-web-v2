<script lang="ts">
    import { config } from '#config';
    import type { HubStatus, StreamHub } from '#shared/stream-client';
    import { onDestroy } from 'svelte';
    import { queryGameAssetManifest } from '#lib/assets/assets.remote';
    import { getBuilderHubContext } from '#lib/builder/hub.svelte';
    import { SceneMount, gameInputGate } from '#lib/game';
    import { getLocaleContext } from '#lib/i18n';
    import { logGame } from '#lib/loggers';
    import { getAppMenuContext } from '#lib/ui/app/AppMenu.svelte';
    import CenteredLayout from '#lib/ui/app/CenteredLayout.svelte';
    import Check from '#lib/ui/atoms/icons/common/Check.svelte';
    import Button from '#lib/ui/atoms/input/Button.svelte';
    import ErrorCard from '#lib/ui/components/cards/ErrorCard.svelte';
    import LoadingCard from '#lib/ui/components/cards/LoadingCard.svelte';
    import { ChatBubble } from '#lib/ui/components/chat';
    import { fireAndForget } from '#lib/utils';
    import type { PageData } from './$types';

    // Local mirror of the game bundle's contract (loaded at runtime, so its types aren't importable).
    type SceneHandle = {
        dispose(): void;
        setInputEnabled(enabled: boolean): void;
    };
    const sceneMount = new SceneMount();
    type AssetCatalog = {
        list(): { name: string; kind: string }[];
        url(name: string): string;
    };
    type AssetCatalogBuilder = () => Promise<AssetCatalog>;
    type SceneConfig = {
        catalogBuilder: AssetCatalogBuilder;
        onError?: (error: Error) => void;
        streamHub?: StreamHub;
    };
    type GameModule = {
        createScene: (container: HTMLElement, scene: string, config: SceneConfig) => Promise<SceneHandle>;
        listScenes: () => { id: string; title: string }[];
    };

    const { data }: { data: PageData } = $props();

    const appMenu = getAppMenuContext();
    const locale = getLocaleContext();
    const builderHub = getBuilderHubContext();
    const streamHub: StreamHub = builderHub;

    let hubStatus = $state.raw<HubStatus>(builderHub.status);
    $effect(() => builderHub.onChange(() => (hubStatus = builderHub.status)));

    let container: HTMLElement;
    let error = $state<unknown>(null);
    let running = $state(false);
    let loading = $state(false);
    let retry = $state(0);
    let retrying = $state(false);
    let scene = $state<string>('');
    let sceneList = $state<{ id: string; title: string }[]>([]);

    const DEFAULT_SCENE = 'game';

    // Initialize scene from URL fragment
    $effect(() => {
        if (sceneList.length === 0) return;

        const fragmentScene = location.hash.slice(1);
        const isValidScene = fragmentScene && sceneList.some((s) => s.id === fragmentScene);
        scene = isValidScene ? fragmentScene : DEFAULT_SCENE;
    });

    // Register scene-switch items in the context menu
    $effect(() => {
        const unregisters = sceneList.map((entry) =>
            appMenu.register({
                id: `scene-${entry.id}`,
                section: 'context',
                label: entry.title,
                icon: scene === entry.id ? Check : undefined,
                action: () => {
                    if (loading || !running) return;
                    scene = entry.id;
                    location.hash = entry.id;
                }
            })
        );
        return () => unregisters.forEach((fn) => fn());
    });

    // Load/reload scene whenever it changes; a late import cannot install after cancellation.
    $effect(() => {
        const mount = sceneMount.begin();
        let cancelled = false;
        loading = true;
        running = false;
        fireAndForget(
            () => run(scene, retry, () => cancelled, mount),
            (err) => logGame.error('scene failed', err)
        );
        return () => {
            cancelled = true;
            mount.cancel();
            loading = false;
            running = false;
        };
    });

    $effect(() => sceneMount.setInputEnabled(!gameInputGate.suspended));

    onDestroy(() => sceneMount.dispose());

    async function buildAssetCatalog(): Promise<AssetCatalog> {
        const { links } = await queryGameAssetManifest();
        return {
            list: () => Object.entries(links).map(([name, entry]) => ({ name, kind: entry.kind })),
            url: (name) => {
                const entry = links[name];
                if (entry === undefined) throw new Error(`[AssetCatalog] unknown asset "${name}"`);
                return `${config.assetUrl}/${entry.path}`;
            }
        };
    }

    async function run(s: string, attempt: number, isCancelled: () => boolean, mount: ReturnType<SceneMount['begin']>) {
        running = false;
        try {
            logGame.info(`importing ${data.jsUrl}`);
            const mod = (await import(/* @vite-ignore */ data.jsUrl)) as GameModule;
            if (isCancelled()) return;
            if (typeof mod.createScene !== 'function') {
                throw new Error('Invalid game module: createScene is not a function');
            }
            if (typeof mod.listScenes !== 'function') {
                throw new Error('Invalid game module: listScenes is not a function');
            }
            if (sceneList.length === 0) {
                sceneList = mod.listScenes();
            }
            logGame.info(`creating scene="${s}" attempt=${attempt}`);
            const next = await mod.createScene(container, s, {
                catalogBuilder: buildAssetCatalog,
                streamHub,
                onError: (fatalError) => {
                    if (isCancelled()) return;
                    error = fatalError;
                    running = false;
                    retrying = false;
                }
            });
            if (!mount.install(next)) return;
            sceneMount.setInputEnabled(!gameInputGate.suspended);
            if (isCancelled()) return;
            error = null;
            running = true;
            loading = false;
            retrying = false;
            logGame.info('scene running');
        } catch (err) {
            if (isCancelled()) return;
            logGame.error('scene failed', err);
            error = err;
            loading = false;
            retrying = false;
        }
    }

    function retryScene() {
        if (retrying) return;
        retrying = true;
        retry += 1;
    }
</script>

<CenteredLayout padding={0}>
    <div class="relative w-full h-full">
        {#if hubStatus.state === 'replaced' || hubStatus.state === 'closed'}
            <div class="absolute left-2 top-2 z-20">
                <ChatBubble
                    content={locale.t(hubStatus.state === 'replaced' ? 'connection.replaced' : 'connection.offline')}
                    align="center"
                />
            </div>
        {/if}
        {#if error}
            <div class="absolute inset-0 flex items-center justify-center">
                <ErrorCard {error}>
                    {#snippet actions()}
                        <Button disabled={retrying} onclick={retryScene}>Retry</Button>
                    {/snippet}
                </ErrorCard>
            </div>
        {:else if !running}
            <div class="absolute inset-0 flex items-center justify-center">
                <LoadingCard />
            </div>
        {/if}
        <div bind:this={container} class="w-full h-full" class:invisible={!running}></div>
    </div>
</CenteredLayout>
