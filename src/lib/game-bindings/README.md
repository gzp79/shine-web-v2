# Game bindings

Typed access to the commands and snapshots of the builder's command streams (chat, pixel map),
which travel as base64 of their [postcard](https://docs.rs/postcard) bytes. Plain TypeScript, no wasm.

| Path            | Role                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------ |
| `generated/`    | Postcard serializers and snapshot limits written by the generator. Do not edit.                |
| `src/`          | Shared TypeScript helpers/codecs for chat, chat replay and pixel map streams.                   |
| `index.ts`       | Public exports over generated bindings and helpers.                                             |

## Regenerating

`generated/` comes from the Rust types of the `shine-services` repo (checked out beside this one). Run
it by hand whenever a command or state type there changes, and commit the result:

```bash
pnpm sync:shared
```

Command types are a permanent wire and log format: see "Command types are a permanent wire and log
format" in `docs/services/builder/command-stream.md` of `shine-services` before changing one.
