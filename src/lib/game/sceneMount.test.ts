import { describe, expect, test, vi } from 'vitest';
import { SceneMount } from './sceneMount';

function sceneHandle() {
    return { dispose: vi.fn(), setInputEnabled: vi.fn() };
}

describe('SceneMount', () => {
    test('disposes the previous scene when a new mount begins', () => {
        const mount = new SceneMount();
        const first = sceneHandle();
        const firstLoad = mount.begin();
        expect(firstLoad.install(first)).toBe(true);

        mount.begin();

        expect(first.dispose).toHaveBeenCalledTimes(1);
    });

    test('disposes a scene that finishes after its mount was cancelled', () => {
        const mount = new SceneMount();
        const load = mount.begin();
        const late = sceneHandle();

        load.cancel();
        expect(load.install(late)).toBe(false);
        expect(late.dispose).toHaveBeenCalledTimes(1);
    });

    test('dispose cancels pending mounts and disposes the active scene', () => {
        const mount = new SceneMount();
        const load = mount.begin();
        const active = sceneHandle();
        load.install(active);

        mount.dispose();

        const afterDispose = sceneHandle();
        expect(load.install(afterDispose)).toBe(false);
        expect(active.dispose).toHaveBeenCalledTimes(1);
        expect(afterDispose.dispose).toHaveBeenCalledTimes(1);
    });
});
