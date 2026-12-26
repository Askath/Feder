import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { openLibrary } from '../electron/storage/notes.cjs';
import type { Note, NoteSummary } from '../src/app/notes.types.ts';

const directory = process.argv[2];
if (!directory || !existsSync(join(directory, 'notes.sqlite'))) {
  throw Error('Pass the existing Feder library directory containing notes.sqlite');
}
const library = openLibrary(directory);
const server = new McpServer({ name: 'feder', version: '1.0.0' });
const scope = { projectId: z.string().regex(/^p[a-f0-9]{12}$/) };
const reference = { ...scope, noteId: z.string().regex(/^n[a-f0-9]{12}$/) };

function response(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}
function summary(note: NoteSummary) {
  return {
    projectId: library.publicProjectId(note.projectId),
    noteId: library.publicNoteId(note.id),
    title: note.title,
    revision: note.revision,
    tags: note.tags,
  };
}
function full(note: Note) {
  return response({ ...summary(note), markdown: note.markdown });
}
server.registerTool(
  'list_projects',
  { description: 'Discover Feder projects and their short IDs.', inputSchema: {} },
  () => {
    return response(
      library
        .getProjects()
        .projects.map(({ id, name }) => ({ projectId: library.publicProjectId(id), name })),
    );
  },
);
server.registerTool(
  'list_notes',
  { description: 'List notes in one project.', inputSchema: scope },
  ({ projectId }) => {
    return response(library.listNotes(library.resolveProject(projectId)).map(summary));
  },
);
server.registerTool(
  'search_notes',
  {
    description: 'Search saved body words by prefix and titles by substring.',
    inputSchema: { ...scope, query: z.string().trim().min(1) },
  },
  async ({ projectId, query }) => {
    const project = library.resolveProject(projectId);
    const matches = await library.searchNoteBodies({ projectId: project, query });
    const ids = new Set(matches.map(({ noteId }: { noteId: string }) => noteId));
    return response(
      library
        .listNotes(project)
        .filter(
          (note: NoteSummary) =>
            ids.has(note.id) || note.title.toLowerCase().includes(query.toLowerCase()),
        )
        .map(summary),
    );
  },
);
server.registerTool(
  'list_tags',
  { description: 'List distinct tags in one project.', inputSchema: scope },
  ({ projectId }) => {
    const notes = library.listNotes(library.resolveProject(projectId));
    return response([...new Set(notes.flatMap((note: NoteSummary) => note.tags))].sort());
  },
);
server.registerTool(
  'read_note',
  {
    description:
      'Read original Markdown and revision using project_id and note_id from front matter.',
    inputSchema: reference,
  },
  ({ projectId, noteId }) => {
    const project = library.resolveProject(projectId);
    return full(library.readNote(project, library.resolveNote(project, noteId)));
  },
);
server.registerTool(
  'create_note',
  {
    description: 'Create a new note with fresh IDs. Use read_template for a plan body.',
    inputSchema: { ...scope, title: z.string().trim().min(1), markdown: z.string() },
  },
  ({ projectId, title, markdown }) => {
    return full(library.createNote(library.resolveProject(projectId), title, markdown));
  },
);
server.registerTool(
  'update_note',
  {
    description:
      'Replace Markdown at the last read revision. On conflict reread and reconcile before retrying.',
    inputSchema: {
      ...reference,
      expectedRevision: z.number().int().positive(),
      markdown: z.string(),
    },
  },
  ({ projectId, noteId, expectedRevision, markdown }) => {
    const project = library.resolveProject(projectId);
    return full(
      library.saveNote({
        title: undefined,
        projectId: project,
        noteId: library.resolveNote(project, noteId),
        expectedRevision,
        markdown,
      }),
    );
  },
);
server.registerTool(
  'list_templates',
  { description: 'List global templates available to the target project.', inputSchema: scope },
  ({ projectId }) => {
    library.resolveProject(projectId);
    return response(library.listTemplates().map(summary));
  },
);
server.registerTool(
  'read_template',
  {
    description:
      'Read a global template using its owning projectId and noteId. Returns only the reusable body and revision.',
    inputSchema: reference,
  },
  ({ projectId, noteId }) => {
    const project = library.resolveProject(projectId);
    const id = library.resolveNote(project, noteId);
    return full(library.readTemplateNote(id));
  },
);
server.server.onclose = () => library.close();
await server.connect(new StdioServerTransport());
