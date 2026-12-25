// Reads recordings away from the extension host's thread, so a large one never freezes the editor.
import { parentPort, workerData } from 'node:worker_threads';
import type { Request } from '../core/bridge';
import { Service, type ServiceOptions } from './service';

export type Job = { id: number; request: Request } | { id: number; locate: [traceId: string, exec: number, inv: number, line: number] };
export type Done = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

const service = new Service(workerData as ServiceOptions);
parentPort?.on('message', (job: Job) => {
  try {
    const result = 'locate' in job ? service.locate(...job.locate) : service.handle(job.request);
    parentPort!.postMessage({ id: job.id, ok: true, result } satisfies Done);
  } catch (error) {
    parentPort!.postMessage({ id: job.id, ok: false, error: (error as Error).message } satisfies Done);
  }
});
