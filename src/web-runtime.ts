import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CACHE, run, systemTar } from './runtime';
import type { Progress } from './types';

/**
 * The Vue/TypeScript server is about 1,430 files. Shipping them loose made Orca's integrity check (it re-hashes every
 * plugin file when it opens one of its editor tabs, cached 10 s) cost 2-3 s per tab, and Orca's directory refuses
 * archives. So the release carries `web-runtime.json`, written by the build from package-lock.json: each package's npm
 * tarball URL and SHA-512. On first use every tarball is downloaded, checked against that hash before it is unpacked,
 * and laid out in the cache exactly as node_modules was at build time.
 */
export type WebRuntimePackage = { path: string; name: string; version: string; url: string; integrity: string };
export type WebRuntimeManifest = { packages: WebRuntimePackage[]; bundled: string[] };

const MAX_TARBALL = 100 * 1024 * 1024;
const PARALLEL = 6;

/** `sha512-<base64>` as written by npm in package-lock.json. */
export function integrityMatches(data: Uint8Array, integrity: string): boolean {
  const match = /^sha512-([A-Za-z0-9+/=]+)$/.exec(integrity);
  return !!match && createHash('sha512').update(data).digest('base64') === match[1];
}

/** Every path stays below node_modules and every URL is an npm registry tarball; anything else means a corrupted manifest. */
export function validateManifest(manifest: WebRuntimeManifest): void {
  const safe = (relative: string) => relative.length > 0 && !relative.startsWith('/') && !/^[A-Za-z]:/.test(relative) && relative.split('/').every((part) => part && part !== '.' && part !== '..');
  for (const entry of manifest.packages) {
    if (!safe(entry.path) || !entry.url.startsWith('https://registry.npmjs.org/') || !/^sha512-[A-Za-z0-9+/=]+$/.test(entry.integrity)) throw new Error(`Invalid web runtime entry: ${entry.path}`);
  }
  for (const relative of manifest.bundled) if (!safe(relative)) throw new Error(`Invalid web runtime entry: ${relative}`);
}

let preparing: Promise<string> | undefined;

/** Folder holding `typescript`, `@vue/language-server`, … for this plugin build. */
export function webRuntimeModules(progress: Progress = () => {}): Promise<string> {
  return preparing ??= locate(progress).catch((error) => { preparing = undefined; throw error; });
}

async function download(entry: WebRuntimePackage): Promise<Uint8Array> {
  const response = await fetch(entry.url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`Download failed (HTTP ${response.status}): ${entry.url}`);
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.byteLength > MAX_TARBALL) throw new Error(`Package too large: ${entry.name}`);
  if (!integrityMatches(data, entry.integrity)) throw new Error(`Checksum mismatch for ${entry.name}@${entry.version}; download refused`);
  return data;
}

/** Unpacks one verified tarball into `<modules>/<entry.path>`; npm tarballs hold a single top folder (usually `package`). */
async function install(entry: WebRuntimePackage, data: Uint8Array, modules: string, scratch: string): Promise<void> {
  const work = path.join(scratch, randomUUID());
  await mkdir(work, { recursive: true });
  try {
    const archive = path.join(work, 'package.tgz');
    await writeFile(archive, data);
    const unpacked = path.join(work, 'out');
    await mkdir(unpacked);
    await run(systemTar(), ['-xzf', archive, '-C', unpacked], { timeout: 120_000 });
    const tops = (await readdir(unpacked, { withFileTypes: true })).filter((item) => item.isDirectory());
    if (tops.length !== 1) throw new Error(`Unexpected layout in ${entry.name}`);
    const destination = path.join(modules, ...entry.path.split('/'));
    await mkdir(path.dirname(destination), { recursive: true });
    await rename(path.join(unpacked, tops[0].name), destination);
  } finally { await rm(work, { recursive: true, force: true }); }
}

async function locate(progress: Progress): Promise<string> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const manifestFile = path.join(here, 'web-runtime.json');
  if (!existsSync(manifestFile)) {
    // Development and tests: the unpacked copy the build leaves in dist/.
    const dist = existsSync(path.join(here, 'web-runtime')) ? here : path.resolve(here, '../dist');
    return path.join(dist, 'web-runtime', 'node_modules');
  }
  const text = await readFile(manifestFile, 'utf8');
  const manifest = JSON.parse(text) as WebRuntimeManifest;
  validateManifest(manifest);
  const name = `web-runtime-${createHash('sha256').update(text).digest('hex').slice(0, 16)}`;
  const target = path.join(CACHE, name);
  if (existsSync(path.join(target, '.ready'))) return path.join(target, 'node_modules');

  await mkdir(CACHE, { recursive: true });
  const staging = `${target}.partial-${randomUUID()}`;
  const modules = path.join(staging, 'node_modules');
  const scratch = path.join(staging, '.download');
  await mkdir(scratch, { recursive: true });
  try {
    // Parents before children: a nested package is unpacked inside its parent's node_modules.
    const ordered = [...manifest.packages].sort((a, b) => a.path.split('/node_modules/').length - b.path.split('/node_modules/').length);
    const depths = [...new Set(ordered.map((entry) => entry.path.split('/node_modules/').length))];
    let done = 0;
    for (const depth of depths) {
      const level = ordered.filter((entry) => entry.path.split('/node_modules/').length === depth);
      for (let i = 0; i < level.length; i += PARALLEL) {
        await Promise.all(level.slice(i, i + PARALLEL).map(async (entry) => {
          await install(entry, await download(entry), modules, scratch);
          done++;
        }));
        progress(`Downloading the Vue / TypeScript service (first use): ${done}/${ordered.length}`);
      }
    }
    for (const relative of manifest.bundled) {
      await cp(path.join(here, 'web-runtime-bundled', ...relative.split('/')), path.join(modules, ...relative.split('/')), { recursive: true });
    }
    await rm(scratch, { recursive: true, force: true });
    await writeFile(path.join(staging, '.ready'), name);
    try { await rename(staging, target); }
    catch (error) { if (!existsSync(path.join(target, '.ready'))) throw error; }
  } finally { await rm(staging, { recursive: true, force: true }); }
  // Copies from older builds are no longer needed (best effort: one may still be in use by a running server).
  for (const entry of await readdir(CACHE).catch(() => [] as string[])) {
    if (entry.startsWith('web-runtime-') && entry !== name && !entry.includes('.partial-')) await rm(path.join(CACHE, entry), { recursive: true, force: true }).catch(() => {});
  }
  return path.join(target, 'node_modules');
}
