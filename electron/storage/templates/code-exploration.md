---
  title: Codebase exploration
  description:
    For reading someone else's codebase to understand its architecture
    and extract lessons for your own project
  template: yes
  show_template_in_explorer: code_exploration
---

## Source

- Repo, branch/ref, and commit (e.g. `org/repo` @ `main`, commit `abcdef1`) — verify file paths and line numbers against the current tree, not memory:

## Why I'm Exploring This

- What decision, feature, or question is this exploration in service of?

## What I Want to Understand

- The specific question(s) I want answered by the end of this:

## Related notes

-

---

> # !Instructions
>
> Start with `status:draft` in YAML tags. Replace it with `status:in-progress` before investigating.
> Save `status:done` with the verified findings. Link a separate Implementation plan for any code changes.
>
> ## Exploration Steps
>
> 1. **Pin the source** — exact repo, branch/ref, and commit; verify file paths/line numbers against the current tree, not memory.
> 2. **Find the entry point** — the registry/init/bootstrap that wires the subsystem together — then follow it outward.
> 3. **Read the core abstraction before any implementation** — the trait/interface/type everything else funnels through.
> 4. **Trace one concrete path end-to-end**, citing exact `file:line` for each claim.
> 5. **Note what's missing, not just what's there** — no cache, no TTL, no error handling can matter as much as what's implemented.
> 6. **Compare against your own project**, if you have one — is any divergence deliberate?
> 7. **Extract takeaways** — what should change in your own approach, and why?

## TL;DR

## Architecture

- Walk through the pieces (traits/modules/components) with `file:line` citations and real code snippets.

## Takeaways

- What's transferable to my own project, and why?

## Comparison to Ours?

- How does this differ from what we already do, and is that difference deliberate?

## Key File Index

| Concept | File | Line |
| ------- | ---- | ---- |

> # !Example
>
> ## Source
>
> - `zed-industries/zed` @ `main`, commit `320888142f` — verified against the current tree.
>
> ## Why I'm Exploring This
>
> - Reference for Inkdrop's own runtime Anthropic model-discovery implementation in `@inkdropapp/ai` — wanted a real-world baseline for the fetch/cache lifecycle.
>
> ## What I Want to Understand
>
> - How Zed fetches Anthropic's model list, where the result lives, when the cache invalidates, and what observability hooks (if any) exist.
>
> ## Related notes
>
> - [Zed AI architecture: how it supports multiple LLM providers](inkdrop://note/xxxxxxxx)
> - [Runtime Anthropic model discovery for @inkdropapp/ai](inkdrop://note/yyyyyyyy)
>
> ---
>
> ## TL;DR
>
> Zed fetches Anthropic's model list from `GET /v1/models` and keeps it in a plain in-memory `Vec` — no on-disk cache, no TTL, no structured error reporting. The cache rebuilds on every auth event (new key, key loaded from keychain, or an `api_url` change); a failed fetch silently discards the old list.
>
> ## Architecture
>
> - The cache is a single `Vec<Model>` field on the provider's `State` (`crates/language_models/src/provider/anthropic.rs:44`) — no disk persistence, no TTL.
> - Three triggers rebuild it: `setApiKey`, `authenticate` (key loaded from keychain/env), and an `api_url` settings-change observer. Each clears the field and spawns a fetch, replacing the in-flight `Task` — dropping a GPUI `Task` cancels it, which is the only race protection.
>
> ```mermaid
> flowchart TD
>     A[setApiKey] --> D[fetch_models spawned]
>     B[authenticate] --> D
>     C[api_url changes] --> D
>     D -->|success| E[fetched_models = models, notify]
>     D -->|failure| F[Task::Err discarded]
> ```
>
> ```rust filename="crates/language_models/src/provider/anthropic.rs" line=99 title="The whole fetch: replace the Vec, notify observers"
> cx.spawn(async move |this, cx| {
>     let models = anthropic::list_models(http_client.as_ref(), &api_url, api_key.as_ref()).await?;
>     this.update(cx, |this, cx| {
>         this.fetched_models = models;
>         cx.notify();
>     })
> })
> ```
>
> - On failure, the `?` propagates into the dropped `Task`'s `Result::Err` and is never read — no error sink, no retry, no user-facing signal beyond an empty model picker.
>
> ## Takeaways
>
> - A cache this simple (a bare `Vec` + cancel-by-replace) is fine for an always-running editor UI, but not for a headless library — our own implementation needed a persistent store and structured fetch-lifecycle events precisely because there's no long-lived render loop to fall back on.
> - "Replace the in-flight task to cancel the old one" is a clean race-protection idiom, but it only works because GPUI's `Task` cancels on drop — a Promise-based host needs an explicit `AbortController` or a monotonic revision counter for the same guarantee.
>
> ## Comparison to Ours?
>
> | Concern         | Zed                             | `@inkdropapp/ai`                                   |
> | --------------- | ------------------------------- | -------------------------------------------------- |
> | Persistence     | None — re-fetches every startup | `FileRemoteCatalogStore`, optional                 |
> | Race protection | `Task` drop = cancellation      | Monotonic `fetchRevision` + `AbortController`      |
> | Failure surface | Silently discarded              | `RemoteCatalogEvent { kind: 'fetch-failed', ... }` |
>
> ## Key File Index
>
> | Concept                              | File                                               | Line |
> | ------------------------------------ | -------------------------------------------------- | ---- |
> | Cache field (`State.fetched_models`) | `crates/language_models/src/provider/anthropic.rs` | 44   |
> | The fetch (`fetch_models`)           | `crates/language_models/src/provider/anthropic.rs` | 99   |
> | HTTP call (`list_models`)            | `crates/anthropic/src/anthropic.rs`                | 226  |
