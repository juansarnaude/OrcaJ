import { javascriptLanguage, jsxLanguage, typescriptLanguage, tsxLanguage } from '@codemirror/lang-javascript';
import {
  closeHoverTooltips, hasHoverTooltips, hoverTooltip, ViewPlugin, type EditorView, type ViewUpdate
} from '@codemirror/view';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { marked, type Token } from 'marked';
import type { HoverResult, Position } from '../src/types';
import { memberHighlighter } from './language';

function appendCode(parent: HTMLElement, text: string, language = ''): void {
  const code = document.createElement('code');
  const pre = document.createElement('pre');
  pre.append(code);
  parent.append(pre);
  const mode = language.split(/\s/, 1)[0].toLowerCase();
  const parser = mode === 'js' || mode === 'javascript' ? javascriptLanguage.parser
    : mode === 'jsx' ? jsxLanguage.parser : mode === 'tsx' ? tsxLanguage.parser
    : !mode || mode === 'ts' || mode === 'typescript' ? typescriptLanguage.parser : null;
  if (!parser) { code.textContent = text; return; }
  let offset = 0;
  highlightTree(parser.parse(text), [classHighlighter, memberHighlighter], (from, to, classes) => {
    if (from > offset) code.append(text.slice(offset, from));
    const span = document.createElement('span');
    span.className = classes;
    span.textContent = text.slice(from, to);
    code.append(span);
    offset = to;
  });
  code.append(text.slice(offset));
}

function appendText(parent: HTMLElement, text: string, tokens?: Token[]): void {
  if (tokens) appendTokens(parent, tokens);
  else parent.append(text);
}

// Hover documentation comes from project and dependency sources. Never turn it into active HTML or fetch linked assets.
function appendTokens(parent: HTMLElement, tokens: readonly Token[]): void {
  for (const token of tokens) {
    switch (token.type) {
      case 'space': break;
      case 'code': appendCode(parent, token.text, token.lang); break;
      case 'codespan': {
        const code = document.createElement('code');
        code.textContent = token.text;
        parent.append(code);
        break;
      }
      case 'list': {
        const list = document.createElement(token.ordered ? 'ol' : 'ul');
        if (token.ordered) list.setAttribute('start', String(token.start));
        for (const item of token.items) {
          const row = document.createElement('li');
          appendTokens(row, item.tokens);
          list.append(row);
        }
        parent.append(list);
        break;
      }
      case 'strong': case 'em': case 'del': case 'blockquote': case 'paragraph': case 'heading': {
        const tag = token.type === 'paragraph' ? 'p' : token.type === 'heading' ? 'h4' : token.type;
        const wrapper = document.createElement(tag);
        appendText(wrapper, token.text, token.tokens);
        parent.append(wrapper);
        break;
      }
      case 'br': case 'hr': parent.append(document.createElement(token.type)); break;
      case 'link': case 'text': appendText(parent, token.text, token.tokens); break;
      case 'escape': case 'image': parent.append(token.text); break;
      default: parent.append(token.raw);
    }
  }
}

function renderHover(contents: HoverResult['contents']): HTMLElement {
  const panel = document.createElement('div');
  panel.className = 'orcaj-hover';
  panel.setAttribute('role', 'tooltip');
  for (const part of Array.isArray(contents) ? contents : [contents]) {
    if (typeof part === 'string') appendTokens(panel, marked.lexer(part));
    else if ('language' in part) appendCode(panel, part.value, part.language);
    else if (part.kind === 'markdown') appendTokens(panel, marked.lexer(part.value));
    else if (part.value.trim()) {
      const paragraph = document.createElement('p');
      paragraph.textContent = part.value;
      panel.append(paragraph);
    }
  }
  return panel;
}

class HoverFlight {
  pending?: { from: number; to: number; controller: AbortController };
  cancel(): void { this.pending?.controller.abort(); this.pending = undefined; }
  update(update: ViewUpdate): void { if (update.docChanged || update.selectionSet) this.cancel(); }
  destroy(): void { this.cancel(); }
}

const hoverFlight = ViewPlugin.fromClass(HoverFlight, { eventHandlers: {
  mousemove(event, editor) {
    if (!this.pending) return;
    const offset = editor.posAtCoords({ x: event.clientX, y: event.clientY });
    if (offset === null || offset < this.pending.from || offset > this.pending.to) this.cancel();
  },
  mouseleave() { this.cancel(); },
  blur() { this.cancel(); }
} });

export function dismissSymbolHover(view: EditorView): boolean {
  view.plugin(hoverFlight)?.cancel();
  if (!hasHoverTooltips(view.state)) return false;
  view.dispatch({ effects: closeHoverTooltips });
  return true;
}

export function symbolHover(lookup: (position: Position, signal: AbortSignal) => Promise<HoverResult | null>) {
  return [hoverFlight, hoverTooltip(async (editor, offset, side) => {
    const word = editor.state.wordAt(offset);
    const flight = editor.plugin(hoverFlight);
    if (!word || !flight || (side < 0 && offset === word.from) || (side > 0 && offset === word.to)) return null;
    flight.cancel();
    const pending = { from: word.from, to: word.to, controller: new AbortController() };
    flight.pending = pending;
    const line = editor.state.doc.lineAt(word.from);
    try {
      const result = await lookup({ line: line.number - 1, character: word.from - line.from }, pending.controller.signal);
      if (!result || pending.controller.signal.aborted) return null;
      const dom = renderHover(result.contents);
      return dom.childNodes.length ? { pos: word.from, end: word.to, above: true, create: () => ({ dom }) } : null;
    } catch {
      // Documentation is optional; an unavailable or cancelled hover never takes over the editor status.
      return null;
    } finally {
      if (flight.pending === pending) flight.pending = undefined;
    }
  }, { hoverTime: 350, hideOnChange: true })];
}
