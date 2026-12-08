import type { TurnstileObject } from 'turnstile-types';
import { type Locale, type Translation } from '#lib/i18n';
import { type Theme } from '#lib/theme';
import { type AppError } from '#lib/utils';

declare global {
    interface ImportMeta {
        readonly env: ImportMetaEnv & {
            readonly VITE_MOCK: boolean;
            readonly VITE_PROD: boolean;
            readonly VITE_SKIP_CAPTCHA: boolean;
            readonly VITE_CHAT_CMD_PING: boolean;
            readonly VITE_CHAT_CMD_BURST: boolean;
            readonly VITE_CHAT_CMD_STORM: boolean;
        };
    }

    interface Math {
        clamp(value: number, min: number, max: number): number;
        round_q(value: number, precision: number): number;
    }

    namespace App {
        interface Error {
            appError?: AppError;
        }

        interface Locals {
            theme: Theme;
            locale: Locale;
            /// `x-trace-id` of the last backend response; echoed to the client by the `handle` hook.
            traceId?: string;
            /// Indicates that the response should not be cached.
            noStore?: boolean;
            /// Indicates, the remote function handles an identity `401` itself.
            allowUnauthorized?: boolean;
        }

        interface PageData {
            theme: Theme;
            locale: Locale;
            translation: Translation;
        }

        interface PageState {
            errorDetail?: string;
        }

        interface Platform {
            env: {
                COUNTER: DurableObjectNamespace;
            };
            context: {
                waitUntil(promise: Promise<unknown>): void;
            };
            caches: CacheStorage & { default: Cache };
        }
    }

    interface Window {
        turnstile?: TurnstileObject;
    }
}

export {};
