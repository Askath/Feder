// @ts-check
const { z } = require('zod');

const databaseMode = z.enum(['local', 'supabase']);
const id = z.string().min(1).max(1024);
const revision = z.int().positive();
const sort = z.enum(['recent', 'name']);
const project = z.strictObject({ id, name: z.string() });
const folder = project.extend({ parentId: id.nullable() });
const summary = z.strictObject({
  id,
  projectId: id,
  notebookId: id,
  title: z.string(),
  revision,
  updatedAt: z.int(),
  tags: z.array(z.string()),
  excerpt: z.string().optional(),
  templateType: z.string().optional(),
  isTemplate: z.boolean().optional(),
  archived: z.boolean().optional(),
  project: z.string().optional(),
});
const note = summary.extend({ markdown: z.string() });
const explorer = z.strictObject({
  notes: z.array(summary),
  folders: z.array(folder),
  sort,
});
const existing = z.strictObject({ projectId: id, noteId: id, expectedRevision: revision });
const saveNote = z.union([
  z.strictObject({ projectId: id, title: z.string(), markdown: z.string() }),
  existing.extend({ markdown: z.string() }),
  existing.extend({ title: z.string() }),
]);

const preferences = z.strictObject({
  vim: z.boolean().optional(),
  fontFamily: z.union([
    z.enum(['default', 'menlo', 'consolas', 'courier-new']),
    z.templateLiteral(['local:', z.string().min(1).max(256)]),
  ]),
  fontSize: z.int().min(10).max(32),
  theme: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,63}$/)
    .optional(),
});

const engine = z.enum(['off', 'apple', 'api']);
const scope = z.enum(['note', 'project']);
const aiConfig = z.strictObject({
  provider: z.enum(['off', 'apple', 'openai', 'openrouter']),
  enabled: z.boolean(),
  engine,
  scope,
  apple: z.boolean(),
  language: z.string().optional(),
  languages: z.array(z.tuple([z.string(), z.string()])).optional(),
  keyProvider: z.string().optional(),
});
const streamId = z.uuid().optional();
const completion = z.strictObject({
  streamId,
  projectId: id.optional(),
  noteId: id.optional(),
  prefix: z.string(),
  suffix: z.string(),
  engine,
  scope,
});
const aiRequest = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('ask'),
    projectId: id,
    prompt: z.string(),
    history: z.array(z.strictObject({ question: z.string(), answer: z.string() })),
    streamId,
  }),
  z.strictObject({ mode: z.literal('write'), text: z.string(), prompt: z.string(), streamId }),
]);
const aiResult = z.union([z.string(), z.strictObject({ error: z.string() })]);

// Node returns a Buffer before Electron serializes it as a Uint8Array.
/** @type {import('zod').ZodType<Uint8Array<ArrayBuffer>>} */
const bytes = z.custom(
  (value) => value instanceof Uint8Array && value.buffer instanceof ArrayBuffer,
);
const image = z.strictObject({ bytes, mime: z.enum(['image/png', 'image/jpeg']) });

const noArgs = z.tuple([]);
const requests = {
  'ai-complete': z.tuple([completion]),
  'ai-provider': noArgs,
  'ai-settings': z.tuple([aiConfig.extend({ key: z.string() })]),
  'ai-run': z.tuple([aiRequest]),
  'export-user-css': z.tuple([
    z
      .string()
      .max(100000)
      .refine((css) => Buffer.byteLength(css) <= 100000),
  ]),
  'get-library-connection': noArgs,
  'reload-library': noArgs,
  'preview-reset': noArgs,
  'reset-library': z.tuple([z.literal('DELETE LIBRARY')]),
  'switch-library': z.tuple([
    z.union([
      z.strictObject({
        mode: databaseMode,
        url: z.string().max(8192),
        ca: z.string().max(4096).optional(),
      }),
      z.strictObject({
        remote: z.literal(true),
        url: z.string().min(1).max(2048),
        token: z.string().max(8192),
      }),
    ]),
  ]),
  'set-language': z.tuple([z.enum(['de', 'en'])]),
  'get-editor-preferences': noArgs,
  'save-editor-preferences': z.tuple([preferences]),
  'get-projects': noArgs,
  'create-project': z.tuple([z.string()]),
  'open-project': z.tuple([id]),
  'take-project-menu': noArgs,
  'get-explorer': z.tuple([id]),
  'place-image': z.tuple([id, id]),
  'read-image': z.tuple([id, id, id]),
  'list-templates': noArgs,
  'read-template': z.tuple([id]),
  'search-note-bodies': z.tuple([z.strictObject({ projectId: id, query: z.string() })]),
  'create-folder': z.tuple([id, z.string(), id.nullable()]),
  'move-note': z.tuple([id, id, id.nullable()]),
  'change-note-archive': z.tuple([id, id, revision, z.enum(['archive', 'restore', 'delete'])]),
  'set-explorer-sort': z.tuple([id, sort]),
  'library-version': noArgs,
  'copy-note': z.tuple([id, id, z.string(), z.string()]),
  'changed-note': z.tuple([id, id, revision]),
  'note-history': z.tuple([id, id]),
  'read-version': z.tuple([id, id, revision]),
  'open-note': z.tuple([id, id]),
  'save-note': z.tuple([saveNote]),
  'open-temporary': noArgs,
  'save-temporary': z.tuple([z.string().max(5 * 1024 * 1024)]),
  'peek-import': noArgs,
  'pick-markdown': noArgs,
  'finish-import': z.tuple([id.optional()]),
  'show-note-context-menu': z.tuple([id, id]),
  'set-note-menu': z.tuple([
    z.strictObject({ projectId: id, noteId: id, archived: z.boolean() }).nullable(),
  ]),
};

const responses = {
  'ai-complete': aiResult,
  'ai-provider': aiConfig,
  'ai-settings': z.undefined(),
  'ai-run': aiResult,
  'get-library-connection': z.strictObject({
    mode: databaseMode.optional(),
    configured: z.array(databaseMode).optional(),
    libraryId: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    remote: z.boolean(),
    url: z.string(),
    hasToken: z.boolean(),
    secure: z.boolean(),
  }),
  'reload-library': z.undefined(),
  'preview-reset': z.union([
    z.enum(['pending', 'denied', 'unavailable']),
    z.strictObject({
      projects: z.int().nonnegative(),
      notes: z.int().nonnegative(),
      origin: z.string(),
    }),
  ]),
  'reset-library': z.boolean(),
  'switch-library': z.undefined(),
  'export-user-css': z.undefined(),
  'set-language': z.undefined(),
  'get-editor-preferences': preferences,
  'save-editor-preferences': z.undefined(),
  'get-projects': z.strictObject({
    projects: z.array(project),
    remote: z.boolean().optional(),
    lastProjectId: id,
    lastNoteId: id.nullable(),
  }),
  'create-project': project,
  'open-project': explorer,
  'take-project-menu': z.enum(['new', 'open']).nullable(),
  'get-explorer': explorer,
  'place-image': z.strictObject({ id, name: z.string() }).nullable(),
  'read-image': image.nullable(),
  'list-templates': z.array(summary.extend({ project: z.string() })),
  'read-template': z.string(),
  'search-note-bodies': z.array(z.strictObject({ noteId: id })),
  'create-folder': folder,
  'move-note': z.undefined(),
  'change-note-archive': z.boolean(),
  'set-explorer-sort': z.undefined(),
  'library-version': z.string(),
  'copy-note': note,
  'changed-note': note.nullable(),
  'note-history': z.array(z.strictObject({ revision, updatedAt: z.int() })),
  'read-version': z.string(),
  'open-note': note,
  'save-note': note,
  'open-temporary': z.strictObject({ name: z.string(), markdown: z.string() }),
  'save-temporary': z.boolean(),
  'peek-import': z.string().nullable(),
  'pick-markdown': z.undefined(),
  'finish-import': note.nullable(),
  'show-note-context-menu': z.undefined(),
  'set-note-menu': z.undefined(),
};

module.exports = { requests, responses };
