import log from 'loglevel';
import { afterEach, describe, expect, test, vi } from 'vitest';

const WARN = log.levels.WARN;
const INFO = log.levels.INFO;
const TRACE = log.levels.TRACE;

// The logger reads `LOG_LEVEL` once at import: from localStorage when a window exists, else process.env.
// Returns the `loglevel` instance the freshly imported loggers configured: after `resetModules` it is
// not guaranteed to be the one imported at the top of this file.
async function importLoggersWith(config: string) {
    vi.resetModules();
    if (typeof window !== 'undefined') window.localStorage.setItem('LOG_LEVEL', config);
    else vi.stubEnv('LOG_LEVEL', config);
    await import('./loggers');
    return (await import('loglevel')).default;
}

describe('LOG_LEVEL config', () => {
    afterEach(() => {
        if (typeof window !== 'undefined') window.localStorage.removeItem('LOG_LEVEL');
        vi.unstubAllEnvs();
    });

    test('a global level applies to every named logger', async () => {
        const logger = await importLoggersWith('info');

        expect(logger.getLogger('api').getLevel()).toBe(INFO);
        expect(logger.getLogger('game').getLevel()).toBe(INFO);
        expect(logger.getLogger('user').getLevel()).toBe(INFO);
    });

    test('a per-tag level overrides the global one', async () => {
        const logger = await importLoggersWith('warn,api=trace');

        expect(logger.getLogger('api').getLevel()).toBe(TRACE);
        expect(logger.getLogger('game').getLevel()).toBe(WARN);
    });
});
