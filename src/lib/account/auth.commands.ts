import { guarded } from '#lib/utils';
import * as raw from './auth.commands.remote';

// Every command in `auth.commands.remote.ts` must be listed here; a `*.commands.remote` file may be
// imported by a `*.commands.ts` module only (eslint `no-restricted-imports`), so a command that is
// missing cannot be used at all.
export const revokeToken = guarded(raw.revokeToken);
export const unlinkIdentity = guarded(raw.unlinkIdentity);
export const startEmailConfirmation = guarded(raw.startEmailConfirmation);
export const startEmailChange = guarded(raw.startEmailChange);
export const completeEmailOperation = guarded(raw.completeEmailOperation);
