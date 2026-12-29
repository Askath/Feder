---
  title: Bug fix
  description: For a bug you've already found the root cause of and are ready to fix
  template: yes
  show_template_in_explorer: bug_fix
---

## Actual Behavior

## Expected Behavior

## Steps to Reproduce

## Root Cause

## Fix

## Related Issues

> # !Example
>
> ## Actual Behavior
>
> Clicking "Save" appears to succeed in the UI, but the note is never persisted and no error is shown to the user.
>
> ## Expected Behavior
>
> Save either succeeds and persists the note, or shows an error if the request fails.
>
> ## Steps to Reproduce
>
> 1. Click "Save" on a note.
> 2. The server responds with a 500 for that request.
> 3. No error is shown — the failure is silently swallowed.
>
> ```mermaid
> sequenceDiagram
>     participant U as User
>     participant A as App
>     participant S as Server
>     U->>A: Click "Save"
>     A->>S: POST /save
>     S-->>A: 500 Internal Server Error
>     A->>A: Swallows error silently
>     Note over A: Bug: no error shown to user
> ```
>
> ## Root Cause
>
> Added logging to check whether the request was actually failing:
>
> ```ts filename="src/api/save.ts" line=42 title="Catches the error and logs it to the console"
> try {
>   await api.save(note);
> } catch (err) {
>   console.error("save failed", err); // <-- this never logged!
> }
> ```
>
> The log never printed, so the `catch` block was unreachable:
>
> ```ts filename="src/api/save.ts" line=38 title="Returns on success but never throws on failure"
> if (response.ok) {
>   return response.json();
> }
> // missing `else { throw new Error(...) }` — errors never reached the catch block
> ```
>
> The `if (response.ok)` check only handled the success path — there was no `else` branch, so failed responses fell through without throwing. The `catch` block was dead code; every failure silently returned `undefined`.
>
> ## Fix
>
> Throw on failure so the catch block actually runs:
>
> ```diff filename="src/api/save.ts" line=38 title="Throws an error when the response isn't ok"
>  if (response.ok) {
>    return response.json()
>  }
> +throw new Error(`Save failed: ${response.status} ${response.statusText}`)
> ```
>
> ## Related Issues
>
> (none — caught during manual testing, not filed as a separate report)
