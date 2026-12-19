// Copies the code shared with `shine-services` into this repo, so a build needs no other checkout.
// Run through `pnpm sync:shared`, which first lets `shine-services` regenerate its game bindings.
//   - client/game-bindings/{index.ts,src,generated} -> src/shared/game-bindings
//   - client/stream-client sources                 -> src/shared/stream-client (tests stay there)
// `--check` syncs nothing and fails when a copy differs from its source.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const client = resolve(root, '../shine-services/client');
const check = process.argv.includes('--check');

const STREAM_HEADER = '// Copied from shine-services/client/stream-client by `pnpm sync:shared`. Do not edit here.\n\n';
const BINDINGS_HEADER =
    '// Copied from shine-services/client/game-bindings by `pnpm sync:shared`. Do not edit here.\n\n';

function copyBindings(target: string): void {
    const source = join(client, 'game-bindings');
    mkdirSync(target, { recursive: true });
    for (const name of ['index.ts']) {
        writeFileSync(join(target, name), BINDINGS_HEADER + readFileSync(join(source, name), 'utf8'));
    }
    cpSync(join(source, 'generated'), join(target, 'generated'), { recursive: true });
    const sourceDir = join(source, 'src');
    const targetDir = join(target, 'src');
    mkdirSync(targetDir, { recursive: true });
    for (const name of readdirSync(sourceDir)) {
        if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
        writeFileSync(join(targetDir, name), BINDINGS_HEADER + readFileSync(join(sourceDir, name), 'utf8'));
    }
}

function copyStreamClient(target: string): void {
    mkdirSync(target, { recursive: true });
    const source = join(client, 'stream-client');
    for (const name of readdirSync(source)) {
        if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
        const content = readFileSync(join(source, name), 'utf8').replace(
            'String.fromCharCode(bytes[i])',
            'String.fromCharCode(bytes[i] ?? 0)'
        );
        writeFileSync(join(target, name), STREAM_HEADER + content);
    }
}

function format(...paths: string[]): void {
    execFileSync(
        'pnpm',
        ['exec', 'prettier', '--write', '--log-level', 'warn', '--ignore-path', '.prettierignore', ...paths],
        {
            cwd: root,
            stdio: 'inherit',
            shell: true
        }
    );
}

function files(dir: string, base = dir): Map<string, string> {
    const found = new Map<string, string>();
    if (!existsSync(dir)) return found;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            for (const [name, text] of files(path, base)) found.set(name, text);
        } else {
            found.set(path.slice(base.length), readFileSync(path, 'utf8').replace(/\r\n/g, '\n'));
        }
    }
    return found;
}

const targets = [
    {
        dir: resolve(root, 'src/shared/game-bindings'),
        legacyDir: resolve(root, 'src/lib/game-bindings'),
        copy: copyBindings,
        source: 'game-bindings'
    },
    {
        dir: resolve(root, 'src/shared/stream-client'),
        legacyDir: resolve(root, 'src/lib/stream-client'),
        copy: copyStreamClient,
        source: 'stream-client'
    }
];

if (!check) {
    for (const { dir, copy, source } of targets) {
        if (dir.endsWith('stream-client')) {
            rmSync(dir, { recursive: true, force: true });
        } else {
            // Preserve repo-owned files such as README.md while replacing only the shared source tree.
            for (const name of ['index.ts', 'src', 'generated']) {
                rmSync(join(dir, name), { recursive: true, force: true });
            }
            mkdirSync(dir, { recursive: true });
        }
        copy(dir);
        rmSync(resolve(root, `src/lib/${source}`), { recursive: true, force: true });
    }
    // Shared TypeScript follows this repo's formatting; generated bindings are ignored by prettier.
    format('src/shared/stream-client');
    format('src/shared/game-bindings/index.ts', 'src/shared/game-bindings/src');
    console.log('Shared code synced.');
} else {
    // Inside the repo, so the formatter finds the same config as for the committed copy.
    mkdirSync(join(root, 'temp'), { recursive: true });
    const scratch = mkdtempSync(join(root, 'temp', 'sync-shared-'));
    let drift = false;
    try {
        for (const { dir, copy, source } of targets) {
            const fresh = join(scratch, `shared-${source}`);
            copy(fresh);
            if (source === 'stream-client') format(fresh);
            else format(join(fresh, 'index.ts'), join(fresh, 'src'));
            const expected = files(fresh);
            const actual = files(dir);
            // README.md is repository-owned; compare the shared tree only.
            const sharedActual = new Map(
                [...actual].filter(([name]) => name !== '/README.md' && name !== '\\README.md')
            );
            const names = new Set([...expected.keys(), ...sharedActual.keys()]);
            const changed = [...names].filter((name) => expected.get(name) !== sharedActual.get(name));
            if (changed.length > 0) {
                console.error(`${dir} differs from shine-services (${changed.join(', ')}): run pnpm sync:shared`);
                drift = true;
            }
        }
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
    if (drift) process.exit(1);
}
