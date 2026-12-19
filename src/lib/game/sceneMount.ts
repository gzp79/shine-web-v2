export type SceneHandle = {
    dispose(): void;
    setInputEnabled(enabled: boolean): void;
};

export type SceneLoad = {
    install(handle: SceneHandle): boolean;
    cancel(): void;
};

/** Owns one active scene handle and invalidates any in-flight scene creation on navigation. */
export class SceneMount {
    #generation = 0;
    #active: SceneHandle | null = null;
    #disposed = false;

    begin(): SceneLoad {
        const generation = ++this.#generation;
        this.#active?.dispose();
        this.#active = null;
        return {
            install: (handle) => {
                if (this.#disposed || generation !== this.#generation) {
                    handle.dispose();
                    return false;
                }
                this.#active = handle;
                return true;
            },
            cancel: () => {
                if (generation === this.#generation) this.#generation++;
            }
        };
    }

    setInputEnabled(enabled: boolean): void {
        this.#active?.setInputEnabled(enabled);
    }

    dispose(): void {
        if (this.#disposed) return;
        this.#disposed = true;
        this.#generation++;
        this.#active?.dispose();
        this.#active = null;
    }
}
