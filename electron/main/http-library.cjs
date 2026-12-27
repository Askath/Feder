const methods = [
  'getProjects',
  'createProject',
  'openProject',
  'getExplorer',
  'createFolder',
  'moveNote',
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
function httpLibrary(url, token) {
  const endpoint = new URL('/library', url);
  if (
    !token ||
    (endpoint.protocol !== 'https:' &&
      !(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1'))
  )
    throw Error('Use HTTPS or loopback with a token');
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
            const response = await fetch(endpoint, {
              method: 'POST',
              headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
              redirect: 'error',
              signal: AbortSignal.timeout(30000),
              body: JSON.stringify({ method, args }),
            });
            if (response.status === 409) throw Error('REVISION_CONFLICT: Note revision conflict');
            if (!response.ok) throw Error('Request rejected');
            const { result } = await response.json();
            if (method === 'readImage' && result)
              result.bytes = Buffer.from(result.bytes, 'base64');
            return result;
          },
        ]),
      )
    )
  );
  return {
    ...library,
    readNote: (project, id) => library.changedNote(project, id, 0),
    listNotes: async (project) => (await library.getExplorer(project)).notes,
    importNote: (projectId, title, markdown) => library.importNote({ projectId, title, markdown }),
  };
}
module.exports = { httpLibrary, methods };
