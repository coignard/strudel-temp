/*
tidalHighlight.test.mjs - <short description TODO>
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/codemirror/test/tidalHighlight.test.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { describe, it, expect, beforeAll } from 'vitest';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { tags } from '@lezer/highlight';
import { setBase, loadParser, parse } from 'hs2js';
import { tagFor, walkRanges } from '../tidalHighlight.mjs';

// Reuses hs2js's own vendored fixture WASM binaries rather than duplicating
// them — see packages/hs2js/test/parser.test.mjs for the same pattern.
const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), '../../hs2js/test/fixtures') + '/';

function textsFor(code, tag) {
  const tree = parse(code);
  return walkRanges(tree.rootNode)
    .filter((r) => r.tag === tag)
    .map((r) => code.slice(r.from, r.to));
}

describe('tidalHighlight', () => {
  beforeAll(async () => {
    setBase(fixturesDir);
    await loadParser();
  });

  // Node-type classifications below were read off the real parser's output
  // for representative Tidal/Haskell snippets before writing tagFor().

  it('tags line and block comments as comments, whole span including delimiters', () => {
    expect(textsFor('-- a comment\nd1 $ s "bd sn"', tags.comment)).toStrictEqual(['-- a comment']);
    expect(textsFor('{- block comment -} d1 $ s "bd sn"', tags.comment)).toStrictEqual(['{- block comment -}']);
  });

  it('tags mini-notation strings as strings, whole span including quotes', () => {
    expect(textsFor('d1 $ n "0 1 2 3" # s "bd(3,8)"', tags.string)).toStrictEqual(['"0 1 2 3"', '"bd(3,8)"']);
  });

  it('tags integers and floats as numbers, including inside a negation/parens', () => {
    expect(textsFor('d1 $ s "bd sn" # speed (-0.5)', tags.number)).toStrictEqual(['0.5']);
    expect(textsFor('d1 $ n "0 .. 3" # speed (1%2)', tags.number)).toStrictEqual(['1', '2']);
  });

  it('tags let/in/where as keywords, but not identifiers that happen to be named the same', () => {
    expect(textsFor('let x = 3.5 in x + 1', tags.keyword)).toStrictEqual(['let', 'in']);
    expect(textsFor('f x = x + 1 where y = True', tags.keyword)).toStrictEqual(['where']);
  });

  it('tags capitalized constructors (True/False) distinctly from lowercase identifiers', () => {
    expect(textsFor('f x = x + 1 where y = True', tags.typeName)).toStrictEqual(['True']);
  });

  it('tags symbolic infix operators, including Tidal-specific ones', () => {
    expect(textsFor('d1 $ 0.25 ~> s "bd sn"', tags.operator)).toStrictEqual(['$', '~>']);
    expect(textsFor('d1 $ s "bd sn" & rev & fast 2', tags.operator)).toStrictEqual(['$', '&', '&']);
    expect(textsFor('d1 $ n "0 1 2 3" # s "bd sn"', tags.operator)).toStrictEqual(['$', '#']);
  });

  it('does not tag plain identifiers (d1, n, s, speed, ...) at all', () => {
    const code = 'd1 $ n "0 1 2 3" # s "bd sn"';
    const tree = parse(code);
    const allRanges = walkRanges(tree.rootNode);
    expect(allRanges.some((r) => code.slice(r.from, r.to) === 'n')).toBe(false);
    expect(allRanges.some((r) => code.slice(r.from, r.to) === 's')).toBe(false);
  });

  it('produces no overlapping ranges for a realistic multi-feature snippet', () => {
    const code = '-- comment\nd1 $ n "0 1 2 3" # s "bd sn" # speed (-0.5) # pan (1%2)';
    const tree = parse(code);
    const ranges = walkRanges(tree.rootNode).sort((a, b) => a.from - b.from);
    for (let i = 1; i < ranges.length; i++) {
      expect(ranges[i].from).toBeGreaterThanOrEqual(ranges[i - 1].to);
    }
  });

  it('tagFor returns null for structural nodes (apply/infix/literal wrappers)', () => {
    const tree = parse('d1 $ s "bd sn"');
    // the root and its immediate structural children shouldn't themselves carry a tag
    expect(tagFor(tree.rootNode)).toBeNull();
  });
});
