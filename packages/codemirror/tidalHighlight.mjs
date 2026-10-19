import { RangeSetBuilder } from '@codemirror/state';
import { Decoration, ViewPlugin } from '@codemirror/view';
import { highlightingFor } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { loadParser, parse } from 'hs2js';

// Real Haskell keywords tree-sitter-haskell can produce as *anonymous*
// tokens (node.type === the literal text, node.isNamed === false).
// Tidal snippets mostly only ever use let/in/where, but the grammar is a
// full Haskell grammar, so the rest are included defensively.
const KEYWORDS = new Set([
  'let',
  'in',
  'where',
  'case',
  'of',
  'if',
  'then',
  'else',
  'do',
  'class',
  'instance',
  'data',
  'type',
  'newtype',
  'import',
  'module',
  'deriving',
]);

// Maps a tree-sitter-haskell node to a highlight tag, or null to leave it
// uncolored and keep recursing into its children. Node type names come
// from the real hs2js parser's output, not the Haskell grammar's docs —
// see packages/codemirror/test/tidalHighlight.test.mjs for the reference
// snippets they were read off. Every matched type here is a leaf or has
// only same-span/anonymous children, so callers should NOT recurse
// further once a tag is found (see walkRanges below).
export function tagFor(node) {
  if (node.type === 'comment') return tags.comment; // `-- x` and `{- x -}` both use this node type
  if (node.type === 'string') return tags.string;
  if (node.type === 'integer' || node.type === 'float') return tags.number;
  if (node.type === 'constructor') return tags.typeName; // capitalized identifiers, e.g. True/False
  if (node.isNamed && node.type === 'operator') return tags.operator; // $ # + - ~> <~ & ...
  if (!node.isNamed && KEYWORDS.has(node.type)) return tags.keyword;
  return null;
}

// Walks the real parse tree, collecting {from, to, tag} for every node
// tagFor() classifies. Once a node matches, its children are skipped —
// every matched type above is either a leaf or has only same-span/
// anonymous children (verified against real parser output), so recursing
// further would only risk overlapping ranges. Exported (state-free) so
// it's testable directly against a real parsed tree without needing a
// live EditorView.
export function walkRanges(rootNode) {
  const ranges = [];
  (function walk(node) {
    const tag = tagFor(node);
    if (tag) {
      ranges.push({ from: node.startIndex, to: node.endIndex, tag });
      return;
    }
    for (let i = 0; i < node.childCount; i++) walk(node.child(i));
  })(rootNode);
  return ranges;
}

function buildDecorations(view) {
  let tree;
  try {
    tree = parse(view.state.doc.toString());
  } catch {
    return Decoration.none; // parser not loaded yet
  }
  const classCache = new Map();
  const classFor = (tag) => {
    if (!classCache.has(tag)) {
      classCache.set(tag, highlightingFor(view.state, [tag]));
    }
    return classCache.get(tag);
  };
  const builder = new RangeSetBuilder();
  for (const { from, to, tag } of walkRanges(tree.rootNode)) {
    const cls = classFor(tag);
    if (cls) builder.add(from, to, Decoration.mark({ class: cls }));
  }
  return builder.finish();
}

// Real tree-sitter-haskell-driven syntax highlighting, built directly as
// decorations rather than through CodeMirror's usual Language/Lezer
// pipeline (there's no Lezer grammar for Haskell here, and bridging
// tree-sitter's tree into Lezer's Parser interface is a much bigger job
// than this needs). `highlightingFor` is called standalone against the
// active HighlightStyle (defaultHighlightStyle, wired in basicSetup.mjs)
// to resolve theme-correct CSS classes, so this automatically matches
// every existing Strudel theme with zero new CSS — same class-resolution
// mechanism `javascript()` mode's own highlighting already uses.
export const tidalHighlightExtension = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildDecorations(view);
      if (!this.decorations.size) {
        // parser likely still loading (initTidal() hasn't resolved yet).
        // Assign fresh decorations directly, THEN dispatch an empty
        // transaction to force a redraw — update() only rebuilds on
        // docChanged, which this isn't, so the redraw must pick up
        // `this.decorations` as already-mutated state, not recompute it.
        loadParser().then(() => {
          this.decorations = buildDecorations(view);
          view.dispatch({});
        });
      }
    }
    update(update) {
      if (update.docChanged) {
        this.decorations = buildDecorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);
