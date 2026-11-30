import type {R2BucketBinding} from './lib/r2.ts';

declare global {
  var __ENGLISH_ROOM_WORKER_BINDINGS:
    | {MATERIALS_BUCKET?: R2BucketBinding}
    | undefined;
}

export {};
