const { responses } = require('./ipc-schemas.js');
const creationResponses = {
  saveNote: responses['save-note'],
  copyNote: responses['copy-note'],
  importNote: responses['finish-import'].unwrap(),
  createProject: responses['create-project'],
  createFolder: responses['create-folder'],
  addImage: responses['place-image'].unwrap().shape.id.uuidv4(),
};
const { CreationChanged } = require('./creation-changed.cjs');
const { pendingWrites } = require('./pending-writes.cjs');
function creates(method, args) {
  return (
    ['importNote', 'copyNote', 'createProject', 'createFolder', 'addImage'].includes(method) ||
    (method === 'saveNote' && !args[0].noteId)
  );
}
const { cloudProfile } = require('./cloud-profile.cjs');
const methods = [
  'getProjects',
  'createProject',
  'openProject',
  'getExplorer',
  'createFolder',
  'moveNote',
  'changeNoteArchive',
  'setExplorerSort',
  'searchNoteBodies',
  'openNote',
  'changedNote',
  'saveNote',
  'importNote',
  'copyNote',
  'listTemplates',
  'readTemplate',
  'noteHistory',
  'readVersion',
  'libraryVersion',
  'addImage',
  'readImage',
];
function serverOrigin(value) {
  const url = new URL(value);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error('Invalid server address');
  return url.origin;
}

function httpLibrary(url, token, directory = undefined, guard = undefined) {
  if (!token) throw Error('Missing library token');
  const endpoint = new URL('/library', serverOrigin(url));
  const profile = cloudProfile(endpoint.origin, directory);
  const pending = pendingWrites(directory, endpoint.origin, token);
  let epoch;
  let challenge;
  let resetting = false;
  async function send(method, args, signal, operationId) {
    await guard?.();
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...(epoch ? { 'x-feder-generation': epoch } : {}),
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
      },
      redirect: 'error',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
        : AbortSignal.timeout(30000),
      body: JSON.stringify({ method, args, operationId }),
    });
    if (response.status === 409) {
      const conflict = await response.json().catch(() => null);
      if (operationId && conflict?.createdId) throw new CreationChanged(conflict.createdId);
      throw Error('REVISION_CONFLICT: Note revision conflict');
    }
    if (!response.ok)
      throw Object.assign(Error('Request rejected'), {
        status: response.status,
        definitive: response.status === 400,
      });
    const { result, generation } = await response.json();
    if (method === 'getProjects') epoch = generation;
    if (method === 'libraryVersion' && generation !== epoch) return 'library-reset';
    // A malformed success may follow a committed write. Validate before
    // pendingWrites retires its ID, including the destination of note creates.
    if (operationId) {
      const created = creationResponses[method].parse(result);
      if (['saveNote', 'importNote', 'copyNote'].includes(method)) {
        const project = method === 'copyNote' ? args[0] : args[0].projectId;
        if (created.projectId !== project) throw Error('Unexpected project');
      }
      return created;
    }
    return result;
  }
  /** @typedef {Omit<Required<import('../../shared/desktop-api').NoteLibrary>,'placeImage'> & {
    importNote:(note:{projectId:string,title:string,markdown:string})=>ReturnType<import('../../shared/desktop-api').NoteLibrary['saveNote']>
    addImage:(project:string,note:string,bytes:Uint8Array,mime:string)=>Promise<string>
  }} Remote */
  const library = /** @type {Remote} */ (
    /** @type {unknown} */ (
      Object.fromEntries(
        methods.map((method) => [
          method,
          async (...args) => {
            if (method === 'addImage') args[2] = Buffer.from(args[2]).toString('base64');
            const generation = profile.start(method);
            const result = creates(method, args)
              ? await pending(method, args, (id) => send(method, args, undefined, id))
              : await send(method, args);
            if (method === 'readImage' && result)
              result.bytes = Buffer.from(result.bytes, 'base64');
            return profile.apply(method, args, result, generation);
          },
        ]),
      )
    )
  );
  async function activeProjectRead(method, projectId, params, signal) {
    signal?.throwIfAborted();
    if (profile.current() !== projectId) throw Error('Project changed.');
    const result = await send(method, [projectId, ...params], signal);
    signal?.throwIfAborted();
    if (profile.current() !== projectId) throw Error('Project changed.');
    return result;
  }
  return {
    async previewReset() {
      challenge = undefined;
      if (pending.unsettled() || resetting) return 'pending';
      try {
        const { id, projects, notes } = await send('previewReset', []);
        if (
          typeof id !== 'string' ||
          !Number.isSafeInteger(projects) ||
          !Number.isSafeInteger(notes)
        )
          throw Error();
        challenge = id;
        return { projects, notes, origin: endpoint.origin };
      } catch (error) {
        return error.status === 403 ? 'denied' : 'unavailable';
      }
    },
    async resetLibrary(phrase) {
      if (!challenge || phrase !== 'DELETE LIBRARY' || resetting || pending.unsettled())
        return false;
      const id = challenge;
      challenge = undefined;
      resetting = true;
      try {
        return (await send('resetLibrary', [id, phrase])) === true;
      } catch {
        return (await send('resetStatus', [id])) === true;
      } finally {
        resetting = false;
      }
    },
    ...library,
    async projectSummaries(projectId, signal) {
      const explorer = await activeProjectRead('getExplorer', projectId, [], signal);
      return explorer.notes.filter((note) => note.projectId === projectId && !note.archived);
    },
    async projectExcerpts(projectId, terms, options, signal) {
      const notes = await activeProjectRead('projectExcerpts', projectId, [terms, options], signal);
      if (!notes.length && !options.completion) throw Error('Save a note in this project first.');
      return notes;
    },
    readNote: (project, id) => library.changedNote(project, id, 0),
    listNotes: async (project) =>
      (await library.getExplorer(project)).notes.filter((note) => !note.archived),
    importNote: (projectId, title, markdown) => library.importNote({ projectId, title, markdown }),
  };
}
module.exports = { httpLibrary, methods, creates, serverOrigin };
