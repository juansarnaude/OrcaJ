import type { Range } from './types';

/**
 * With several implementations of an interface, Spring picks one by `@Primary`, `@Qualifier` or the injection point's
 * name. This reads those hints from the source so the likeliest bean comes first and says why.
 */
export type BeanRank = { rank: number; badges: string[] };

const SUFFIX = /(?:Impl|Implementation)$/;

/** Name of the field or parameter declared right after the type under the cursor: `PaymentGateway gateway;` → `gateway`. */
export function injectionName(line: string, character: number): string | undefined {
  let end = character;
  while (end < line.length && /[\w$]/.test(line[end])) end++;
  const rest = line.slice(end);
  return rest.match(/^\s*(?:<[^>]*>)?\s+([a-z_$][\w$]*)\s*(?:[;=,)]|$)/)?.[1];
}

function decoratorsAbove(lines: string[], line: number): string {
  const collected: string[] = [lines[line] ?? ''];
  for (let at = line - 1; at >= 0 && line - at <= 15; at--) {
    const current = lines[at].trim();
    if (/[;}]$/.test(current) || /^(?:package|import)\b/.test(current)) break;
    collected.unshift(lines[at]);
  }
  return collected.join('\n');
}

export function rankBean(text: string, range: Range, className: string | undefined, file: string, wanted?: string): BeanRank {
  const lines = text.split(/\r?\n/);
  const header = decoratorsAbove(lines, range.start.line);
  const badges: string[] = [];
  let rank = 10;
  const names = new Set<string>();
  if (className) names.add(className.replace(SUFFIX, '').replace(/^./, (first) => first.toLowerCase()));
  const named = header.match(/@(?:Component|Service|Repository|Controller|Bean)\(\s*(?:value\s*=\s*)?"([^"]+)"/)?.[1];
  if (named) names.add(named);
  if (/@Primary\b/.test(header)) { badges.push('@Primary'); rank -= 4; }
  const qualifier = header.match(/@Qualifier\(\s*(?:value\s*=\s*)?"([^"]+)"/)?.[1];
  if (qualifier) { badges.push(`@Qualifier("${qualifier}")`); names.add(qualifier); }
  if (wanted && [...names].some((name) => name.toLowerCase() === wanted.toLowerCase())) { badges.unshift(`name matches "${wanted}"`); rank -= 8; }
  const profile = header.match(/@Profile\(\s*(?:value\s*=\s*)?([^)]*)\)/)?.[1]?.replace(/\s+/g, ' ').trim();
  if (profile) { badges.push(`@Profile(${profile})`); rank += 2; }
  if (/@Conditional\w*\b/.test(header)) { badges.push('@Conditional…'); rank += 2; }
  if (/@Deprecated\b/.test(header)) { badges.push('@Deprecated'); rank += 3; }
  if (/(?:^|[\\/])src[\\/]test[\\/]/.test(file)) { badges.push('test'); rank += 6; }
  if (/\babstract\s+class\b/.test(header)) { badges.push('abstract'); rank += 5; }
  return { rank, badges };
}
