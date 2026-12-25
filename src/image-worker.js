import { runImageJob, transferables } from './image-jobs.js';

self.addEventListener('message', async ({ data: { id, job } }) => {
  try {
    const result = await runImageJob(job);
    self.postMessage({ id, result }, transferables(result));
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
