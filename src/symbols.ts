import type { Range, Target } from './types';

const KINDS: Record<number, string> = { 2: 'module', 3: 'namespace', 5: 'class', 6: 'method', 7: 'property', 8: 'field', 9: 'constructor', 10: 'enum', 11: 'interface', 12: 'function', 13: 'variable', 14: 'constant', 22: 'enum member', 23: 'struct', 26: 'type parameter' };
/** Locals and parameters are noise in a structure list. */
const SKIPPED = new Set([13, 15, 16, 17, 18, 19, 20, 21, 24, 25, 26]);

type DocumentSymbol = { name: string; kind: number; detail?: string; range: Range; selectionRange?: Range; children?: DocumentSymbol[]; location?: { uri: string; range: Range }; containerName?: string };

/** `textDocument/documentSymbol` gives either a tree (DocumentSymbol) or a flat list (SymbolInformation); both become a flat, ordered list. */
export function flattenSymbols(uri: string, value: unknown): Target[] {
  const out: Target[] = [];
  const visit = (symbol: DocumentSymbol, parents: string[]) => {
    const range = symbol.selectionRange ?? symbol.location?.range ?? symbol.range;
    if (!range || !SKIPPED.has(symbol.kind)) {
      if (range) {
        const container = symbol.containerName ? [symbol.containerName] : parents;
        out.push({ uri: symbol.location?.uri ?? uri, range, label: KINDS[symbol.kind] ?? 'symbol', symbol: symbol.name, signature: symbol.detail ?? '', packageName: container.join('.'), source: 'project' });
      }
    }
    for (const child of symbol.children ?? []) visit(child, [...parents, symbol.name]);
  };
  if (Array.isArray(value)) for (const symbol of value as DocumentSymbol[]) visit(symbol, []);
  return out.filter((target) => target.uri === uri).sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character);
}

type CallItem = { name: string; kind: number; detail?: string; uri: string; range: Range; selectionRange: Range };

/** The callers of a method as navigation targets (the position is the caller's name, so Ctrl+B-style preview works). */
export function callerTargets(value: unknown): Target[] {
  if (!Array.isArray(value)) return [];
  const out: Target[] = [];
  for (const call of value as { from?: CallItem; fromRanges?: Range[] }[]) {
    const from = call.from;
    if (!from?.uri || !from.selectionRange) continue;
    const decodedName = decodeURIComponent(from.uri.split('/').pop()?.split('?')[0] ?? from.uri);
    out.push({ uri: from.uri, range: call.fromRanges?.[0] ?? from.selectionRange, label: decodedName, symbol: from.name, signature: from.detail ?? '' });
  }
  return out;
}
