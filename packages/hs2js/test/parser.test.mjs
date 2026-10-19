/*
parser.test.mjs - <short description TODO>
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/hs2js/test/parser.test.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, it, expect, beforeAll } from 'vitest';
import { setBase, loadParser, parse } from '../src/parser.mjs';

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures') + '/';

beforeAll(async () => {
  setBase(fixturesDir);
  await loadParser();
});

const countTopSplices = (tree) =>
  tree.rootNode.namedChildren[0].namedChildren.filter((n) => n.type === 'top_splice').length;

describe('parser.mjs parse() (no newline mangling)', () => {
  // regression test: parse() used to collapse every single newline into a
  // space before parsing, which merged separate d1/d2/... lines into one
  // broken statement instead of two independent ones — silently dropping
  // every statement but the first when typing multiple orbits.
  it('parses two separate d1/d2 lines as two separate top-level statements', () => {
    const tree = parse('d1 $ s "bd*4"\nd2 $ s "[- hh]*4"');
    expect(countTopSplices(tree)).toBe(2);
    expect(tree.rootNode.toString()).not.toContain('ERROR');
  });

  it('parses a soft-wrapped single statement spanning multiple lines', () => {
    const tree = parse('d1 $ n "0 1 2 3"\n  # s "bd sn"');
    expect(countTopSplices(tree)).toBe(1);
    expect(tree.rootNode.toString()).not.toContain('ERROR');
  });

  it('parses a multi-binding let expression without mangling its layout', () => {
    const tree = parse('d1 $ (let x = 1\n          y = 2\n      in n (x + y)) # s "bd"');
    expect(tree.rootNode.toString()).not.toContain('ERROR');
  });
});
