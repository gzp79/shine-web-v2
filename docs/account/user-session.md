# User Session

_How a browser tab enters an authenticated session, keeps it alive while the user is active and leaves it when it ends, and how other users' public data is resolved beside it._

## Problem

The identity service owns the session. A session no longer lives on use: reads (every authenticated
request, the user info query) do not extend it, only an explicit renewal does, and never past a
maximum age. The web app therefore has to **renew while the user is active**, **let an idle session
expire**, and **send the user to login at once** when the session turns out to be gone, without
showing a stale or half-working page in between.

Many components need to turn a user `id` into a display name at the same time. A naive
per-component fetch would issue one request per id and let each component drift with its own
loading and error state. The user store gives every consumer of an id **the same reactive entry**,
collects the ids requested within a short window into **one batched request**, and resolves them
through a BFF so the identity service URL and credentials never reach the browser. The current
user is reconciled into the same cache, so `me.name` and a cached lookup of the same id can never
disagree.

## Architecture

The guarded region holds two stores. `CurrentUserStore` owns the session and is described first; `UserStore` resolves the public data of any user id and reconciles the current user into its cache, so a name read through either can never disagree.

Three session flows share one store, `CurrentUserStore`, created by `AuthGuard` for the authenticated region.
The store wraps the `queryCurrentUserInfo` remote query and adds renewal, activity tracking and
scheduling.

### Entering the app

A guarded page without a session ends on the login page. The login page tries a silent token login
before it asks the user for anything, and returns to the page the user wanted.

```mermaid
sequenceDiagram
    participant G as AuthGuard
    participant L as Login page
    participant I as Identity service

    G->>I: user info (GET, extends nothing)
    alt authenticated
        I-->>G: user with remainingSessionTime
        G->>G: render the guarded page
    else 401
        G->>L: document redirect, returnUrl + hint when a session existed
        L->>I: user info
        alt already authenticated
            L->>L: go to returnUrl
        else no session, not prompted
            L->>I: token login, errorUrl = login with prompt
            alt remembered token valid
                I-->>L: session cookie, redirect to returnUrl
            else token missing or expired
                I-->>L: redirect to login with prompt
                L->>I: guest, email or external login
                I-->>G: session cookie, redirect to returnUrl
            end
        end
    end
```

The `login-expired` hint is only sent when the guard saw an authenticated user before, so a first
visit gets the plain sign-in text.

### Renewal while active

`autoRefresh` fires the store's callback when its age reaches a TTL derived from the session time the
server reports. The callback decides between a read and a renewal.

```mermaid
flowchart TD
    classDef blue fill:#0ea5e922,stroke:#0ea5e9
    classDef green fill:#22c55e22,stroke:#22c55e
    classDef orange fill:#fb923c22,stroke:#fb923c

    T["TTL elapses or tab becomes visible"]:::orange --> R{"reason is visible, or no input since the last renewal, or not authenticated?"}
    R -- yes --> Read["reloadUserInfo: GET user info, extends nothing"]:::blue
    R -- no --> Renew["renewSession: POST session refresh, extends the session"]:::green
    Read --> Set["user query updated, next TTL from remainingSessionTime"]
    Renew --> Set
```

Activity is any `pointerdown`, `keydown`, `wheel` or `touchstart` since the last renewal. The next
TTL is 75% of `remainingSessionTime` for an active user and 100% for an idle one, so an idle tab
checks the session exactly when it would end. Both calls go through one queue, so answers cannot
arrive out of order.

> [!NOTE]
> A read never extends the session. Returning to a hidden tab only checks it; if the user stays
> active the next scheduled refresh renews it.

### Expiry and fast-fail

An idle session ends at its deadline; a dead session found by a remote query ends the page
immediately.

```mermaid
sequenceDiagram
    participant P as Page
    participant R as Remote function
    participant H as handleFetch
    participant I as Identity service
    participant G as AuthGuard

    P->>R: remote query
    R->>I: backend request
    I-->>H: 401
    alt remote call opted out (user info, renewal)
        H-->>R: response unchanged
        R-->>G: unauthenticated user
        G->>G: document redirect to login, hint login-expired
    else any other remote query
        H-->>P: redirect to login, returnUrl from Referer
        P->>P: client navigates to login
    end
```

A remote command cannot redirect: it throws `error(401)` and `guardSession` on the client replaces
the location with the login page (`hint=login-expired`, current location as `returnUrl`).

The opted-out calls return `{ authenticated: false }` as a value: the store turns it into the
`unauthenticated` status and the guard redirects with the current location as `returnUrl`. A
transient failure (`5xx`, network) is retried with backoff and keeps the last known user, so a
blip does not log anyone out.

### Public user lookup

Resolution pipeline in the browser — a request travels down; the result is written back into the
shared entry, which re-renders every consumer.

```mermaid
sequenceDiagram
    participant C as UserName (consumer)
    participant S as BrowserUserStore
    participant B as BFF · POST +server.ts
    participant I as Identity service

    C->>S: get(id) — subscribes; queues when missing or stale
    S->>B: debounced batch — POST { ids }, chunked by maxBatchSize
    B->>I: server fetch { userIds } — retried with backoff
    I-->>B: public fields only
    B-->>S: re-projected batch result
    S-->>C: entry mutated in place (name, error, loading, fetchedAt)
```

On the way back, `#resolveBatch` mutates each cached entry (`name`, `error`, `loading`,
`fetchedAt`) rather than replacing it, so every component holding that `$state` object re-renders.
On the server the store is an inert stub that participates in none of this — see the SSR row
below.

### Public user entry lifecycle

An entry is created by the first `get` of an id and then moves between three states until `sweep`
removes it.

```mermaid
stateDiagram-v2
    [*] --> Loading: first get creates the entry
    Loading --> Fresh: lookup succeeds
    Loading --> Stale: lookup fails
    Fresh --> Stale: ttl elapses or invalidate
    Stale --> Loading: read again, load is queued
    Stale --> [*]: sweep evicts, no readers
```

| State     | Entry                                                                                                                      |
| --------- | -------------------------------------------------------------------------------------------------------------------------- |
| `Loading` | `loading` is true while a batch is in flight; a name from an earlier load stays readable.                                  |
| `Fresh`   | `fetchedAt` is within `ttlMs`. `name` is set, or the entry is nameless with `isUnknown` when the backend has no such user. |
| `Stale`   | `fetchedAt` is `0` or older than `ttlMs`. The entry stays cached; after a failed lookup `error` carries the message.       |

A `Stale` entry is reloaded only when it is read again or invalidated while read; a failure does not
retry on its own.

## Key rules

### Session

| Concern         | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reads           | `queryCurrentUserInfo` and `reloadUserInfo` never extend the session.                                                                                                                                                                                                                                                                                                                                                                                   |
| Renewal         | `renewSession` is the only call that extends it; the answer replaces the current user, which is how a role or name change arrives.                                                                                                                                                                                                                                                                                                                      |
| Next TTL        | `remainingSessionTime` × 75% when active, × 100% when idle; 15 minutes while no session is known. No lower bound.                                                                                                                                                                                                                                                                                                                                       |
| Activity        | `pointerdown`, `keydown`, `wheel`, `touchstart`; set by input, cleared when a renewal starts, restored when it fails. Starts unset, so a fresh page is idle until the first input.                                                                                                                                                                                                                                                                      |
| Tab return      | Always a read, never a renewal.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Queue           | One session request in flight: a read joins any running request, a renewal joins a renewal and otherwise waits for the running read.                                                                                                                                                                                                                                                                                                                    |
| `loading`       | True only while the user info query loads; a background renewal does not set it.                                                                                                                                                                                                                                                                                                                                                                        |
| Identity change | A different authenticated user triggers `refreshAll()` and remounts the guarded subtree; going anonymous does not, the redirect owns that.                                                                                                                                                                                                                                                                                                              |
| `401`           | Access is revoked and the user goes to login with `hint=login-expired`; never retried.                                                                                                                                                                                                                                                                                                                                                                  |
| `5xx` / network | Retried with backoff, then `autoRefresh` retries after `retryDelay`; the last known user stays.                                                                                                                                                                                                                                                                                                                                                         |
| Remote `401`    | Any identity `401` inside a remote query redirects to login unless the function sets `locals.allowUnauthorized`, which `queryCurrentUserInfo` and `renewSession` do. SvelteKit forbids redirects from commands, so a command throws `error(401)` (`unauthorizedAsError`) and the client sends the user to login through `guardSession`, applied once per command in `auth.commands.ts`. The identity service answers `401` only for an expired session. |
| Return URL      | From the same-origin `Referer`, passed through `sanitizeLocalUrl`; absent or foreign becomes none.                                                                                                                                                                                                                                                                                                                                                      |
| SSR             | The server store is an unauthenticated stub; the root layout runs with `ssr = false`.                                                                                                                                                                                                                                                                                                                                                                   |

### User store

| Aspect                   | Rule                                                                                                                                                                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loading`                | Browser: true only while a batch request for that id is in flight (set by `#queue`, cleared by `#resolveBatch`). Server: always true — the name resolves after hydration.                                                                               |
| `error`                  | The transport message when the lookup failed; cleared on the next successful resolve. An id the backend does not know is not an error: the entry is nameless and `isUnknown` is true.                                                                   |
| `fetchedAt` / ttl        | Epoch ms of the last success; `0` = never resolved. Stale when `fetchedAt === 0` or `now − fetchedAt > ttlMs` (default 5 min).                                                                                                                          |
| `refs`                   | Live-reader count. `get` references an entry while it is read in a reaction and releases when it is no longer read; `use` references at init and releases on destroy. `sweep` evicts only entries with `refs === 0`.                                    |
| Batching 🌐 browser only | Queued ids are collected for `debounceMs` (default 100 ms) then flushed in one call, split into `maxBatchSize` chunks (default 100).                                                                                                                    |
| Sweep 🌐 browser only    | Runs every `sweepIntervalMs` (default = `ttlMs`); evicts stale, unreferenced, non-loading entries. Cleared on `destroy`.                                                                                                                                |
| `me`                     | The current user's entry is owned by the `getMe` effect, upgraded in place, and skipped by both `invalidate` and the batch — it is never fetched through the lookup.                                                                                    |
| SSR ✅ safe              | The server store is stateless: `get`/`use` return a fresh `loading` entry — the same start state the client begins from — with no fetch, timers or storage. The browser store created after hydration performs the real load, so hydration is seamless. |

## User store usage

Read entries reactively; because each entry is a `$state` proxy, reading one of its fields inside
a `$derived` or effect tracks it.

| API               | Use it when                              | Notes                                                                                                                                                                            |
| ----------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get(id)`         | Reading a user in markup or a `$derived` | The primary path. `const user = $derived(users.get(id))`; the entry is referenced and loaded while it is read and released automatically when it no longer is.                   |
| `track(id)`       | A fixed id, read imperatively at init    | References and loads at init, releases on destroy. Also the way to read a value that is never read inside a reaction, which `get` would not load. Throws if called outside init. |
| `invalidate(id?)` | Force a refresh                          | Marks entries stale; still-read ones re-queue immediately. Omit `id` for all.                                                                                                    |

Two things keep this safe:

- **Read through `get` and let the reader's lifetime do the rest.** While the entry is read
  inside markup or a `$derived` it is referenced (so `sweep` cannot evict it) and loaded on
  demand; when the last reader stops, the reference is dropped automatically. No manual
  acquire/release, and no `$state` assigned inside an effect.
- **Mutate, never replace.** The store updates an entry's fields in place, so every reader of that
  `$state` object re-renders. Bind to `entry.name` / `entry.loading` directly — no need to look
  the entry back up.

### Provisioning

Create one store per request-region in a layout `<script>` with `provideUserStoreContext` (see
`AuthGuard.svelte`), never as a module-global singleton — module state is shared across SSR
requests. `provideUserStoreContext` branches on `browser` to construct the server or browser
implementation, mirroring `createCurrentUserStore`. Descendants read it with `getUserStoreContext`.

## File map

| File                                         | Role                                                                                                                                                                                                                                                |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/account/AuthGuard.svelte`           | Creates the current-user store and provides the user store (`getMe` is the current user); derives `loading` / `error` / `unauthenticated` / `authenticated`, redirects to login, remounts on identity change, publishes `AuthenticatedUserContext`. |
| `src/lib/account/currentUserStore.svelte.ts` | The browser / server store: user query, activity tracking, `reloadUserInfo` / `renewSession`, request queue, `autoRefresh` wiring.                                                                                                                  |
| `src/lib/account/sessionRefresh.ts`          | `sessionRefreshInterval`: the next TTL from the session time and activity.                                                                                                                                                                          |
| `src/lib/account/authContext.svelte.ts`      | `CurrentUser` types and the `AuthenticatedUserContext` the guarded pages read.                                                                                                                                                                      |
| `src/lib/account/auth.remote.ts`             | Remote functions: `queryCurrentUserInfo`, `renewSession` (both opt out of the central `401` redirect).                                                                                                                                              |
| `src/lib/account/auth.commands.remote.ts`    | The session-bound commands (`unauthorizedAsError`); a `*.commands.remote.ts` file is imported only by its `*.commands.ts` wrapper, enforced by eslint.                                                                                              |
| `src/lib/account/auth.commands.ts`           | Each command wrapped with `guarded`; components import commands from here. A new command is added here.                                                                                                                                             |
| `src/lib/utils/_remote.ts`                   | `guarded` / `guardSession`: wrap a remote command and send the user to login on its `401`; not account-specific.                                                                                                                                    |
| `src/lib/server/utils/_remote.ts`            | `unauthorizedAsError`: turns an identity `401` in a command into `error(401)`.                                                                                                                                                                      |
| `src/lib/utils/_auto-refresh.svelte.ts`      | TTL scheduler with `ttl` / `visible` reasons and a reactive TTL getter.                                                                                                                                                                             |
| `src/lib/server/utils/_unauthorized.ts`      | `redirectUnauthorizedRemote`: the central `401` to login redirect and the `Referer` return URL.                                                                                                                                                     |
| `src/hooks.server.ts`                        | `handleFetch` calls the central redirect after every server fetch.                                                                                                                                                                                  |
| `src/lib/server/api/authApiRoutes.ts`        | Identity URLs for user info and session refresh, and the user schema.                                                                                                                                                                               |
| `src/routes/login/+page.svelte`              | Login page: hint text, silent token login, interactive login, redirect to `returnUrl`.                                                                                                                                                              |
| `src/lib/api/authPages.ts`                   | Identity page URLs the browser navigates to: token, guest, email, external login, logout.                                                                                                                                                           |
| `src/lib/account/userStore.svelte.ts`        | The store: `UserStore` interface, `ServerUserStore` / `BrowserUserStore`, entry cache, batching, ttl, sweep, and the `provideUserStoreContext` / `getUserStoreContext` context helpers.                                                             |
| `src/lib/account/UserName.svelte`            | Consumer: resolves an id to a name reactively via `get` in a `$derived`, with placeholder / self / fallback labels.                                                                                                                                 |
| `src/lib/server/api/userApiRoutes.ts`        | Identity-service URL, zod schemas, and the max-ids cap for the public-info lookup.                                                                                                                                                                  |
| `src/routes/api/users/names/+server.ts`      | BFF `POST` route: validates the id list, calls the identity service with pass-through headers, re-projects to public fields.                                                                                                                        |

<details data-agent="implementation">
<summary>Why a renewal and a read share one queue</summary>

A read that started before a renewal and answers after it would overwrite the renewed user with an
older `remainingSessionTime`, or revive an authenticated state that a `401` renewal had just
cleared. `_serialized` in `currentUserStore.svelte.ts` keeps a single in-flight promise and orders
the two calls. The first load of `queryCurrentUserInfo` in the constructor is not part of the
queue.

</details>

<details data-agent="implementation">
<summary>Why the central redirect lives in handleFetch</summary>

Remote queries and commands never reach the client `handleError` hook, and each function builds its
own backend `fetch`. `handleFetch` is the one place every identity call passes, and a thrown
`redirect` there is followed by the client as for any remote function. Functions that treat `401` as
data must opt out per request through `locals.allowUnauthorized`, otherwise they redirect.

</details>

<details data-agent="test">
<summary>Coverage map</summary>

| #   | Case                                                                                                           | Kind                                                                 |
| --- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1   | Idle session expires without a renewal and lands on login with `login-expired`                                 | integration, `tests/integration/login/session-refresh.test.ts`       |
| 2   | Active user renews before expiry and survives the original deadline                                            | integration, same file                                               |
| 3   | A renewed session expires once activity stops                                                                  | integration, same file                                               |
| 3b  | A `401` from the renewal ends the session; a `5xx` keeps it and the next try renews                            | integration, same file                                               |
| 4   | `ttl` / `visible` reasons, retry of a failed visibility check, reactive TTL                                    | unit, `src/lib/utils/_auto-refresh.svelte.test.ts`                   |
| 5   | A `401` from a query redirects to login with the caller's page as `returnUrl`; a `401` from a command does too | integration, `tests/integration/account/remote-unauthorized.test.ts` |

Not covered: `sessionRefreshInterval`, the request queue.

</details>

<details data-agent="implementation">
<summary>Why the server store is an inert stub</summary>

`provideUserStoreContext` returns a `ServerUserStore` on the server and a `BrowserUserStore` in
the browser, the same split as `createCurrentUserStore`. Unlike the current-user store this is
_not_ a data-leak boundary — the store only ever holds public fields (`PublicUserData = { name }`),
and the BFF re-projects to those fields before anything reaches the client. The split is for
**safety by construction**: the server class is stateless — no fetch path, no entry cache, no
timers — so there is no server-side reactivity to waste and no guard for a future edit to
accidentally remove. Its `get`/`use` hand back a fresh `loading` entry, the same state the browser
store presents on first paint, so the server renders what the client starts from. All caching,
batching, `me` reconciliation and sweeping live in the browser class. The whole path is defensive
today anyway — the root layout sets `ssr = false` (`src/routes/+layout.ts`), so neither class
renders on the server in normal operation.

</details>

<details data-agent="implementation">
<summary>get-or-fetch is powered by createSubscriber, not an effect</summary>

`get(id)` is meant to be read straight inside a `$derived` (`const user =
$derived(users.get(id))`) — no `$effect` assigning `$state`. Two details make reading a store
method inside a derived safe. First, the entry cache is a plain `Map`, not a `SvelteMap`:
membership is read only imperatively (sweep, invalidate), so creating an entry inside a derived
does not mutate tracked state and never trips `state_unsafe_mutation`; the reactivity lives on
each entry, which is a `$state` proxy. Second, each entry owns a
[`createSubscriber`](https://svelte.dev/docs/svelte/svelte-reactivity#createSubscriber) handle;
subscribing to it inside the reading reaction runs its `start` (reference the entry, queue a load
if stale) in an internal effect — where mutation is legal — and its cleanup (unreference) when the
last reader is torn down. That is why `get` can serve as a get-or-fetch while a naked `acquire()`
inside a derived could not: the side effects run in an effect the subscriber owns, and the
reference count follows the reader automatically. See `#createEntry` in `userStore.svelte.ts`.

</details>

<details data-agent="implementation">
<summary>me reconciliation is owned by an effect, not the batch</summary>

When `getMe()` becomes available, a rooted `$effect` upgrades the current user's entry in place
(`#applyMe`) instead of replacing it, so components already rendering that id see the name without
a round-trip. Because that entry is effect-owned, `invalidate` and the batch loop both skip
`meId` — re-fetching it through the public lookup could momentarily disagree with the authoritative
`me` value. The effect is created with `$effect.root` so the store can be constructed outside
component initialisation (tests, provisioning) and is torn down in `destroy`.

</details>
