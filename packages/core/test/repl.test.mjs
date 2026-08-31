/*
repl.test.mjs - <short description TODO>
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/core/test/repl.test.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { describe, it, expect } from 'vitest';
import { repl, pure } from '../index.mjs';

// Pattern.prototype.p's `id.includes('$')` check (injected by
// injectPatternMethods() inside repl()) assumed id is always a string,
// unguarded — unlike the type-checked `typeof id === 'string' &&` guard
// immediately above it in the same function. Not Tidal-specific: Strudel's
// own native `.d1`..`.d9` getters (repl.mjs's own
// `Object.defineProperty(Pattern.prototype, 'd'+i, {get(){return
// this.p(i)}})`) also pass a plain number id, so any pattern evaluated via
// `.d1`/`.p(1)` throws "id.includes is not a function" — a real, general
// bug, just never exercised because `$: pattern` (string-labeled) is the
// commonly-used, well-tested path.
describe('repl', () => {
  it('evaluate() does not throw when a pattern uses a numeric .dN id (e.g. pure(1).d1)', async () => {
    globalThis.pure = pure;
    const r = repl({
      defaultOutput: () => {},
      getTime: () => 0,
      setInterval: () => 0,
      clearInterval: () => {},
    });
    await r.evaluate('pure(1).d1', false);
    expect(r.state.evalError).toBeUndefined();
  });

  it('.p() still works correctly for its original string-id use cases (anonymous $ patterns, _-muting)', async () => {
    globalThis.pure = pure;
    const r = repl({
      defaultOutput: () => {},
      getTime: () => 0,
      setInterval: () => 0,
      clearInterval: () => {},
    });
    await r.evaluate('pure(1).p("$: foo")', false);
    expect(r.state.evalError).toBeUndefined();
    await r.evaluate('pure(1).p("bd_")', false);
    expect(r.state.evalError).toBeUndefined();
  });
});
