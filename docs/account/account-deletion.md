# Account Deletion

_The danger-zone card: a session-bound CSRF token and a native form POST to the identity service._

## Problem

Deleting an account is irreversible and must not be triggered by a link, a forged request or a
stale page. The identity service accepts the deletion only as a form `POST` carrying a CSRF token
bound to the current session, and the card has to fetch that token, ask for an exact confirmation and
recover from the failures the identity service reports.

## Architecture

The card fetches the token when it mounts, then submits a real HTML form so the browser follows the
identity service's answer, including its cookie updates, as a top-level navigation.

```mermaid
sequenceDiagram
    participant C as DangerZoneCard
    participant R as queryDeleteCsrfToken
    participant I as Identity service
    participant E as delete-error route

    C->>R: token on mount, refreshed for every new card
    R->>I: GET csrf, purpose delete-user
    I-->>C: token (no-store)
    C->>C: exact username match, then confirmation dialog
    C->>I: native POST /auth/delete, token and fields in the body
    alt deleted
        I-->>C: redirect to the account-deleted page
    else failed
        I-->>E: redirect with errorType
        alt csrf, not confirmed or input error
            E-->>C: back to the account page with deleteError
            C->>R: fresh token, previous-failure text shown
        else login required or session expired
            E-->>C: redirect to login, returnUrl is the account page
        else anything else
            E-->>C: error page
        end
    end
```

Only a failed token query uses the card's local error boundary and its Retry button. A token request
that fails with `401` is redirected to login by the central session handling, see
[User Session](user-session.md).

## Key rules

| Concern        | Rule                                                                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Token          | Fetched on mount and on Retry, kept in component memory, discarded on unmount or identity change.                                                                                                      |
| Caching        | The upstream request and the remote-query response carry `Cache-Control: no-store`; each new card refreshes the no-argument query so a previous session's token is not reused.                         |
| Submit         | Native URL-encoded `POST`; the action URL has no query, the token, the confirmation and the redirect URLs are form fields.                                                                             |
| Confirmation   | The button needs an exact username match and a confirmation dialog; Enter cannot submit.                                                                                                               |
| Revalidation   | None on the client: the identity service checks the session and the token, and answers with an error type when either is wrong.                                                                        |
| Token lifetime | Not tracked: an expired token ends in `auth-invalid-csrf` and a fresh form.                                                                                                                            |
| Error types    | `auth-invalid-csrf`, `auth-not-confirmed`, `auth-input-error` return to the card with informational text; login-required and expired-session errors go to login; others go to the standard error page. |
| Logging        | The return endpoint logs an unknown `errorType` only in a bounded, printable form.                                                                                                                     |
| Early failures | Origin and malformed-form failures use the identity service's default error URL, because they happen before the submitted `errorUrl` can be trusted.                                                   |

## File map

| File                                                | Role                                                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `src/lib/account/DangerZoneCard.svelte`             | The card: token query inside a boundary, confirmation, hidden-field form, previous-failure text. |
| `src/lib/account/auth.remote.ts`                    | `queryDeleteCsrfToken`: server fetch of the token with `no-store`.                               |
| `src/routes/(auth)/account/delete-error/+server.ts` | Return endpoint: maps `errorType` to the card, login or the error page.                          |
| `src/lib/api/authPages.ts`                          | `deleteUserUrl`: the identity form action.                                                       |
| `src/lib/server/api/authApiRoutes.ts`               | CSRF token URL and schema.                                                                       |
| `src/hooks.server.ts`                               | Applies `no-store` to a response whose handler set `locals.noStore`.                             |

<details data-agent="test">
<summary>Coverage map</summary>

| #   | Case                                                                               | Kind                                                            |
| --- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 1   | Native POST, fields only in the body, no client revalidation                       | integration, `tests/integration/account/delete-account.test.ts` |
| 2   | Token fetched on mount, `no-store`, replaced on remount                            | integration, same file                                          |
| 3   | Token failure stays in the card and Retry fetches a fresh token                    | integration, same file                                          |
| 4   | Each failure type from the POST returns a fresh form with the retry text           | integration, same file                                          |
| 5   | Token not reused after an identity change                                          | integration, same file                                          |
| 6   | Session expiry during the POST and a `401` from the token endpoint leave for login | integration, same file                                          |
| 7   | Login-required and unrecognized errors do not trust redirect input                 | integration, same file                                          |

</details>
