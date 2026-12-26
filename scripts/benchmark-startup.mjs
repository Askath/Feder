import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { openLibrary } from '../electron/storage/notes.cjs';
import { workload } from './search-workload.mjs';

if (!isMainThread) {
  const start = performance.now();
  const connection = openLibrary(workerData);
  parentPort.postMessage(performance.now() - start);
  connection.close();
} else {
  const size = Number(process.argv[2] ?? 5000);
  assert(Number.isSafeInteger(size) && size > 0);
  const root = mkdtempSync(join(tmpdir(), 'feder-startup-'));
  let library;
  try {
    library = openLibrary(root);
    const { id: projectId } = library.createProject('Benchmark');
    for (const { title, markdown } of workload(size))
      library.createNote(projectId, title, markdown);
    let note = library.createNote(projectId, 'Draft', 'Initial');
    console.log(`Concurrent writable open and draft updates with ${size} background notes (ms)`);
    for (let run = 1; run <= 3; run++) {
      const worker = new Worker(new URL(import.meta.url), { workerData: root });
      let openMs, error;
      worker.on('message', (elapsed) => (openMs = elapsed));
      worker.on('error', (e) => (error = e));
      let maxSaveMs = 0;
      while (openMs === undefined && !error) {
        await delay(5);
        const start = performance.now();
        note = library.saveNote({
          projectId,
          noteId: note.id,
          expectedRevision: note.revision,
          markdown: 'Draft ' + note.revision,
        });
        maxSaveMs = Math.max(maxSaveMs, performance.now() - start);
      }
      if (error) throw error;
      console.log({ run, openMs: openMs.toFixed(2), maxSaveMs: maxSaveMs.toFixed(2) });
    }
  } finally {
    library?.close();
    rmSync(root, { recursive: true, force: true });
  }
}
