import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebLanguageServer } from '../src/web-language-server';

const root = await mkdtemp(path.join(tmpdir(), 'orcaj-hover-'));
const file = path.join(root, 'example.ts');
const uri = pathToFileURL(file).href;
const lines = [
  '/** Captures a screenshot when requested.',
  ' * @example',
  ' * ```ts',
  ' * capture("on");',
  ' * ```',
  ' */',
  'function capture(mode: "on" | "off"): void {}',
  'capture("off");'
];
const source = lines.join('\n');
const position = { line: lines.length - 1, character: 1 };
const server = new WebLanguageServer(root, console.log, console.error);
try {
  await writeFile(file, source);
  assert.equal(await server.hover(uri, source, position), null, 'hover does not launch a cold server');
  await server.sync(uri, source);
  const docs = JSON.stringify((await server.hover(uri, source, position, AbortSignal.timeout(7000)))?.contents ?? '');
  assert.match(docs, /function capture\(mode:/, 'hover contains the TypeScript signature');
  assert.match(docs, /Captures a screenshot when requested/, 'hover contains documentation');
  assert.match(docs, /```ts\b.*capture\(/, 'hover preserves the fenced example');

  const edited = source.replaceAll('capture(', 'captureOnly(');
  const unsaved = JSON.stringify((await server.hover(uri, edited, position, AbortSignal.timeout(7000)))?.contents ?? '');
  assert.match(unsaved, /function captureOnly\(mode:/, 'hover sees the unsaved buffer');
  assert.equal(await server.hover(uri, edited, position, AbortSignal.abort()), null, 'cancelled hover returns no content');
  console.log('PASS: real TypeScript hover signature, JSDoc, fenced example, unsaved source and cancellation');
} finally {
  server.dispose();
  // The Windows language-server process can briefly hold its working directory after kill().
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}
