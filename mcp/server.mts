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
    folderId: note.notebookId === note.projectId ? null : note.notebookId,
    title: note.title,
    revision: note.revision,
    updatedAt: note.updatedAt,
    tags: note.tags,
  };
}
function full(note: Note) {
  return response({ ...summary(note), markdown: note.markdown });
}
server.registerTool(
  'list_projects',
  {
    description:
      'List projects or locate the project owning an exact short note ID. Returns only project names and IDs.',
    inputSchema: { containingNoteId: reference.noteId.optional() },
  },
  ({ containingNoteId }) => response(library.listPublicProjects(containingNoteId)),
);
server.registerTool(
  'list_notes',
  { description: 'List notes in one project.', inputSchema: scope },
  ({ projectId }) => {
    return response([...library.publicNotes(library.resolveProject(projectId))]);
  },
);
server.registerTool(
  'search_notes',
  {
    description: 'Search saved body words by prefix and titles by substring.',
    inputSchema: { ...scope, query: z.string().trim().min(1) },
  },
  ({ projectId, query }) =>
    response([...library.publicNotes(library.resolveProject(projectId), query)]),
);

server.registerTool(
  'search_library',
  {
    description:
      'Browse or search explicitly selected projects. Optional exact tag and title/body query. Returns summaries in project order, then most recently updated first.',
    inputSchema: {
      projectIds: z.array(scope.projectId).min(1),
      query: z.string().trim().min(1).optional(),
      tag: z.string().trim().min(1).optional(),
      limit: z.number().int().min(1).max(100).default(30),
      offset: z.number().int().nonnegative().default(0),
    },
  },
  ({ projectIds, query, tag, limit, offset }) => {
    const projects = [...new Set(projectIds)].map((id) => library.resolveProject(id));
    const notes = [];
    let skip = offset;
    for (const project of projects) {
      for (const note of library.publicNotes(project, query, tag)) {
        if (skip > 0) {
          skip--;
          continue;
        }
        if (notes.length === limit) return response({ notes, nextOffset: offset + limit });
        notes.push(note);
      }
    }
    return response({ notes, nextOffset: null });
  },
);
server.registerTool(
  'list_tags',
  { description: 'List distinct tags in one project.', inputSchema: scope },
  ({ projectId }) => {
    const tags = new Set<string>();
    for (const note of library.publicNotes(library.resolveProject(projectId))) {
      for (const tag of note.tags) tags.add(tag);
    }
    return response([...tags].sort());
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
const name = z.string().trim().min(1);
const folder = z.string().min(1).nullable();
const edit = { ...reference, expectedRevision: z.number().int().positive() };

server.registerTool(
  'create_project',
  {
    description: 'Create an empty project without switching the desktop project.',
    inputSchema: { name },
  },
  ({ name }) => {
    const project = library.createProject(name, { activate: false });
    return response({ name: project.name, projectId: library.publicProjectId(project.id) });
  },
);
server.registerTool(
  'list_folders',
  {
    description: 'List folder IDs, names and parent IDs. The project root is null.',
    inputSchema: scope,
  },
  ({ projectId }) => response(library.listFolders(library.resolveProject(projectId))),
);
server.registerTool(
  'create_folder',
  {
    description: 'Create a folder within a project. Omit parentId for a top-level folder.',
    inputSchema: { ...scope, name, parentId: folder.optional() },
  },
  ({ projectId, name, parentId }) =>
    response(library.createFolder(library.resolveProject(projectId), name, parentId ?? null)),
);
server.registerTool(
  'move_note',
  {
    description:
      'Move a note within its project after checking its revision and original folder. Use null for root.',
    inputSchema: { ...edit, fromFolderId: folder, folderId: folder },
  },
  ({ projectId, noteId, expectedRevision, fromFolderId, folderId }) => {
    const project = library.resolveProject(projectId);
    const moved = library.moveNote(project, library.resolveNote(project, noteId), folderId, {
      expectedRevision,
      fromFolderId,
    });
    if (!moved) throw Error('Move failed');
    return full(moved);
  },
);
server.registerTool(
  'rename_note',
  {
    description: 'Change the title without replacing the Markdown.',
    inputSchema: { ...edit, title: name },
  },
  ({ projectId, noteId, title, expectedRevision }) => {
    const project = library.resolveProject(projectId);
    return full(
      library.saveNote({
        projectId: project,
        noteId: library.resolveNote(project, noteId),
        title,
        expectedRevision,
        markdown: undefined,
      }),
    );
  },
);
server.registerTool(
  'patch_note',
  {
    description:
      'Replace a unique literal Markdown passage at the last read revision. Include surrounding text for ambiguous passages.',
    inputSchema: { ...edit, find: z.string().min(1), replacement: z.string() },
  },
  ({ projectId, noteId, expectedRevision, find, replacement }) => {
    const project = library.resolveProject(projectId);
    const id = library.resolveNote(project, noteId);
    const note = library.readNote(project, id);
    if (note.revision !== expectedRevision) throw Error('Note revision conflict');
    const index = note.markdown.indexOf(find);
    if (index < 0 || index !== note.markdown.lastIndexOf(find))
      throw Error('Expected a unique literal match');
    const markdown = note.markdown.replace(find, () => replacement);
    return full(
      library.saveNote({
        projectId: project,
        noteId: id,
        expectedRevision,
        markdown,
        title: undefined,
      }),
    );
  },
);
server.registerTool(
  'read_image',
  {
    description: 'Read an existing note-owned PNG or JPEG using the ID from attachment/<id>.',
    inputSchema: { ...reference, imageId: z.uuid() },
  },
  async ({ projectId, noteId, imageId }) => {
    const project = library.resolveProject(projectId);
    const image = await library.readImage(project, library.resolveNote(project, noteId), imageId);
    if (!image) throw Error('Image not found in note');
    return {
      content: [
        {
          type: 'image' as const,
          mimeType: String(image.mime),
          data: image.bytes.toString('base64'),
        },
      ],
    };
  },
);
server.registerTool(
  'attach_image',
  {
    description:
      'Append a note-owned PNG or JPEG as Markdown. Supply raw base64, up to 20 MiB decoded, and plain alt text.',
    inputSchema: {
      ...edit,
      alt: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .regex(/^[^\r\n]+$/),
      data: z.string().max(27962028).base64(),
    },
  },
  async ({ projectId, noteId, expectedRevision, alt, data }) => {
    const project = library.resolveProject(projectId);
    const id = library.resolveNote(project, noteId);
    const bytes = Buffer.from(data, 'base64');
    const png =
      bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
      bytes.subarray(12, 16).toString() === 'IHDR' &&
      bytes.subarray(-8, -4).toString() === 'IEND';
    const jpeg =
      bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) &&
      bytes.subarray(-2).equals(Buffer.from('ffd9', 'hex'));
    if (bytes.length > 20 * 1024 * 1024 || (!png && !jpeg))
      throw Error('Expected PNG or JPEG bytes');
    return full(
      await library.appendImage(
        project,
        id,
        expectedRevision,
        bytes,
        png ? 'image/png' : 'image/jpeg',
        alt.replace(/[\\[\]]/g, '\\$&'),
      ),
    );
  },
);
server.server.onclose = () => library.close();
await server.connect(new StdioServerTransport());
