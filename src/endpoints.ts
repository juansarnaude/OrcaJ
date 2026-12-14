/**
 * Spring endpoints read straight from the source text: `@GetMapping("/x")` & co., joined with the class-level
 * `@RequestMapping`. No Spring, no language server: it is quick and works while Java is still importing.
 */
export type Endpoint = { method: string; path: string; className: string; methodName: string; line: number; character: number };

const MAPPING = /@(Get|Post|Put|Delete|Patch|Request)Mapping\b/g;
const HTTP = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];

/** Same length as the input: comments become spaces (newlines stay) so offsets still point into the original. */
export function maskComments(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i], next = text[i + 1];
    if (c === '"' && text.startsWith('"""', i)) {
      const end = text.indexOf('"""', i + 3);
      const stop = end < 0 ? text.length : end + 3;
      out += text.slice(i, stop); i = stop - 1;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1); i = j;
    } else if (c === '/' && next === '/') {
      let j = i; while (j < text.length && text[j] !== '\n') j++;
      out += ' '.repeat(j - i); i = j - 1;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\r\n]/g, ' '); i = stop - 1;
    } else out += c;
  }
  return out;
}

/** Index of the bracket closing the one at `open`, skipping string literals. -1 when unbalanced. */
function closing(text: string, open: number): number {
  const pair: Record<string, string> = { '(': ')', '{': '}' };
  const start = text[open], end = pair[start];
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") { i++; while (i < text.length && text[i] !== c && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1; continue; }
    if (c === start) depth++;
    else if (c === end && --depth === 0) return i;
  }
  return -1;
}

/** Splits `a, b = c, {d, e}` at top-level commas. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0, current = '', quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { current += c; if (c === '\\') current += text[++i] ?? ''; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; current += c; continue; }
    if ('({['.includes(c)) depth++;
    else if (')}]'.includes(c)) depth--;
    if (c === ',' && depth === 0) { parts.push(current.trim()); current = ''; } else current += c;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function pathValues(expression: string): string[] {
  const inner = expression.trim().replace(/^\{([\s\S]*)\}$/, '$1');
  const values = splitTop(inner).map((part) => {
    const literal = part.match(/^"((?:[^"\\]|\\.)*)"$/);
    return literal ? literal[1] : `{${part.replace(/\s+/g, '')}}`;
  });
  return values.length ? values : [''];
}

function methodValues(expression: string): string[] {
  return [...expression.matchAll(/\b([A-Z]{3,7})\b/g)].map((match) => match[1]).filter((name) => HTTP.includes(name) || ['HEAD', 'OPTIONS', 'TRACE'].includes(name));
}

/** `value`/`path` and `method` out of an annotation's argument list (`("/x")`, `(path = {...}, method = ...)`). */
function annotationArguments(args: string): { paths: string[]; methods: string[] } {
  let paths: string[] | undefined;
  let methods: string[] = [];
  for (const [index, part] of splitTop(args).entries()) {
    const named = part.match(/^(\w+)\s*=\s*([\s\S]*)$/);
    if (named) {
      if (named[1] === 'value' || named[1] === 'path') paths = pathValues(named[2]);
      else if (named[1] === 'method') methods = methodValues(named[2]);
    } else if (index === 0) paths = pathValues(part);
  }
  return { paths: paths ?? [''], methods };
}

export function joinPaths(base: string, path: string): string {
  const joined = `/${base}/${path}`.replace(/\/{2,}/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined;
}

type Annotation = { kind: string; start: number; end: number; paths: string[]; methods: string[] };

function annotationAt(masked: string, at: number): Annotation | undefined {
  MAPPING.lastIndex = at;
  const match = MAPPING.exec(masked);
  if (!match || match.index !== at) return undefined;
  let end = at + match[0].length;
  let args = '';
  let probe = end; while (/\s/.test(masked[probe] ?? '')) probe++;
  if (masked[probe] === '(') {
    const close = closing(masked, probe);
    if (close < 0) return undefined;
    args = masked.slice(probe + 1, close); end = close + 1;
  }
  const parsed = annotationArguments(args);
  const kind = match[1].toUpperCase();
  return { kind, start: at, end, paths: parsed.paths, methods: kind === 'REQUEST' ? parsed.methods : [kind] };
}

type Declaration = { type: 'class' | 'method'; name: string; nameAt: number; bodyStart: number; bodyEnd: number };

/** What the annotation at `after` decorates: skips further annotations, then reads the class or method header. */
function declarationAfter(masked: string, after: number): Declaration | undefined {
  let i = after;
  for (;;) {
    while (/\s/.test(masked[i] ?? '')) i++;
    if (masked[i] !== '@') break;
    i++; while (/[\w.]/.test(masked[i] ?? '')) i++;
    let probe = i; while (/\s/.test(masked[probe] ?? '')) probe++;
    if (masked[probe] === '(') { const close = closing(masked, probe); if (close < 0) return undefined; i = close + 1; }
  }
  const stop = masked.slice(i).search(/[{;]/);
  if (stop < 0) return undefined;
  const header = masked.slice(i, i + stop);
  const typeMatch = header.match(/\b(?:class|interface|record|enum)\s+([A-Za-z_$][\w$]*)/);
  const bodyStart = i + stop;
  if (typeMatch && masked[bodyStart] === '{') {
    const nameAt = i + (typeMatch.index ?? 0) + typeMatch[0].length - typeMatch[1].length;
    return { type: 'class', name: typeMatch[1], nameAt, bodyStart, bodyEnd: closing(masked, bodyStart) };
  }
  const call = header.indexOf('(');
  if (call < 0) return undefined;
  const name = header.slice(0, call).match(/([A-Za-z_$][\w$]*)\s*$/);
  if (!name) return undefined;
  return { type: 'method', name: name[1], nameAt: i + (name.index ?? 0), bodyStart, bodyEnd: bodyStart };
}

export function parseEndpoints(text: string): Endpoint[] {
  const masked = maskComments(text);
  const lineStarts = [0];
  for (let i = 0; i < masked.length; i++) if (masked[i] === '\n') lineStarts.push(i + 1);
  const where = (offset: number) => {
    let low = 0, high = lineStarts.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (lineStarts[mid] <= offset) low = mid; else high = mid - 1; }
    return { line: low, character: offset - lineStarts[low] };
  };
  const classes: { name: string; start: number; end: number; paths: string[] }[] = [];
  const methods: { annotation: Annotation; declaration: Declaration }[] = [];
  MAPPING.lastIndex = 0;
  for (let match = MAPPING.exec(masked); match; match = MAPPING.exec(masked)) {
    const annotation = annotationAt(masked, match.index);
    if (!annotation) continue;
    const declaration = declarationAfter(masked, annotation.end);
    if (!declaration) continue;
    if (declaration.type === 'class') classes.push({ name: declaration.name, start: declaration.bodyStart, end: declaration.bodyEnd < 0 ? masked.length : declaration.bodyEnd, paths: annotation.paths });
    else methods.push({ annotation, declaration });
    MAPPING.lastIndex = annotation.end;
  }
  const found: Endpoint[] = [];
  for (const { annotation, declaration } of methods) {
    const owner = classes.filter((item) => item.start < declaration.nameAt && declaration.nameAt < item.end).sort((a, b) => b.start - a.start)[0];
    const className = owner?.name ?? enclosingClass(masked, declaration.nameAt);
    const { line, character } = where(declaration.nameAt);
    for (const base of owner?.paths ?? ['']) for (const path of annotation.paths) {
      for (const method of annotation.methods.length ? annotation.methods : ['ANY']) found.push({ method, path: joinPaths(base, path), className, methodName: declaration.name, line, character });
    }
  }
  return found.sort((a, b) => a.line - b.line || a.method.localeCompare(b.method));
}

function enclosingClass(masked: string, at: number): string {
  let name = '';
  for (const match of masked.slice(0, at).matchAll(/\b(?:class|interface|record)\s+([A-Za-z_$][\w$]*)/g)) name = match[1];
  return name;
}
