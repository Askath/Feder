import type { Handlers, Invoke, Notify, Result, Subscribe, Commands } from './ipc';

declare const invoke: Invoke;
declare const notify: Notify;
declare const subscribe: Subscribe;
declare const command: Commands;
declare function useNote(note: Result<'save-note'>): void;

void invoke('save-note', { projectId: 'p', title: 'Title', markdown: 'body' }).then(useNote);
void invoke('finish-import');
void invoke('ai-run', { mode: 'write', prompt: 'Edit', text: 'Body', streamId: 'id' });
notify('ai-action', 'write');
subscribe('move-note-requested', (id) => id?.toUpperCase());
command('ai-cancel');

// @ts-expect-error Unknown channels must never reach Electron.
void invoke('openNote', 'p', 'n');
// @ts-expect-error Missing note ID.
void invoke('open-note', 'p');
// @ts-expect-error Stale updates cannot omit a revision.
void invoke('save-note', { projectId: 'p', noteId: 'n', markdown: 'body' });
// @ts-expect-error Callbacks cannot cross the process boundary.
void invoke('ai-complete', {}, () => undefined);
// @ts-expect-error AI writing requires selected text.
void invoke('ai-run', { mode: 'write', prompt: 'Edit' });
// @ts-expect-error Results depend on the requested channel.
void invoke('get-projects').then(useNote);
// @ts-expect-error Preview events require two strings.
notify('ai-preview', 42, 'text');
// @ts-expect-error Subscription payload cannot drift from the event.
subscribe('ai-action', (action: number) => action);
// @ts-expect-error One-way cancellation cannot be invoked for a reply.
void invoke('ai-cancel');
// @ts-expect-error Commands and notifications have opposite directions.
command('open-note-requested');

declare const handlers: Handlers<unknown>;
// @ts-expect-error The main process cannot return a string for a note read.
handlers['open-note'] = () => 'not a note';
// @ts-expect-error Every main-process handler receives the same tuple as its renderer call.
handlers['create-project'] = (_, name: number) => ({ id: 'one', name: String(name) });
