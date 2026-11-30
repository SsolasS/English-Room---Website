import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export interface R2BucketBinding {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | ReadableStream | string,
    options?: {httpMetadata?: {contentType?: string; contentDisposition?: string}},
  ): Promise<unknown>;
  get(key: string): Promise<{
    arrayBuffer(): Promise<ArrayBuffer>;
    httpMetadata?: {contentType?: string};
  } | null>;
  delete(key: string): Promise<void>;
}

type WorkerBindings = {MATERIALS_BUCKET?: R2BucketBinding};
type WorkerGlobal = typeof globalThis & {__ENGLISH_ROOM_WORKER_BINDINGS?: WorkerBindings};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_CACHE_DIR = path.resolve(__dirname, '../../.r2-local-cache');

function getWorkerBucket(): R2BucketBinding | null {
  return (globalThis as WorkerGlobal).__ENGLISH_ROOM_WORKER_BINDINGS?.MATERIALS_BUCKET ?? null;
}

export function isR2Configured(): boolean {
  return Boolean(getWorkerBucket());
}

export function buildObjectKey(prefix: string, originalFileName: string): string {
  const safeExt = path
    .extname(originalFileName)
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, '')
    .slice(0, 12);
  const datePart = new Date().toISOString().slice(0, 10);
  return `${prefix}/${datePart}/${crypto.randomUUID()}${safeExt}`;
}

function resolveConfinedLocalPath(objectKey: string): string {
  const safeFlatName = objectKey.replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolved = path.resolve(LOCAL_CACHE_DIR, safeFlatName);
  if (!resolved.startsWith(LOCAL_CACHE_DIR + path.sep)) {
    throw new Error('Invalid object key path.');
  }
  return resolved;
}

export async function uploadObject(params: {
  objectKey: string;
  body: Buffer;
  contentType: string;
  originalName: string;
}): Promise<{provider: 'r2' | 'local'; objectKey: string}> {
  const bucket = getWorkerBucket();
  if (bucket) {
    await bucket.put(params.objectKey, params.body, {
      httpMetadata: {
        contentType: params.contentType,
        contentDisposition: `inline; filename="${params.originalName.replace(/[^a-zA-Z0-9._ -]/g, '_')}"`,
      },
    });
    return {provider: 'r2', objectKey: params.objectKey};
  }

  await fs.mkdir(LOCAL_CACHE_DIR, {recursive: true});
  const localPath = resolveConfinedLocalPath(params.objectKey);
  await fs.writeFile(localPath, params.body);
  return {provider: 'local', objectKey: params.objectKey};
}

export async function getDownloadTarget(params: {
  objectKey: string;
  provider: string;
  originalName: string;
  contentType: string;
}): Promise<
  | {mode: 'redirect'; url: string}
  | {mode: 'buffer'; buffer: Buffer; contentType: string; fileName: string}
> {
  const bucket = getWorkerBucket();
  if (params.provider === 'r2' && bucket) {
    const object = await bucket.get(params.objectKey);
    if (!object) throw new Error('Stored class material was not found.');
    return {
      mode: 'buffer',
      buffer: Buffer.from(await object.arrayBuffer()),
      contentType: object.httpMetadata?.contentType || params.contentType,
      fileName: params.originalName,
    };
  }

  const localPath = resolveConfinedLocalPath(params.objectKey);
  const buffer = await fs.readFile(localPath);
  return {
    mode: 'buffer',
    buffer,
    contentType: params.contentType,
    fileName: params.originalName,
  };
}

export async function deleteStoredObject(objectKey: string, provider: string): Promise<void> {
  const bucket = getWorkerBucket();
  if (provider === 'r2' && bucket) {
    await bucket.delete(objectKey);
    return;
  }

  const localPath = resolveConfinedLocalPath(objectKey);
  await fs.rm(localPath, {force: true});
}
