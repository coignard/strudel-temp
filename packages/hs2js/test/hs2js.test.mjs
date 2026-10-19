/*
hs2js.test.mjs - <short description TODO>
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/hs2js/test/hs2js.test.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { describe, it, expect } from 'vitest';
import { run } from '../src/hs2js.mjs';

// Minimal hand-built stand-ins for tree-sitter-haskell nodes: run() only
// reads .type/.text/.children, so these don't need a real parser.
const int = (text) => ({ type: 'integer', text, children: [] });
const op = (text) => ({ type: 'operator', text, children: [] });
const paren = { type: '(', text: '(', children: [] };

describe('hs2js run() sections', () => {
  // (10 -) means \y -> 10 - y; using subtraction (non-commutative) so a
  // swapped operand order actually changes the result and the regression
  // is caught, unlike with e.g. +.
  it('left_section: (10 -) applied to 3 is 10 - 3, not 3 - 10', () => {
    const leftSection = { type: 'left_section', children: [paren, int('10'), op('-')] };
    const fn = run(leftSection, {}, {});
    expect(fn(3)).toBe(7);
  });

  it('right_section: (- 3) applied to 10 is 10 - 3, not 3 - 10', () => {
    const rightSection = { type: 'right_section', children: [paren, op('-'), int('3')] };
    const fn = run(rightSection, {}, {});
    expect(fn(10)).toBe(7);
  });

  // regression test: negation had no case, so `default` saw 2 children
  // (the '-' token and the value) and threw 'unhandled branch type'
  it('negation: -1 evaluates to -1, not a thrown error', () => {
    const negation = { type: 'negation', children: [{ type: '-', text: '-', children: [] }, int('1')] };
    expect(run(negation, {}, {})).toBe(-1);
  });

  // regression test: tuple had no case, so `default` saw 5 children
  // ('(', elem, ',', elem, ')') and threw 'unhandled branch type' — blocks
  // e.g. timeCat [(1, s "bd"), (2, s "sn")], which needs a list of pairs
  it('tuple: (1, 2) evaluates to the array [1, 2], not a thrown error', () => {
    const comma = { type: ',', text: ',', children: [] };
    const closeParen = { type: ')', text: ')', children: [] };
    const tuple = { type: 'tuple', children: [paren, int('1'), comma, int('2'), closeParen] };
    expect(run(tuple, {}, {})).toStrictEqual([1, 2]);
  });

  // regression test: '%' (Haskell's Ratio constructor, e.g. `1 % 4`) had no
  // case in runInfix's default switch and threw 'unexpected infix operator %'
  it('%: 1 % 4 evaluates to 0.25, not a thrown error', () => {
    const infixNode = { type: 'infix', children: [int('1'), op('%'), int('4')] };
    expect(run(infixNode, {}, {})).toBe(0.25);
  });

  // regression test: a bare `comment` leaf (real tree-sitter-haskell node
  // type for both `-- x` and `{- x -}`) had no case, so `default` saw 0
  // children and threw 'unhandled leaf type comment' — reachable directly
  // whenever the whole evaluated buffer/block is just a comment line, e.g.
  // haskell's root node has a single `comment` child with no `declarations`
  // sibling at all in that case (see the two tests below)
  const comment = (text) => ({ type: 'comment', text, children: [] });
  it('comment: a bare comment node evaluates to undefined, not a thrown error', () => {
    expect(run(comment('-- x'), {}, {})).toBeUndefined();
  });

  // regression test: haskell/declarations previously had no case for a
  // `comment` sibling at all — haskell fell into the generic '>1 children'
  // branch ('unhandled branch type haskell') when a comment sat beside a
  // `declarations` node, and declarations' own forEach blindly ran every
  // child including comments (masking the real result with undefined, or
  // crashing outright per the leaf case above).
  it('haskell root: a comment beside declarations does not crash and does not clobber the real result', () => {
    const decl = { type: 'declarations', children: [int('42')] };
    expect(run({ type: 'haskell', children: [comment('-- leading'), decl] }, {}, {})).toBe(42);
    expect(run({ type: 'haskell', children: [decl, comment('-- trailing')] }, {}, {})).toBe(42);
  });

  it('haskell root: a comment-only buffer (no declarations at all) evaluates to undefined', () => {
    expect(run({ type: 'haskell', children: [comment('-- just a comment')] }, {}, {})).toBeUndefined();
  });

  it('declarations: a comment between two real statements does not clobber the later one', () => {
    const declarations = {
      type: 'declarations',
      children: [int('1'), comment('-- note'), int('42')],
    };
    expect(run(declarations, {}, {})).toBe(42);
  });
});
