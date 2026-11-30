import {httpServerHandler} from 'cloudflare:node';
import {env} from 'cloudflare:workers';
import type {R2BucketBinding} from './lib/r2.ts';

type WorkerEnvironment = {
  HYPERDRIVE: {connectionString: string};
  MATERIALS_BUCKET: R2BucketBinding;
};

const workerEnvironment = env as unknown as WorkerEnvironment;

let handlerPromise: Promise<ReturnType<typeof httpServerHandler>> | undefined;

async function getHandler() {
  handlerPromise ??= (async () => {
    if (!workerEnvironment.HYPERDRIVE?.connectionString) {
      throw new Error('The HYPERDRIVE binding is required.');
    }

    process.env.SQL_CONNECTION_STRING = workerEnvironment.HYPERDRIVE.connectionString;
    globalThis.__ENGLISH_ROOM_WORKER_BINDINGS = workerEnvironment;

    const {createApp} = await import('./backend.ts');
    const app = await createApp();
    app.listen(8787);
    return httpServerHandler({port: 8787});
  })();
  return handlerPromise;
}

export default {
  async fetch(request: Request) {
    const handler = await getHandler();
    return (handler as unknown as {fetch(request: Request): Promise<Response>}).fetch(request);
  },
};

