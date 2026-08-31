/*
tidal.test.mjs - <short description TODO>
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/tidal/test/tidal.test.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { describe, it, expect } from 'vitest';
import * as core from '@strudel/core';
import {
  pure,
  s,
  fast,
  iterBack,
  chunkBack,
  sometimesBy,
  degradeBy,
  undegradeBy,
  stack,
  reify,
  rev,
  n,
  segment,
  chooseWith,
  wchoose,
  rand,
  fastcat,
  euclid,
  fastGap,
  slowcat,
  zoom,
} from '@strudel/core';
import { m } from '@strudel/mini';
import { getInfixOperators, registerOrbits, registerStdlib, registerParams } from '../tidal.mjs';

const sameFirst = (a, b) => expect(a.sortHapsByPart().firstCycle()).toStrictEqual(b.sortHapsByPart().firstCycle());

describe('tidal.mjs infix operators', () => {
  const ops = getInfixOperators();

  // regression test for a bug where `t ~> p` shifted t instead of p
  it('~> shifts the right operand later by the left operand (t ~> p, not p ~> t)', () => {
    sameFirst(ops['~>'](0.25, pure('bd')), pure('bd').late(0.25));
  });

  it('<~ shifts the right operand earlier by the left operand', () => {
    sameFirst(ops['<~'](0.25, pure('bd')), pure('bd').early(0.25));
  });
});

describe('tidal.mjs registerOrbits', () => {
  // regression test for a bug where d1..d9 used string ids ('d1') instead
  // of the numeric ids @strudel/core's own solo/hush logic expects
  it('registers d1..d9 under numeric orbit ids, not string ones', () => {
    const calls = [];
    const fakePattern = { p: (id) => calls.push(id) };
    const target = registerOrbits({});
    for (let i = 1; i <= 9; i++) {
      target[`d${i}`](fakePattern);
    }
    expect(calls).toStrictEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe("tidal.mjs registerStdlib: within / within'", () => {
  const stdlib = registerStdlib({});
  const pat = () => s(m('bd hh cp sd'));

  // exact values from Tidal's own docs for Sound.Tidal.UI.within, verified
  // against a real evaluate() before writing this test
  it('within (0,0.25) (fast 2) sounds like "[bd hh] hh cp sd" — applies f to the whole pattern first', () => {
    const result = stdlib.within([0, 0.25])((p) => fast(2, p))(pat());
    const haps = result
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => `${h.whole.begin.toFraction()}:${h.value.s}`);
    expect(haps).toStrictEqual(['0:bd', '1/8:hh', '1/4:hh', '1/2:cp', '3/4:sd']);
  });

  // Tidal's own docs contrast this with within — same inputs, different
  // (zoom+compress, not just filter-then-apply) result
  it('within\' (0,0.25) (fast 2) sounds like "[bd bd] hh cp sd" — zooms into the slice, applies f, compresses back', () => {
    const result = stdlib["within'"]([0, 0.25])((p) => fast(2, p))(pat());
    const haps = result
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => `${h.whole.begin.toFraction()}:${h.value.s}`);
    expect(haps).toStrictEqual(['0:bd', '1/8:bd', '1/4:hh', '1/2:cp', '3/4:sd']);
  });
});

describe("tidal.mjs registerStdlib: iter'/chunk' aliases", () => {
  const stdlib = registerStdlib({});

  it("iter' is Strudel's iterBack (Strudel's own docs: \"known as iter' in tidalcycles\")", () => {
    expect(stdlib["iter'"]).toBe(iterBack);
  });

  it("chunk' is Strudel's chunkBack (Strudel's own docs: \"known as chunk' in tidalcycles\")", () => {
    expect(stdlib["chunk'"]).toBe(chunkBack);
  });
});

describe("tidal.mjs registerStdlib: sometimesBy' family", () => {
  const stdlib = registerStdlib({});
  const marker = (p) => fast(2, p); // any timing-changing f works to tell branches apart

  // sometimesBy' x f pat = overlay (degradeBy x pat) (unDegradeBy x $ f pat)
  // — degradeBy/undegradeBy threshold the SAME rand signal against x and
  // 1-x respectively, which are only complementary partitions at x=0.5;
  // for other x (including the x=0/x=1 edges) they can overlap or leave
  // gaps, so there's no clean identity/fully-applied boundary case to test
  // against. Verify directly against an independently-written copy of the
  // formula instead (deterministic: Strudel's rand is a seeded signal, not
  // true randomness, so both sides see identical values).
  const reference = (x, f, pat) => stack(degradeBy(x, pat), f(undegradeBy(x, pat)));

  it("sometimesBy' x f pat matches overlay(degradeBy(x,pat), f(undegradeBy(x,pat)))", () => {
    for (const x of [0, 0.3, 0.5, 0.7, 1]) {
      sameFirst(stdlib["sometimesBy'"](x)(marker)(pure('bd')), reference(x, marker, pure('bd')));
    }
  });

  it("sometimes'/often'/rarely'/almostAlways' are sometimesBy' at their documented probabilities", () => {
    sameFirst(stdlib["sometimes'"](marker)(pure('bd')), reference(0.5, marker, pure('bd')));
    sameFirst(stdlib["often'"](marker)(pure('bd')), reference(0.75, marker, pure('bd')));
    sameFirst(stdlib["rarely'"](marker)(pure('bd')), reference(0.25, marker, pure('bd')));
    sameFirst(stdlib["almostAlways'"](marker)(pure('bd')), reference(0.9, marker, pure('bd')));
  });

  // real Tidal's almostNever' actually delegates to the non-prime
  // sometimesBy (0.1), not sometimesBy' — a source quirk, ported faithfully
  it("almostNever' delegates to plain sometimesBy(0.1, ...), not sometimesBy'", () => {
    sameFirst(stdlib["almostNever'"](marker)(pure('bd')), sometimesBy(0.1, marker, pure('bd')));
  });
});

describe("tidal.mjs registerStdlib: ghost family", () => {
  const stdlib = registerStdlib({});
  const f = (x) => x; // identity, so this test is purely about the layering/timing, not ghost's control-value chain

  // ghostWith a f p = superimpose (((a*2.5) `rotR`) . f) $ superimpose (((a*1.5) `rotR`) . f) p
  // — nested, so the second superimpose also echoes the first echo, not
  // just the original: 4 layers total (p, f(p).late(1.5a), f(p).late(2.5a),
  // f(f(p).late(1.5a)).late(2.5a)), matching the source's nesting exactly
  // rather than a flatter "3 independent copies" reading of the docs.
  it('ghostWith nests the second superimpose on top of the first (4 layers, not 3)', () => {
    const reference = (a, fn, pat) => {
      const p = reify(pat);
      const withFirstEcho = stack(p, fn(p).late(a * 1.5));
      return stack(withFirstEcho, fn(withFirstEcho).late(a * 2.5));
    };
    sameFirst(stdlib.ghostWith(0.125)(f)(pure('bd')), reference(0.125, f, pure('bd')));
  });

  it("ghost'' is exactly ghostWith (no control-value chain applied)", () => {
    expect(stdlib["ghost''"]).toBe(stdlib.ghostWith);
  });

  // ghost' and ghost (= ghost' 0.125) additionally apply a gain/end/speed
  // control chain via the |*|/|>/|*| alignment operators. This only checks
  // it runs without throwing and produces real haps with gain/speed/end
  // set, i.e. that the control chain is wired up — it doesn't independently
  // reverify the exact gain/end/speed VALUES against real Tidal.
  it("ghost'/ghost run without throwing and set gain/end/speed on their haps", () => {
    for (const pat of [stdlib["ghost'"](0.125)(s(m('bd'))), stdlib.ghost(s(m('bd')))]) {
      const haps = pat.queryArc(0, 1);
      expect(haps.length).toBeGreaterThan(0);
      expect(haps.some((h) => 'gain' in h.value && 'end' in h.value && 'speed' in h.value)).toBe(true);
    }
  });
});

const fmt = (pat, n = 1) =>
  pat
    .queryArc(0, n)
    .sort((a, b) => a.whole.begin - b.whole.begin)
    .map((h) => `${h.whole.begin.toFraction()}:${h.value.s ?? h.value}`);

describe('tidal.mjs registerStdlib: layer/stutter/trunc/swap', () => {
  const stdlib = registerStdlib({});

  // layer fs p = stack $ map ($ p) fs
  it('layer applies every function in the list to p and stacks the results', () => {
    sameFirst(stdlib.layer([(p) => p, rev])(pure('bd')), stack(pure('bd'), rev(pure('bd'))));
  });

  // stutter n t p = stack $ map (\i -> (t*i) `rotR` p) [0..(n-1)]
  it('stutter n t p stacks n copies of p, each delayed by t*i', () => {
    const result = stdlib.stutter(3)(0.1)(pure('bd'));
    const expected = stack(pure('bd'), pure('bd').late(0.1), pure('bd').late(0.2));
    sameFirst(result, expected);
  });

  // _trunc t = compress (0, t) . zoomArc (Arc 0 t) — zooming into (0,t) then
  // compressing straight back into (0,t) is a net no-op for that slice: it
  // keeps the first t of the cycle at its original position and leaves the
  // rest silent (NOT stretched out to fill the cycle, despite appearances).
  it('trunc t keeps the first t of each cycle in place and silences the rest', () => {
    const result = stdlib.trunc(0.5)(s(m('bd sn cp hh')));
    expect(fmt(result)).toStrictEqual(['0:bd', '1/4:sn']);
  });

  // swap things p = filterJust $ (`lookup` things) <$> p — operates on a
  // plain value pattern (not one already wrapped in a control like s()),
  // matching Tidal's Pattern a -> Pattern b signature.
  it('swap replaces values via a lookup table, dropping unmatched ones', () => {
    const result = stdlib.swap([
      ['bd', 'kick'],
      ['sn', 'snare'],
    ])(m('bd sn cp'));
    expect(fmt(result)).toStrictEqual(['0:kick', '1/3:snare']);
  });
});

describe('tidal.mjs registerStdlib: wedge/sew/while/select/selectF', () => {
  const stdlib = registerStdlib({});

  // _wedge t p p' = overlay (fastGap (1/t) p) (t `rotR` fastGap (1/(1-t)) p')
  it('wedge t squashes p into the first t of the cycle and p\' into the rest', () => {
    const result = stdlib.wedge(0.25)(s(m('bd sn')))(s(m('hh hh hh hh')));
    expect(fmt(result)).toStrictEqual(['0:bd', '1/8:sn', '1/4:hh', '7/16:hh', '5/8:hh', '13/16:hh']);
  });

  it('wedge 0/1 are the pure p\'/p edge cases', () => {
    sameFirst(stdlib.wedge(0)(s(m('bd')))(s(m('hh'))), s(m('hh')));
    sameFirst(stdlib.wedge(1)(s(m('bd')))(s(m('hh'))), s(m('bd')));
  });

  // sew pb a b = overlay (mask pb a) (mask (inv pb) b)
  it('sew uses the boolean pattern to switch between a and b, structure from a/b', () => {
    const result = stdlib.sew(m('1 0'))(s(m('bd*4')))(s(m('hh*4')));
    expect(fmt(result)).toStrictEqual(['0:bd', '1/4:bd', '1/2:hh', '3/4:hh']);
  });

  // while b f pat = sew b (f pat) pat
  it('while applies f only where the boolean pattern is true', () => {
    const result = stdlib.while(m('1 0'))((p) => p.fast(2))(s(m('bd*2')));
    sameFirst(result, stdlib.sew(m('1 0'))(s(m('bd*2')).fast(2))(s(m('bd*2'))));
  });

  // _select f ps = ps !! floor (clamp 0 1 f * (length ps - 1))
  it('select picks a pattern from the list proportionally to f (0..1)', () => {
    const ps = [pure('a'), pure('b'), pure('c')];
    expect(stdlib.select(0)(ps)).toBe(ps[0]);
    expect(stdlib.select(0.5)(ps)).toBe(ps[1]);
    expect(stdlib.select(1)(ps)).toBe(ps[2]);
  });

  // _selectF f ps p = (ps !! floor (clamp 0 0.999999 f * length ps)) p
  it('selectF picks a function from the list proportionally to f (0..<1) and applies it', () => {
    const fs = [(p) => p, rev];
    sameFirst(stdlib.selectF(0)(fs)(pure('bd')), pure('bd'));
    sameFirst(stdlib.selectF(0.9)(fs)(pure('bd')), rev(pure('bd')));
  });
});

describe('tidal.mjs registerStdlib: contrast/contrastBy/contrastRange/fix/unfix', () => {
  const stdlib = registerStdlib({});
  const fmtN = (pat) =>
    pat
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => `${h.whole.begin.toFraction()}:n=${h.value.n}`);

  // contrastBy comp f f' matcher p tags each event of p by whether its
  // value is a submap of whatever `matcher` plays at that instant (every
  // matcher key present in p's value, comp(matcherVal, pVal) true for
  // each), applying f to matched events and f' to unmatched ones.
  // Worked example derived from Tidal's own docs before writing this test:
  // contrastBy (>=) (|+ n 12) (|- n 12) (n "2") $ n "0 1 2 [3 4]"
  it('contrastBy (>=) splits events by whether the matcher value is >= theirs', () => {
    const pat = n(m('0 1 2 [3 4]'));
    const result = stdlib.contrastBy((a, b) => a >= b)((p) => p.add(n(2)))((p) => p.sub(n(2)))(n(m('2')))(pat);
    expect(fmtN(result)).toStrictEqual(['0:n=2', '1/4:n=3', '1/2:n=4', '3/4:n=1', '7/8:n=2']);
  });

  // contrast = contrastBy (==)
  it('contrast matches on exact equality', () => {
    const pat = n(m('0 1 2'));
    const result = stdlib.contrast((p) => p.add(n(10)))((p) => p.sub(n(10)))(n(m('1')))(pat);
    expect(fmtN(result)).toStrictEqual(['0:n=-10', '1/3:n=11', '2/3:n=-8']);
  });

  // fix f = contrast f id ; unfix = contrast id f
  it('fix applies f only to matching events, unfix only to non-matching ones', () => {
    const pat = n(m('0 1 2'));
    sameFirst(stdlib.fix((p) => p.add(n(10)))(n(m('1')))(pat), stdlib.contrast((p) => p.add(n(10)))((x) => x)(n(m('1')))(pat));
    sameFirst(stdlib.unfix((p) => p.add(n(10)))(n(m('1')))(pat), stdlib.contrast((x) => x)((p) => p.add(n(10)))(n(m('1')))(pat));
  });

  // contrastRange: matcher's value at each key is a [lo,hi] pair
  it('contrastRange matches events whose value falls within the matcher range', () => {
    const pat = n(m('0 1 2 3'));
    const result = stdlib.contrastRange((p) => p.add(n(10)))((p) => p.sub(n(10)))(n(pure([1, 2])))(pat);
    expect(fmtN(result)).toStrictEqual(['0:n=-10', '1/4:n=11', '1/2:n=12', '3/4:n=-7']);
  });
});

describe('tidal.mjs registerStdlib: revArc/spread/spreadf/offadd/stitch', () => {
  const stdlib = registerStdlib({});

  // revArc a = within a rev — builds directly on the already-verified
  // `within` (apply-to-whole-pattern-first semantics), verified in a
  // standalone script before writing this test.
  it('revArc (0,0.5) on "bd sn cp hh"', () => {
    const result = stdlib.revArc([0, 0.5])(s(m('bd sn cp hh')));
    expect(fmt(result)).toStrictEqual(['0:hh', '1/4:cp', '1/2:cp', '3/4:hh']);
  });

  // spread f xs p = slowcat $ map (`f` p) xs — not in Strudel under any
  // name, a fresh (simple) port. spreadf = spread ($).
  it('spreadf cycles through the function list, one per cycle', () => {
    const result = stdlib.spreadf([(p) => p, rev])(s(m('bd sn')));
    expect(fmt(result, 1)).toStrictEqual(['0:bd', '1/2:sn']);
    expect(
      result
        .queryArc(1, 2)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => `${h.whole.begin.toFraction()}:${h.value.s}`),
    ).toStrictEqual(['1:sn', '3/2:bd']);
  });

  // slowspread = spread
  it('slowspread is spread', () => {
    expect(stdlib.slowspread).toBe(stdlib.spread);
  });

  // stitch pb a b = overlay (struct pb a) (struct (inv pb) b) — unlike
  // sew, structure comes from pb itself (via struct), not from a/b.
  it('stitch uses the boolean pattern to both gate and structure a/b', () => {
    const result = stdlib.stitch(m('1 0 1 0'))(s(m('bd')))(s(m('hh')));
    expect(fmt(result)).toStrictEqual(['0:bd', '1/4:hh', '1/2:bd', '3/4:hh']);
  });

  // offadd tp pn p = off tp (+ pn) p
  it('offadd layers a copy of p shifted by tp with pn added to its values', () => {
    const result = stdlib.offadd(0.25)(pure(12))(pure(0));
    const haps = result
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => `${h.whole.begin.toFraction()}:${h.value}`);
    expect(haps).toStrictEqual(['-3/4:12', '0:0', '1/4:12']);
  });
});

describe('tidal.mjs registerStdlib: quantise/qfloor/qceiling/qround/discretise', () => {
  const stdlib = registerStdlib({});
  const values = (pat) => pat.queryArc(0, 1).map((h) => h.value);

  // quantise n = fmap ((/n) . round . (*n)) — nearest multiple of 1/n
  it('quantise rounds to the nearest multiple of 1/n', () => {
    expect(values(stdlib.quantise(4)(pure(0.2)))).toStrictEqual([0.25]);
    expect(values(stdlib.quantise(4)(pure(0.6)))).toStrictEqual([0.5]);
  });

  it('qround is exactly quantise', () => {
    expect(stdlib.qround).toBe(stdlib.quantise);
  });

  it('qfloor rounds down to the nearest multiple of 1/n', () => {
    expect(values(stdlib.qfloor(4)(pure(0.49)))).toStrictEqual([0.25]);
  });

  it('qceiling rounds up to the nearest multiple of 1/n', () => {
    expect(values(stdlib.qceiling(4)(pure(0.26)))).toStrictEqual([0.5]);
  });

  it('discretise is exactly segment', () => {
    expect(stdlib.discretise).toBe(segment);
  });
});

describe('tidal.mjs registerStdlib: rolled/rolledBy/rolledWith', () => {
  const stdlib = registerStdlib({});
  const chordHaps = (pat) =>
    pat
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => `${h.whole.begin.toFraction()}-${h.whole.end.toFraction()}:n=${h.value.n}`);

  // rolledWith t = withEvents aux — staggers each note of a simultaneous
  // group ("chord") progressively within the group, clipped to what's
  // left of its whole. Verified in a standalone script before writing
  // this test.
  it('rolledWith staggers a chord\'s onsets forward for positive t', () => {
    const result = stdlib.rolledWith(1 / 4)(n(m('[0,4,7]')));
    expect(chordHaps(result)).toStrictEqual(['0-1:n=0', '1/12-1:n=4', '1/6-1:n=7']);
  });

  it('rolledWith arpeggiates in reverse order for negative t', () => {
    const result = stdlib.rolledWith(-1 / 4)(n(m('[0,4,7]')));
    expect(chordHaps(result)).toStrictEqual(['0-1:n=7', '1/12-1:n=4', '1/6-1:n=0']);
  });

  it('rolledWith 0 is a no-op', () => {
    sameFirst(stdlib.rolledWith(0)(n(m('[0,4,7]'))), n(m('[0,4,7]')));
  });

  it('rolledBy is rolledWith (t taken as a plain scalar, not patternified)', () => {
    expect(stdlib.rolledBy).toBe(stdlib.rolledWith);
  });

  it('rolled is rolledBy (1/4)', () => {
    sameFirst(stdlib.rolled(n(m('[0,4,7]'))), stdlib.rolledWith(1 / 4)(n(m('[0,4,7]'))));
  });
});

describe('tidal.mjs registerStdlib: chooseBy/choose/cycleChoose/wchooseBy/wchoose', () => {
  const stdlib = registerStdlib({});

  // chooseBy f xs = (xs !!!) . floor <$> range 0 (length xs) f — confirmed
  // by reading its source to be exactly what Strudel's own chooseWith
  // already does, so this is a direct alias.
  it('chooseBy is exactly chooseWith', () => {
    expect(stdlib.chooseBy).toBe(chooseWith);
  });

  // choose xs = chooseBy rand xs — regression test for the false-positive
  // name match: Strudel's own top-level `choose` is variadic
  // (choose(a,b,c)), not list-taking, so binding Tidal's list-taking
  // `choose` needed a small wrapper, not a direct alias.
  it('choose picks from a list (unlike Strudel\'s own variadic choose export)', () => {
    sameFirst(stdlib.choose(['a', 'b', 'c']), chooseWith(rand, ['a', 'b', 'c']));
  });

  // cycleChoose = segment 1 . choose
  it('cycleChoose is one choice per cycle', () => {
    sameFirst(stdlib.cycleChoose(['a', 'b', 'c']), segment(1, stdlib.choose(['a', 'b', 'c'])));
  });

  // wchooseBy pat pairs — pairs is a list of [value, weight] tuples;
  // ported directly from Tidal's cumulative-weight formula since
  // Strudel's own weighted-choice implementation isn't exported. Cross-
  // checked against Strudel's exported wchoose (same pairs, same rand
  // signal — necessarily identical since wchoose = wchooseBy rand).
  it('wchooseBy(rand) matches Strudel\'s own wchoose for the same pairs', () => {
    const pairs = [
      ['a', 1],
      ['b', 3],
    ];
    sameFirst(stdlib.wchooseBy(rand)(pairs), wchoose(...pairs));
  });

  // wchoose = wchooseBy rand
  it('wchoose is wchooseBy rand', () => {
    const pairs = [
      ['a', 1],
      ['b', 3],
    ];
    sameFirst(stdlib.wchoose(pairs), stdlib.wchooseBy(rand)(pairs));
  });
});

describe('tidal.mjs registerStdlib: fastspread/euclid variants/jux4/flatpat/enclosingArc', () => {
  const stdlib = registerStdlib({});

  // fastspread f xs p = fastcat $ map (`f` p) xs
  it('fastspread applies each function in the list, fastcat\'d into one cycle', () => {
    sameFirst(
      stdlib.fastspread((x) => (p) => p)([1, 2])(s(m('bd sn'))),
      fastcat(s(m('bd sn')), s(m('bd sn'))),
    );
  });

  // _euclidInv n k a = _euclid (-n) k a — confirmed Strudel's euclid()
  // already treats a negative pulse count as "the inverse" in a
  // standalone script before writing this test.
  it('euclidInv negates the pulse count', () => {
    sameFirst(stdlib.euclidInv(3)(8)(s(m('bd'))), euclid(-3, 8, s(m('bd'))));
  });

  // _euclidOff n k s p = rotL (s/k) (euclid n k p)
  it('euclidOff rotates euclid(n,k,p) left by s/k', () => {
    const result = stdlib.euclidOff(3)(8)(2)(s(m('bd')));
    expect(fmt(result)).toStrictEqual(['1/8:bd', '1/2:bd', '3/4:bd']);
  });

  it('eoff is euclidOff', () => {
    expect(stdlib.eoff).toBe(stdlib.euclidOff);
  });

  // euclidFull n k pa pb = stack [euclid n k pa, euclidInv n k pb]
  it('euclidFull stacks euclid(pa) with euclidInv(pb)', () => {
    sameFirst(
      stdlib.euclidFull(3)(8)(s(m('bd')))(s(m('hh'))),
      stack(euclid(3, 8, s(m('bd'))), euclid(-3, 8, s(m('hh')))),
    );
  });

  // jux4 f p = stack [p # pan (5/8), f $ p # pan (1/8)]
  it('jux4 pans the original to 5/8 and the f-transformed copy to 1/8', () => {
    const result = stdlib.jux4((p) => p.fast(2))(s(m('bd')));
    const haps = result.queryArc(0, 1).map((h) => ({ pan: h.value.pan, s: h.value.s }));
    expect(haps.filter((h) => h.pan === 5 / 8).length).toBe(1);
    expect(haps.filter((h) => h.pan === 1 / 8).length).toBe(2);
  });

  // flatpat: Pattern [a] -> Pattern a, splits list values into simultaneous
  // separate events
  it('flatpat splits each list-valued event into one event per element', () => {
    const withListValues = s(m('bd sn')).fmap((v) => [v.s + '1', v.s + '2']);
    const result = stdlib.flatpat(withListValues);
    expect(
      result
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => `${h.whole.begin.toFraction()}:${h.value}`),
    ).toStrictEqual(['0:bd1', '0:bd2', '1/2:sn1', '1/2:sn2']);
  });

  // enclosingArc [] = Arc 0 1 ; enclosingArc as = Arc (min starts) (max stops)
  it('enclosingArc spans the min start to the max end of a list of arcs', () => {
    expect(stdlib.enclosingArc([])).toStrictEqual([0, 1]);
    expect(
      stdlib.enclosingArc([
        [0.5, 1],
        [0, 0.75],
        [0.25, 2],
      ]),
    ).toStrictEqual([0, 2]);
  });
});

describe('tidal.mjs registerStdlib: envL/envLR/fade family/spreadChoose/soak/snowball/spaceOut/necklace', () => {
  const stdlib = registerStdlib({});

  // envL = sig $ \t -> max 0 $ min (fromRational t) 1 — a ramp from 0 to 1
  // over one cycle, then clamped at 1 forever (unlike Strudel's own `saw`,
  // which wraps every cycle via mod — not equivalent for multi-cycle fades).
  it('envL ramps 0 to 1 over one cycle then clamps at 1', () => {
    expect([0, 0.5, 1, 1.5, 2].map((t) => stdlib.envL.queryArc(t, t)[0].value)).toStrictEqual([0, 0.5, 1, 1, 1]);
  });

  // envLR = (1-) <$> envL
  it('envLR ramps 1 to 0 over one cycle then clamps at 0', () => {
    expect([0, 0.5, 1, 1.5, 2].map((t) => stdlib.envLR.queryArc(t, t)[0].value)).toStrictEqual([1, 0.5, 0, 0, 0]);
  });

  // fadeOut dur p = innerJoin $ (`_degradeBy` p) <$> _slow dur envL — degrades
  // more heavily as envL rises toward 1, so density should drop over `dur`
  // cycles. fadeIn uses envLR (falls 1 to 0), so density should rise instead.
  // Exact per-cycle counts are rand-dependent (not asserted, see the
  // sometimesBy' boundary-math lesson earlier in this file) — only the
  // overall fade *shape* is checked.
  it('fadeOut thins out a pattern over dur cycles', () => {
    const pat = s(m('bd*8'));
    const early = stdlib.fadeOut(4)(pat).queryArc(0, 1).length;
    const late = stdlib.fadeOut(4)(pat).queryArc(3, 4).length;
    expect(early).toBeGreaterThan(late);
  });

  it('fadeIn thickens a pattern over dur cycles (mirror of fadeOut)', () => {
    const pat = s(m('bd*8'));
    const early = stdlib.fadeIn(4)(pat).queryArc(0, 1).length;
    const late = stdlib.fadeIn(4)(pat).queryArc(3, 4).length;
    expect(early).toBeLessThan(late);
  });

  // fadeOutFrom/fadeInFrom delay the start of the fade by `from` cycles —
  // (from `rotR` sig) === sig.late(from). Before `from`, envL is still
  // clamped at 0, so the pattern should stay near-full.
  it('fadeOutFrom keeps the pattern near-full before the fade starts', () => {
    const pat = s(m('bd*8'));
    const beforeFade = stdlib.fadeOutFrom(2)(4)(pat).queryArc(0, 1).length;
    const afterFadeDone = stdlib.fadeOutFrom(2)(4)(pat).queryArc(5, 6).length;
    expect(beforeFade).toBeGreaterThan(afterFadeDone);
  });

  // spreadChoose f vs p = do { v <- _segment 1 (choose vs); f v p } —
  // one random pick from vs per cycle, applied via f. With f=fast and
  // vs=[1,2] on "bd sn", each cycle should have either 2 or 4 events.
  it('spreadChoose picks one value from vs per cycle and applies f', () => {
    const result = stdlib.spreadChoose((x) => (p) => p.fast(x))([1, 2])(s(m('bd sn')));
    for (let c = 0; c < 6; c++) {
      const count = result.queryArc(c, c + 1).length;
      expect([2, 4]).toContain(count);
    }
  });

  it('spreadr is spreadChoose', () => {
    expect(stdlib.spreadr).toBe(stdlib.spreadChoose);
  });

  // soak depth f pat = cat $ take depth $ iterate f pat
  it('soak concatenates depth applications of f, cycling through iterate', () => {
    const result = stdlib.soak(3)((p) => p.fast(2))(s(m('bd sn')));
    expect(fmt(result, 3)).toStrictEqual([
      '0:bd',
      '1/2:sn',
      '1:bd',
      '5/4:sn',
      '3/2:bd',
      '7/4:sn',
      '2:bd',
      '17/8:sn',
      '9/4:bd',
      '19/8:sn',
      '5/2:bd',
      '21/8:sn',
      '11/4:bd',
      '23/8:sn',
    ]);
  });

  // snowball depth combFn f pat = cat $ take depth $ scanl combFn pat $ drop 1 $ iterate f pat
  it('snowball accumulates combFn(prev, f-applications) cycle by cycle', () => {
    const result = stdlib.snowball(3)((a) => (b) => stack(a, b))((p) => p.fast(2))(s(m('bd')));
    expect(result.queryArc(0, 1).length).toBe(1);
    expect(result.queryArc(1, 2).length).toBe(3);
    expect(result.queryArc(2, 3).length).toBe(7);
  });

  // spaceOut xs p = _slow (sum xs) $ stack $ map (`compressArc` p) spaceArcs —
  // repeats p at successive [offset, offset+x] windows, each x wide.
  it('spaceOut repeats p at durations proportional to xs', () => {
    const result = stdlib.spaceOut([1, 2])(s(m('bd')));
    expect(fmt(result, 3)).toStrictEqual(['0:bd', '1:bd']);
    expect(result.queryArc(0, 1)[0].whole.end.toFraction()).toBe('1');
    expect(result.queryArc(1, 3)[0].whole.end.toFraction()).toBe('3');
  });

  // necklace perCycle xs = _slow (sum xs / perCycle) $ listToPat $ list xs
  //   where list (x:xs') = (True : replicate (x-1) False) ++ list xs'
  // Tidal's own doc example: necklace 12 [4,2] == "t f f f t f t f f f t f"
  it('necklace matches the Tidal doc example for necklace 12 [4,2]', () => {
    expect(fmt(stdlib.necklace(12)([4, 2]))).toStrictEqual([
      '0:true',
      '1/12:false',
      '1/6:false',
      '1/4:false',
      '1/3:true',
      '5/12:false',
      '1/2:true',
      '7/12:false',
      '2/3:false',
      '3/4:false',
      '5/6:true',
      '11/12:false',
    ]);
  });
});

describe('tidal.mjs registerStdlib: whenT/whenmod/ifp/juxcut/juxcut\'', () => {
  const stdlib = registerStdlib({});

  // whenT test f p = splitQueries $ p {query = apply}
  //   where apply st | test (start $ arc st) = query (f p) st | otherwise = query p st
  it('whenT applies f only on cycles where test(cycleStart) is true', () => {
    const result = stdlib.whenT((t) => t >= 2)((p) => p.fast(2))(s(m('bd sn')));
    expect(result.queryArc(0, 1).length).toBe(2);
    expect(result.queryArc(1, 2).length).toBe(2);
    expect(result.queryArc(2, 3).length).toBe(4);
  });

  // _whenmod a b = whenT (\t -> (t `mod'` a) >= b) — known simplification:
  // a/b taken as plain scalars, not patternified (real Tidal's whenmod
  // innerJoins over Pattern Time arguments).
  it('whenmod a b applies f on cycles where cycle mod a >= b', () => {
    const result = stdlib.whenmod(4)(2)((p) => p.fast(2))(s(m('bd sn')));
    const counts = [0, 1, 2, 3, 4, 5].map((c) => result.queryArc(c, c + 1).length);
    expect(counts).toStrictEqual([2, 2, 4, 4, 2, 2]);
  });

  // ifp test f1 f2 p = splitQueries $ p {query = q}
  //   where q a | test (floor $ start $ arc a) = query (f1 p) a | otherwise = query (f2 p) a
  it('ifp applies f1 on cycles where test(cycleNumber) is true, f2 otherwise', () => {
    const result = stdlib.ifp((c) => c % 2 === 0)((p) => p.fast(2))((p) => p.rev())(s(m('bd sn')));
    const counts = [0, 1, 2, 3].map((c) => result.queryArc(c, c + 1).length);
    expect(counts).toStrictEqual([4, 2, 4, 2]);
  });

  // juxcut f p = stack [p # pan 0 # cut (-1), f $ p # pan 1 # cut (-2)]
  it('juxcut pans/cuts the original to 0/-1 and the f-transformed copy to 1/-2', () => {
    const result = stdlib.juxcut((p) => p.fast(2))(s(m('bd')));
    const haps = result.queryArc(0, 1).map((h) => ({ pan: h.value.pan, cut: h.value.cut }));
    expect(haps.filter((h) => h.pan === 0 && h.cut === -1).length).toBe(1);
    expect(haps.filter((h) => h.pan === 1 && h.cut === -2).length).toBe(2);
  });

  // juxcut' fs p = stack $ map (\i -> ((fs!!i) p |+ cut(1-i)) # pan(i/l)) [0..l-1]
  it("juxcut' spreads each fs[i](p) across pan i/l with cut 1-i", () => {
    const result = stdlib["juxcut'"]([(p) => p, (p) => p.fast(2)])(s(m('bd')));
    const haps = result.queryArc(0, 1).map((h) => ({ pan: h.value.pan, cut: h.value.cut }));
    expect(haps.filter((h) => h.pan === 0 && h.cut === 1).length).toBe(1);
    expect(haps.filter((h) => h.pan === 1 && h.cut === 0).length).toBe(2);
  });
});

describe('tidal.mjs registerStdlib: stackwith/playFor/seqP/index/deconstruct', () => {
  const stdlib = registerStdlib({});

  // stackwith p ps | null ps = silence | otherwise =
  //   stack $ zipWith (\i p' -> p' # ((i%l) `rotL` p)) [0..] ps
  it('stackwith stacks each ps[i] with p rotated left by i/length(ps)', () => {
    const result = stdlib.stackwith(n(m('0 1 2 3')))([s(m('bd')), s(m('sn'))]);
    const haps = result.queryArc(0, 1);
    expect(haps.filter((h) => h.value.s === 'bd').length).toBe(4);
    expect(haps.filter((h) => h.value.s === 'sn').length).toBe(4);
    expect(new Set(haps.filter((h) => h.value.s === 'bd').map((h) => h.value.n))).toStrictEqual(
      new Set([0, 1, 2, 3]),
    );
  });

  // playFor s e pat = pattern $ \st ->
  //   maybe [] (\a -> query pat (st {arc = a})) $ subArc (Arc s e) (arc st)
  it('playFor restricts a pattern to only be audible within an absolute time window', () => {
    const result = stdlib.playFor(0.5)(2.5)(s(m('bd*4')));
    expect(result.queryArc(0, 1).length).toBe(2); // only the second half of cycle 0
    expect(result.queryArc(1, 2).length).toBe(4); // fully inside the window
    expect(result.queryArc(2, 3).length).toBe(2); // only the first half of cycle 2
    expect(result.queryArc(3, 4).length).toBe(0); // outside the window entirely
  });

  // seqP ps = stack $ map (\(s, e, p) -> playFor s e (sam s `rotR` p)) ps
  it('seqP sequences patterns into disjoint absolute time windows', () => {
    const result = stdlib.seqP([
      [0, 2, s(m('bd*2'))],
      [2, 4, s(m('sn*2'))],
    ]);
    for (const c of [0, 1]) {
      expect(result.queryArc(c, c + 1).every((h) => h.value.s === 'bd')).toBe(true);
    }
    for (const c of [2, 3]) {
      expect(result.queryArc(c, c + 1).every((h) => h.value.s === 'sn')).toBe(true);
    }
  });

  // index sz indexpat pat = spread' (zoom' sz) ((*(1-sz)) <$> indexpat) pat
  //   where zoom' tSz s = zoomArc (Arc s (s+tSz))
  it('index zooms into a sz-wide window of pat selected by indexpat', () => {
    const pat = s(m('bd sn cp hh'));
    expect(stdlib.index(0.25)(pure(0))(pat).queryArc(0, 1)[0].value.s).toBe('bd');
    expect(stdlib.index(0.25)(pure(1))(pat).queryArc(0, 1)[0].value.s).toBe('hh');
  });

  // deconstruct n p = unwords $ map showStep $ toList p
  //   showStep [] = "~"; showStep [x] = x; showStep xs = "[x, y, ...]"
  it('deconstruct segments p into n steps and renders each as a string', () => {
    expect(stdlib.deconstruct(4)(m('a b c d'))).toBe('a b c d');
    expect(stdlib.deconstruct(8)(m('a b'))).toBe('a a a a b b b b');
  });
});

describe('tidal.mjs registerStdlib: fastRepeatCycles/degradeOverBy/grain', () => {
  const stdlib = registerStdlib({});

  // fastRepeatCycles n p = cat (replicate n p)
  it('fastRepeatCycles cats n copies of p, so every copy plays identically', () => {
    const result = stdlib.fastRepeatCycles(2)(n(m('0 1')));
    for (let c = 0; c < 3; c++) {
      expect(result.queryArc(c, c + 1).map((h) => h.value.n)).toStrictEqual([0, 1]);
    }
  });

  // degradeOverBy i tx p = unwrap $
  //   (\x -> fmap fst $ filterValues ((> x) . snd) $ (,) <$> p <* fastRepeatCycles i rand)
  //   <$> slow i tx
  // Unlike plain degradeBy, the random source is itself cat'd i times, so all i
  // cycles of one "block" (cat's own round = floor(cycle/i)) share the same
  // rand-by-position values and thus keep an identical subset of p's events —
  // the next block then locks onto a different (but again internally identical)
  // subset. Verified empirically before writing this test.
  it('degradeOverBy keeps the same event subset for i cycles, then locks a new one', () => {
    const result = stdlib.degradeOverBy(4)(pure(0.5))(s(m('bd*8')));
    const keptPositions = (c) => result.queryArc(c, c + 1).map((h) => h.whole.begin.sub(c).toFraction());
    const block0 = keptPositions(0);
    expect(keptPositions(1)).toStrictEqual(block0);
    expect(keptPositions(2)).toStrictEqual(block0);
    expect(keptPositions(3)).toStrictEqual(block0);
    const block1 = keptPositions(4);
    expect(keptPositions(5)).toStrictEqual(block1);
    expect(block1).not.toStrictEqual(block0);
  });

  // grain s w = P.begin b # P.end e where b = s; e = s + w
  it('grain sets begin to s and end to s+w', () => {
    const result = stdlib.grain(pure(0.1))(pure(0.2)).queryArc(0, 1)[0].value;
    expect(result.begin).toBeCloseTo(0.1);
    expect(result.end).toBeCloseTo(0.3);
  });
});

describe('tidal.mjs registerStdlib: arpWith/arpeggiate/arpg', () => {
  const stdlib = registerStdlib({});

  // arpWith f p = withEvents munge p
  //   where munge es = concatMap (spreadOut . f) (groupBy (whole ==) $ sortOn whole es)
  //   spreadOut divides each group's shared whole into len(group) equal,
  //   sequential slices, one per event, in group order.
  it('arpeggiate spreads simultaneous chord events across their shared whole', () => {
    const result = stdlib.arpeggiate(s(m('[bd,sn,cp]')));
    const haps = result
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => ({ s: h.value.s, begin: h.whole.begin.toFraction(), end: h.whole.end.toFraction() }));
    expect(haps).toStrictEqual([
      { s: 'bd', begin: '0', end: '1/3' },
      { s: 'sn', begin: '1/3', end: '2/3' },
      { s: 'cp', begin: '2/3', end: '1' },
    ]);
  });

  it('arpg is arpeggiate', () => {
    expect(stdlib.arpg).toBe(stdlib.arpeggiate);
  });

  it('arpWith(f) applies f to reorder each group before spreading it out', () => {
    const result = stdlib.arpWith((es) => [...es].reverse())(s(m('[bd,sn]')));
    const haps = result
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => h.value.s);
    expect(haps).toStrictEqual(['sn', 'bd']);
  });
});

describe('tidal.mjs registerStdlib: substruct/loopFirst/timeLoop/rot', () => {
  const stdlib = registerStdlib({});

  // substruct s p: for each True event in s, squeeze one whole cycle of p
  // into that event's span (structure/gating from s, via struct + squeezeJoin)
  it('substruct squeezes a whole cycle of p into each True event of s', () => {
    const result = stdlib.substruct(m('1 0 1 0'))(s(m('bd sn')));
    const haps = result
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => ({ s: h.value.s, begin: h.whole.begin.toFraction() }));
    expect(haps).toStrictEqual([
      { s: 'bd', begin: '0' },
      { s: 'sn', begin: '1/8' },
      { s: 'bd', begin: '1/2' },
      { s: 'sn', begin: '5/8' },
    ]);
  });

  // loopFirst p = splitQueries $ p {query = f} — always plays cycle 0 of p,
  // regardless of which absolute cycle is queried.
  it('loopFirst always plays cycle 0, no matter which cycle is queried', () => {
    const result = stdlib.loopFirst(n(m('<0 1 2>')));
    for (let c = 0; c < 4; c++) {
      expect(result.queryArc(c, c + 1)[0].value.n).toBe(0);
    }
  });

  // timeLoop n = outside n loopFirst
  it('timeLoop n loops the first n cycles forever', () => {
    const result = stdlib.timeLoop(2)(n(m('<0 1 2 3>')));
    const values = [0, 1, 2, 3, 4].map((c) => result.queryArc(c, c + 1)[0].value.n);
    expect(values).toStrictEqual([0, 1, 0, 1, 0]);
  });

  // _rot i pat: rotates just the VALUES of one cycle's events by i, keeping
  // their timing/structure in place.
  it('rot rotates event values within a cycle, keeping timing fixed', () => {
    const forward = stdlib
      .rot(1)(n(m('0 1 2 3')))
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => h.value.n);
    expect(forward).toStrictEqual([1, 2, 3, 0]);
    const backward = stdlib
      .rot(-1)(n(m('0 1 2 3')))
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => h.value.n);
    expect(backward).toStrictEqual([3, 0, 1, 2]);
  });
});

describe('tidal.mjs registerStdlib: squeezeJoinUp/chew', () => {
  const stdlib = registerStdlib({});

  // squeezeJoinUp pp = pp {query = q} — like squeezeJoin, but also
  // multiplies each squeezed-in ControlPattern's speed by
  // 1/(outer whole's duration), so a slice squeezed into a wider or
  // narrower slot than its own natural width plays back tempo-corrected.
  it('squeezeJoinUp compresses each inner pattern and sets speed to 1/duration', () => {
    const pat = n(m('0 1 2 3')).s('arpy');
    const result = stdlib.squeezeJoinUp(pure(pat.zoom(0, 0.5)));
    const hap = result.queryArc(0, 1)[0];
    expect(hap.value.speed).toBe(1);
  });

  // _chew n ipat pat = squeezeJoinUp (zoomslice <$> ipat) |/ P.speed (pure n)
  //   where zoomslice i = zoom (i'/n, (i'+1)/n) pat; i' = i `mod` n
  it('chew matches bite for structure, and adjusts speed for uneven slot widths', () => {
    const pat = n(m('0 1 2 3')).s('arpy');
    const ipatEven = m('2 0 3 1');
    const evenResult = stdlib.chew(4)(ipatEven)(pat);
    expect(
      evenResult
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.value.speed),
    ).toStrictEqual([1, 1, 1, 1]);

    const ipatUneven = m('0 [1 2]');
    const unevenResult = stdlib.chew(4)(ipatUneven)(pat);
    const haps = unevenResult
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => ({ n: h.value.n, speed: h.value.speed }));
    expect(haps).toStrictEqual([
      { n: 0, speed: 0.5 },
      { n: 1, speed: 1 },
      { n: 2, speed: 1 },
    ]);
  });
});

describe('tidal.mjs registerStdlib: samples/samples\'/permstep', () => {
  const stdlib = registerStdlib({});

  // samples p p' = pick <$> p <*> p' where pick name n = name ++ ":" ++ show n
  it('samples combines a name pattern and an index pattern into "name:idx" strings', () => {
    const result = stdlib.samples(m('jvbass latibro'))(m('1 6'));
    expect(
      result
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.value),
    ).toStrictEqual(['jvbass:1', 'latibro:6']);
  });

  it("samples' matches samples for typical (non-overlapping-structure) patterns", () => {
    sameFirst(stdlib["samples'"](m('jvbass latibro'))(m('1 6')), stdlib.samples(m('jvbass latibro'))(m('1 6')));
  });

  // permstep nSteps things p: ps = permsort(length things, nSteps) — all
  // ordered compositions of nSteps into length(things) positive parts,
  // sorted by deviance from the average. p (segmented to 1/cycle) selects
  // which composition via floor(n * (length ps - 1)). Purely deterministic
  // combinatorics (no PRNG), verified against a hand-derived example:
  // permsort(2, 4) = [[2,2], [1,3], [3,1]] (by deviance 0, 2, 2 — ties keep
  // generation order).
  it('permstep picks a composition of nSteps via p and repeats each thing accordingly', () => {
    const low = stdlib.permstep(4)(['a', 'b'])(pure(0.1));
    expect(
      low
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.value),
    ).toStrictEqual(['a', 'a', 'b', 'b']);

    const high = stdlib.permstep(4)(['a', 'b'])(pure(0.6));
    expect(
      high
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.value),
    ).toStrictEqual(['a', 'b', 'b', 'b']);
  });
});

describe('tidal.mjs registerStdlib: ascii', () => {
  const stdlib = registerStdlib({});

  // ascii p = squeezeJoin $ listToPat . concatMap (__binary 8 . ord) <$> p
  //   __binary n num = map (testBit num) $ reverse [0..n-1]  -- MSB first
  it("ascii encodes each character's ASCII code as 8 booleans, MSB first", () => {
    // 'A' = 65 = 0b01000001
    const result = stdlib.ascii(pure('A'));
    expect(
      result
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.value),
    ).toStrictEqual([false, true, false, false, false, false, false, true]);
  });
});

describe('tidal.mjs registerStdlib: distrib', () => {
  const stdlib = registerStdlib({});

  // distrib ps p = do { p' <- sequence ps; _distrib p' p }
  // _distrib nests a Euclidean rhythm per adjacent pair of xs, folding them
  // together left to right (foldr f z (reverse xs) == foldl (flip f) z xs).
  // A 2-element xs has only one pair, so it must degenerate to plain euclid.
  it('distrib with a 2-element list degenerates to plain euclid', () => {
    const p = s(m('bd'));
    sameFirst(stdlib.distrib([3, 8])(p), euclid(3, 8, p));
  });

  // Hand-traced for xs=[1,2,4]: layers = [bjorklund(1,2)=[T,F],
  // bjorklund(2,4)=[T,F,T,F]]; folding [T,F] into [T,T,T,T] gives [T,F];
  // folding [T,F,T,F] into [T,F] gives [T,F,F,F] — a single True at
  // position 0 of 4.
  it('distrib with a 3-element list nests Euclidean layers', () => {
    const result = stdlib.distrib([1, 2, 4])(s(m('bd')));
    expect(fmt(result)).toStrictEqual(['0:bd']);
  });
});

describe("tidal.mjs registerStdlib: randArcs/randStruct/substruct'/stripe/slowstripe", () => {
  const stdlib = registerStdlib({});

  // randArcs n: n differently-phase-shifted `choose`s combined into one
  // weighted partition of [0,1) per cycle. Widths must always sum to 1 and
  // must vary from cycle to cycle (it's randomized).
  it('randArcs partitions [0,1) into n arcs summing to 1, varying per cycle', () => {
    const arcs0 = stdlib.randArcs(3).queryArc(0, 1)[0].value;
    expect(arcs0.length).toBe(3);
    const totalWidth = arcs0.reduce((acc, [a, b]) => acc + (b - a), 0);
    expect(totalWidth).toBeCloseTo(1);
    const arcs1 = stdlib.randArcs(3).queryArc(1, 2)[0].value;
    expect(arcs1).not.toStrictEqual(arcs0);
  });

  // randStruct n = splitQueries $ Pattern f Nothing Nothing — samples
  // randArcs(n) once per cycle and builds one index-valued event per arc.
  it('randStruct builds one index-valued event per randArcs arc, fixed within a cycle', () => {
    const result = stdlib.randStruct(3);
    const haps = result
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => h.value);
    expect(haps).toStrictEqual([0, 1, 2]);
    // a mid-cycle partial query must return only the overlapping event,
    // clipped to the query, using the SAME cycle-wide partition
    const partial = result.queryArc(0.3, 0.6);
    expect(partial.length).toBe(1);
    expect(partial[0].value).toBe(1);
  });

  // substruct' s p: for each integer-valued event of s (with n = total
  // count of s's events that cycle), slides a 1/n-cycle-wide window
  // through p (offset by the event's own index, in the sped-up domain)
  // and focuses it onto that event's absolute span. Verified against a
  // pattern whose period doesn't evenly divide n, so each slot picks up a
  // genuinely different window of p's content.
  it("substruct' selects a different rotated window of p per index", () => {
    const fixedIdx = m('0 1 2');
    const varyingP = s(m('<bd sd hh cp>'));
    const result = stdlib["substruct'"](fixedIdx)(varyingP);
    expect(
      result
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.value.s),
    ).toStrictEqual(['bd', 'sd', 'hh']);
  });

  // _stripe = substruct' . randStruct — repeats p n times per cycle at
  // randomized (but contiguous, cycle-summing) durations.
  it('stripe repeats p contiguously n times per cycle at randomized durations', () => {
    const result = stdlib.stripe(3)(s(m('bd sd')));
    const haps = result.queryArc(0, 1).sort((a, b) => a.whole.begin - b.whole.begin);
    expect(haps.length).toBe(6);
    expect(haps[0].whole.begin.toFraction()).toBe('0');
    expect(haps[haps.length - 1].whole.end.toFraction()).toBe('1');
    // contiguous: each hap's end matches the next hap's begin
    for (let i = 0; i < haps.length - 1; i++) {
      expect(haps[i].whole.end.toFraction()).toBe(haps[i + 1].whole.begin.toFraction());
    }
  });

  // slowstripe n = slow n . stripe n — same event count as stripe(n) alone
  // in one cycle, but stretched across n cycles.
  it('slowstripe stretches stripe(n) across n cycles', () => {
    const striped = stdlib.stripe(3)(s(m('bd sd')));
    const slowstriped = stdlib.slowstripe(3)(s(m('bd sd')));
    expect(slowstriped.queryArc(0, 3).length).toBe(striped.queryArc(0, 1).length);
  });
});

describe('tidal.mjs registerStdlib: mono/smooth', () => {
  const stdlib = registerStdlib({});

  // mono p: serializes overlapping events into a monophonic,
  // non-overlapping sequence — earlier-starting/ending events win.
  it('mono truncates a partially-overlapping later event to start where the earlier one ends', () => {
    const a = pure('a').compress(0, 0.6);
    const b = pure('b').compress(0.3, 1);
    const result = stdlib.mono(stack(a, b));
    const haps = result
      .queryArc(0, 1)
      .sort((x, y) => x.whole.begin - y.whole.begin)
      .map((h) => ({ v: h.value, b: h.whole.begin.toFraction(), e: h.whole.end.toFraction() }));
    expect(haps).toStrictEqual([
      { v: 'a', b: '0', e: '3/5' },
      { v: 'b', b: '3/5', e: '1' },
    ]);
  });

  it('mono drops a later event fully contained within an earlier one', () => {
    const a = pure('a');
    const b = pure('b').compress(0.2, 0.4);
    const result = stdlib.mono(stack(a, b));
    expect(
      result
        .queryArc(0, 1)
        .map((h) => ({ v: h.value, b: h.whole.begin.toFraction(), e: h.whole.end.toFraction() })),
    ).toStrictEqual([{ v: 'a', b: '0', e: '1' }]);
  });

  // smooth p: linearly interpolates between successive mono(p) values,
  // sampled at the midpoint of each query. Verified against four
  // hand-derived points on "0 4 2" (including one crossing the cycle
  // boundary, confirming it correctly picks up the next cycle's first
  // value rather than stopping at the pattern's nominal end).
  it('smooth linearly interpolates between successive values of "0 4 2"', () => {
    const p = m('0 4 2');
    const sm = stdlib.smooth(p);
    expect(sm.queryArc(0.1, 0.2)[0].value).toBeCloseTo(1.8);
    expect(sm.queryArc(0.32, 0.34)[0].value).toBeCloseTo(3.96);
    expect(sm.queryArc(0.99, 1)[0].value).toBeCloseTo(0.03);
  });
});

describe('tidal.mjs registerStdlib: euclidOffBool', () => {
  const stdlib = registerStdlib({});

  // _euclidBool n k = fastFromList (bjorklund (n,k)) — a full k-length grid
  // of explicit True/False, unlike Strudel's own euclid() which omits
  // non-hit positions.
  it('_euclidBool matches bjorklund as a full boolean grid', () => {
    const result = stdlib._euclidBool(3)(8);
    expect(
      result
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.value),
    ).toStrictEqual([true, false, false, true, false, false, true, false]);
  });

  // _euclidOffBool n k s p = rotL (s/k) $ (\a b -> if b then a else not a) <$> _euclidBool n k <*> p
  // The combine function is exactly XNOR: true where euclidBool's bit
  // matches p's bit. p=all-True reproduces euclidBool unchanged;
  // p=all-False gives its exact logical inverse.
  it('euclidOffBool XNORs _euclidBool against p, with p=true/false as identity/inverse cases', () => {
    const base = stdlib._euclidBool(3)(8);
    const baseValues = base
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => h.value);

    const withTrue = stdlib.euclidOffBool(3)(8)(0)(pure(true));
    expect(
      withTrue
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.value),
    ).toStrictEqual(baseValues);

    const withFalse = stdlib.euclidOffBool(3)(8)(0)(pure(false));
    expect(
      withFalse
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.value),
    ).toStrictEqual(baseValues.map((v) => !v));
  });

  it('euclidOffBool rotates left by s/k positions', () => {
    const shift0 = stdlib
      .euclidOffBool(3)(8)(0)(pure(true))
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => h.value);
    const shift2 = stdlib
      .euclidOffBool(3)(8)(2)(pure(true))
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => h.value);
    expect(shift2).toStrictEqual([...shift0.slice(2), ...shift0.slice(0, 2)]);
  });

  it('euclidOffBool k=0 is silence', () => {
    expect(stdlib.euclidOffBool(3)(0)(0)(pure(true)).queryArc(0, 1)).toStrictEqual([]);
  });
});

describe('tidal.mjs registerStdlib: tabby', () => {
  const stdlib = registerStdlib({});

  // tabby n p p' = stack [maskedWarp, maskedWeft] — weaves p (warp) and p'
  // (weft) together in a plain over/under weave. No documented worked
  // example exists for this function in Tidal's own docs, so verified
  // structurally instead: every cycle has exactly n events summing to
  // exactly 1 cycle of total duration (complete coverage, no gaps or
  // overlaps between warp and weft), and the weave alternates in a
  // checkerboard fashion cycle to cycle (matching the every-2-rev masking
  // in the source formula).
  it('tabby weaves p and p\' with complete, non-overlapping cycle coverage', () => {
    const result = stdlib.tabby(4)(s(m('bd*4')))(s(m('sn*4')));
    for (let c = 0; c < 2; c++) {
      const haps = result.queryArc(c, c + 1).sort((a, b) => a.whole.begin - b.whole.begin);
      expect(haps.length).toBe(4);
      const totalDur = haps.reduce((acc, h) => acc + Number(h.whole.end.sub(h.whole.begin)), 0);
      expect(totalDur).toBeCloseTo(1);
    }
  });

  it('tabby alternates its weave phase every other cycle', () => {
    const result = stdlib.tabby(4)(s(m('bd*4')))(s(m('sn*4')));
    const cyc0 = result
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => h.value.s);
    const cyc1 = result
      .queryArc(1, 2)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => h.value.s);
    const cyc2 = result
      .queryArc(2, 3)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => h.value.s);
    expect(cyc0).not.toStrictEqual(cyc1);
    expect(cyc0).toStrictEqual(cyc2);
  });
});

describe('tidal.mjs registerStdlib: ur', () => {
  const stdlib = registerStdlib({});

  // ur t outer_p ps fs = _slow t $ unwrap $ adjust <$> timedValues (getPat . split <$> outer_p)
  // Each named pattern is pre-sped-up by t (ps' = fmap (_fast t) ps),
  // which cancels the final `slow t` — so within its own slot, a named
  // pattern plays at its own natural tempo, not stretched or sped up.
  // Verified against Tidal's own documented example: ur 12 "a b c" pats []
  // fills 12 cycles with 3 named patterns, each getting a 4-cycle slot.
  it('ur sequences named patterns into equal-width slots, each at its own tempo', () => {
    const pats = [
      ['a', s(m('bd sn'))],
      ['b', s(m('hh*4'))],
      ['c', s(m('cp'))],
    ];
    const result = stdlib.ur(12)(m('a b c'))(pats)([]);
    for (const c of [0, 1, 2, 3]) {
      expect(result.queryArc(c, c + 1).map((h) => h.value.s)).toStrictEqual(['bd', 'sn']);
    }
    expect(result.queryArc(4, 5).map((h) => h.value.s)).toStrictEqual(['hh', 'hh', 'hh', 'hh']);
    expect(result.queryArc(8, 9).map((h) => h.value.s)).toStrictEqual(['cp']);
  });

  // name:effect: Strudel's own mini-notation already parses "c:faster" into
  // ['c','faster'] (not a colon-containing string), so `split` is just a
  // normalizer here, not a re-implementation. The named effect (looked up
  // in fs) is applied via inside(1/(e-s), f, p).late(s) — scaled/positioned
  // onto that slot's own span. Verified against Tidal's second documented
  // example: ur 12 "a b c:faster" pats [("faster", fast 2)] doubles only c.
  it('ur applies a named effect from fs only to the slot that references it', () => {
    const pats = [
      ['a', s(m('bd sn'))],
      ['b', s(m('hh*4'))],
      ['c', s(m('cp'))],
    ];
    const fx = [['faster', (p) => p.fast(2)]];
    const result = stdlib.ur(12)(m('a b c:faster'))(pats)(fx);
    expect(result.queryArc(0, 1).map((h) => h.value.s)).toStrictEqual(['bd', 'sn']);
    expect(result.queryArc(8, 9).map((h) => h.value.s)).toStrictEqual(['cp', 'cp']);
  });

  // [a, b]: mini-notation stacks inside one slot play simultaneously.
  // Verified against Tidal's third documented example shape (stacking
  // multiple named patterns in one slot alongside solo slots).
  it('ur plays a mini-notation stack of names simultaneously within one slot', () => {
    const pats = [
      ['drums', s(m('bd*2'))],
      ['melody', s(m('arpy:2 arpy:3'))],
    ];
    const result = stdlib.ur(4)(m('[drums, melody] melody'))(pats)([]);
    expect(result.queryArc(0, 1).map((h) => h.value.s)).toStrictEqual(['bd', 'bd', 'arpy', 'arpy']);
    expect(result.queryArc(2, 3).map((h) => h.value.s)).toStrictEqual(['arpy', 'arpy']);
  });
});

describe('tidal.mjs registerParams', () => {
  // The 76 Sound.Tidal.Params base names (name = pF/pI/pS/... "key")
  // Strudel doesn't already export under a matching name — see
  // COVERAGE.md and the comment above registerParams() in tidal.mjs for
  // how this list was derived. createParam() is Strudel's own JS
  // equivalent of Tidal's pF/pI/pS/etc: wraps a raw value into a
  // one-key {name: value} object mergeable via .set()/`#`.
  const params = registerParams({});

  it('binds all 76 missing base param names', () => {
    expect(Object.keys(params).length).toBe(76);
  });

  it('a plain name sets a same-named key, mergeable via .set()', () => {
    const result = s(m('bd')).set(params.slider0(0.5));
    expect(result.queryArc(0, 1)[0].value).toStrictEqual({ s: 'bd', slider0: 0.5 });
  });

  // nrpnv = pI "val" — the one case where the exported name differs from
  // the internal ValueMap key.
  it('nrpnv sets the "val" key, not "nrpnv"', () => {
    expect(params.nrpnv(3).queryArc(0, 1)[0].value).toStrictEqual({ val: 3 });
  });
});

describe('tidal.mjs registerStdlib/registerParams: name-collision safety', () => {
  // examples/tidal-repl/main.js must call registerStdlib(window) *after*
  // initStrudel()'s own async scope-merge finishes: Strudel's own `choose`
  // (variadic) would otherwise clobber Tidal's `choose` (list-taking),
  // which randArcs/stripe depend on (see the comment above randStruct in
  // tidal.mjs). Since that's a *registration order* fix, not something
  // specific to `choose`, it's worth pinning that it holds for every name
  // registerStdlib()/registerParams() bind that also exists as a real
  // Strudel export.
  //
  // Of the 200 total names registerStdlib()+registerParams() bind, only 6
  // also exist as a genuine @strudel/core export at all (found by scanning
  // Object.keys(core) — see COVERAGE.md's "systematic name diff" section
  // for the same methodology applied at a larger scale). Every other name
  // has no Strudel counterpart to be clobbered by, so this class of bug
  // can't affect it regardless of registration order. `when` is a real,
  // confirmed-dangerous collision in this set too — this test catches it
  // (fails if the list below goes stale), exactly as designed.
  const collisionNames = ['arpWith', 'choose', 'spread', 'wchoose', 'when', 'within'];

  it('every Tidal-bound name that also exists in Strudel core resolves to ours under the correct (Strudel-first) merge order', () => {
    const ours = { ...registerStdlib({}), ...registerParams({}) };
    // matches examples/tidal-repl/main.js's fixed order: Strudel's own
    // scope merges in first, Tidal's bindings are applied afterward and win
    const window = { ...core, ...ours };
    for (const name of collisionNames) {
      expect(window[name]).toBe(ours[name]);
    }
  });

  it('the full set of Strudel-core name collisions is exactly this known list (fails if a new one appears)', () => {
    const ours = { ...registerStdlib({}), ...registerParams({}) };
    const actualCollisions = Object.keys(ours)
      .filter((name) => typeof core[name] === 'function')
      .sort();
    expect(actualCollisions).toStrictEqual(collisionNames);
  });

  // Proof the ordering fix has teeth: 5 of the 6 collisions are not just
  // differently-implemented but produce visibly different, breaking
  // results if Strudel's own same-named export were used instead — this
  // isn't a hypothetical risk, using the wrong one is a real functional
  // regression, not just a style difference.
  it('choose/within/spread/arpWith/when would visibly break if Strudel\'s own export were used instead of ours', () => {
    const stdlib = registerStdlib({});

    // Strudel's own choose is variadic; called with a single array
    // argument (Tidal's calling convention), it treats that array as the
    // one-and-only "choice" and hands the whole array back unchanged.
    const oursChoose = stdlib.choose([1, 2, 3]).queryArc(0, 1)[0].value;
    const strudelChoose = core.choose([1, 2, 3]).queryArc(0, 1)[0].value;
    expect(typeof oursChoose).toBe('number');
    expect(Array.isArray(strudelChoose)).toBe(true);

    // Strudel's own `within` filters to the slice first and only applies f
    // to that (see the detailed comment on target.within in tidal.mjs) —
    // already independently verified to sound different for a
    // timing-changing f. Different function object is enough here (the
    // qualitative difference is documented and tested above already).
    expect(stdlib.within).not.toBe(core.within);

    // Strudel's own spread is an audio ControlPattern parameter (like pan
    // or gain), not Tidal's "cycle through pattern transformations"
    // combinator — completely different arity and purpose.
    const oursSpread = stdlib.spread((x) => (p) => p)([1])(s(m('bd')));
    expect(oursSpread.queryArc(0, 1)[0].value).toStrictEqual({ s: 'bd' });
    const strudelSpreadResult = core.spread(0.5, s(m('bd')));
    expect(strudelSpreadResult.queryArc(0, 1)[0].value).toStrictEqual({ s: 'bd', spread: 0.5 });

    // Strudel's own arpWith isn't even call-compatible with Tidal's
    // (arpWith f) (pat) curried convention.
    expect(() => core.arpWith((es) => es, s(m('[bd,sn]'))).queryArc(0, 1)).not.toThrow();
    expect(core.arpWith((es) => es, s(m('[bd,sn]'))).queryArc(0, 1)).toStrictEqual([]);
    expect(stdlib.arpWith((es) => es)(s(m('[bd,sn]'))).queryArc(0, 1).length).toBe(2);

    // Strudel's own `when` gates on a *patternified boolean value*, not a
    // cycle-number test function — reified Tidal-style, a bare JS test
    // function is always truthy, so Strudel's when applies f
    // unconditionally on every cycle instead of only the targeted ones.
    // Caught exactly this way while verifying every'/foldEvery live.
    const testFn = (c) => c === 2;
    const oursWhen = stdlib.when(testFn)((p) => p.fast(2))(s(m('bd sn')));
    expect(oursWhen.queryArc(0, 1).length).toBe(2); // untouched on cycle 0
    expect(oursWhen.queryArc(2, 3).length).toBe(4); // fast(2) applied on cycle 2
    const strudelWhen = core.when(testFn, (p) => p.fast(2), s(m('bd sn')));
    expect(strudelWhen.queryArc(0, 1).length).toBe(4); // wrongly applied on every cycle
  });
});

describe('tidal.mjs registerStdlib: live-scheduler-style query robustness', () => {
  // Direct answer to "how do we know the other functions actually work?"
  // after the stripe(3) live crash. That crash needed two separate causes
  // (see the big comment above target.randStruct in tidal.mjs): the
  // clobbered-`choose` race (now regression-tested above, by name) and a
  // structural quirk where custom Pattern query construction can fragment
  // under a live scheduler's continuously-advancing, arbitrary-precision
  // query times — something none of this file's other tests exercise,
  // since they all use clean integer or simple-fraction queryArc() calls.
  // This block closes that specific gap for every function in this file
  // built via `new Pattern((state) => ...)` (the highest-risk shape, since
  // it hand-computes span/sam/nextSam math instead of composing
  // already-verified combinators) plus their direct dependents.
  const stdlib = registerStdlib({});

  const makeTargets = () => ({
    whenT: stdlib.whenT((t) => t >= 2)((p) => p.fast(2))(s(m('bd sn'))),
    ifp: stdlib.ifp((c) => c % 2 === 0)((p) => p.fast(2))((p) => p.rev())(s(m('bd sn cp hh'))),
    playFor: stdlib.playFor(0.5)(2.5)(s(m('bd*4'))),
    loopFirst: stdlib.loopFirst(s(m('<bd sn cp>'))),
    timeLoop: stdlib.timeLoop(2)(s(m('<bd sn cp hh>'))),
    rot: stdlib.rot(1)(n(m('0 1 2 3'))),
    "substruct'": stdlib["substruct'"](m('0 1 2'))(s(m('<bd sn hh cp>'))),
    mono: stdlib.mono(stack(pure('a').compress(0, 0.6), pure('b').compress(0.3, 1))),
    smooth: stdlib.smooth(m('0 4 2')),
    whenmod: stdlib.whenmod(4)(2)((p) => p.fast(2))(s(m('bd sn'))),
    seqP: stdlib.seqP([
      [0, 2, s(m('bd*2'))],
      [2, 4, s(m('sn*2'))],
    ]),
    stripe: stdlib.stripe(3)(s(m('bd sn'))),
    slowstripe: stdlib.slowstripe(3)(s(m('bd sn'))),
    randStruct: stdlib.randStruct(3),
    distrib: stdlib.distrib([1, 2, 4])(s(m('bd'))),
    tabby: stdlib.tabby(4)(s(m('bd*4')))(s(m('sn*4'))),
    chew: stdlib.chew(4)(m('2 0 3 1'))(n(m('0 1 2 3')).s('arpy')),
    ur: stdlib.ur(12)(m('a b c'))([
      ['a', s(m('bd sn'))],
      ['b', s(m('hh*4'))],
      ['c', s(m('cp'))],
    ])([]),
    euclidOffBool: stdlib.euclidOffBool(3)(8)(2)(pure(true)),
  });

  // Sequential ticking matches cyclist.mjs's own begin=lastEnd advancement
  // (packages/core/cyclist.mjs) — small, continuously-advancing float
  // windows, not clean cycle boundaries.
  it(
    'survives sequential live-scheduler-style ticking with no thrown errors',
    () => {
      const targets = makeTargets();
      for (const [name, pat] of Object.entries(targets)) {
        let begin = 0;
        const duration = 1 / 50;
        const cps = 0.5;
        for (let tick = 0; tick < 150; tick++) {
          const end = begin + duration * cps;
          expect(() => pat.queryArc(begin, end), `${name} at tick ${tick} (begin=${begin})`).not.toThrow();
          begin = end;
        }
      }
    },
    15000,
  );

  // Random sampling across a much wider cycle range than sequential
  // ticking reaches in a reasonable test run — catches issues tied to
  // specific cycle numbers (as opposed to specific sub-cycle offsets).
  it('survives random queries scattered across a wide cycle range with no thrown errors', () => {
    const targets = makeTargets();
    for (const [name, pat] of Object.entries(targets)) {
      for (let i = 0; i < 100; i++) {
        const cyc = Math.floor(Math.random() * 50000);
        const begin = cyc + Math.random();
        const end = begin + 0.001 + Math.random() * 0.02;
        expect(() => pat.queryArc(begin, end), `${name} at begin=${begin}`).not.toThrow();
      }
    }
  });
});

describe('tidal.mjs registerStdlib: Core gaps (sig/overlay/append family/fromList family/scan/when/every\'/foldEvery/slowSqueeze/compressTo/densityGap)', () => {
  const stdlib = registerStdlib({});

  it('sig is Strudel\'s own signal()', () => {
    expect(stdlib.sig).toBe(core.signal);
  });

  // overlay = (<>) — same union/stack behavior as Tidal's own stack, 2-ary.
  it('overlay stacks two patterns', () => {
    const result = stdlib.overlay(s(m('bd')))(s(m('sn')));
    expect(
      result
        .queryArc(0, 1)
        .map((h) => h.value.s)
        .sort(),
    ).toStrictEqual(['bd', 'sn']);
  });

  // append a b = cat [a, b] — alternate whole cycles.
  it('append alternates whole cycles of a and b', () => {
    const result = stdlib.append(s(m('bd')))(s(m('sn')));
    expect(result.queryArc(0, 1)[0].value.s).toBe('bd');
    expect(result.queryArc(1, 2)[0].value.s).toBe('sn');
    expect(result.queryArc(2, 3)[0].value.s).toBe('bd');
  });

  it('slowAppend/slowappend are append', () => {
    expect(stdlib.slowAppend).toBe(stdlib.append);
    expect(stdlib.slowappend).toBe(stdlib.append);
  });

  // fastAppend a b = _fast 2 $ append a b — both cycles fit in one.
  it('fastAppend squeezes a and b into a single cycle', () => {
    const result = stdlib.fastAppend(s(m('bd')))(s(m('sn')));
    const haps = result.queryArc(0, 1).sort((a, b) => a.whole.begin - b.whole.begin);
    expect(haps.map((h) => h.value.s)).toStrictEqual(['bd', 'sn']);
    expect(haps[0].whole.begin.toFraction()).toBe('0');
    expect(haps[1].whole.begin.toFraction()).toBe('1/2');
  });

  it('fastappend is fastAppend', () => {
    expect(stdlib.fastappend).toBe(stdlib.fastAppend);
  });

  // fromList = cat . map pure — one value per cycle, cycling through xs.
  it('fromList cycles through xs, one value per cycle', () => {
    const result = stdlib.fromList(['a', 'b', 'c']);
    expect(result.queryArc(0, 1)[0].value).toBe('a');
    expect(result.queryArc(1, 2)[0].value).toBe('b');
    expect(result.queryArc(3, 4)[0].value).toBe('a');
  });

  // fastFromList = fastcat . map pure — all of xs within one cycle.
  it('fastFromList fits all of xs within one cycle', () => {
    const result = stdlib.fastFromList(['a', 'b', 'c']);
    expect(
      result
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.value),
    ).toStrictEqual(['a', 'b', 'c']);
  });

  it('listToPat is fastFromList', () => {
    expect(stdlib.listToPat).toBe(stdlib.fastFromList);
  });

  // scan = (>>= _scan); _scan n = slowcat $ map _run [1..n]; _run k = fastFromList [0..k-1]
  it('scan grows the event count each cycle, values always starting at 0', () => {
    const result = stdlib.scan(3);
    expect(result.queryArc(0, 1).map((h) => h.value)).toStrictEqual([0]);
    expect(
      result
        .queryArc(1, 2)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.value),
    ).toStrictEqual([0, 1]);
    expect(
      result
        .queryArc(2, 3)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.value),
    ).toStrictEqual([0, 1, 2]);
  });

  // when test f p = splitQueries $ p {query = apply}
  //   where apply st | test (floor $ start $ arc st) = query (f p) st | otherwise = query p st
  it('when applies f only on cycles where test(cycleNumber) is true', () => {
    const result = stdlib.when((c) => c === 2)((p) => p.fast(2))(s(m('bd sn')));
    expect(result.queryArc(0, 1).length).toBe(2);
    expect(result.queryArc(2, 3).length).toBe(4);
  });

  // every' np op f p — like every, but with a cycle offset.
  it("every' applies f only on cycles where cycle mod np == op", () => {
    const result = stdlib["every'"](3)(1)((p) => p.fast(2))(s(m('bd sn')));
    const counts = [0, 1, 2, 3, 4, 5].map((c) => result.queryArc(c, c + 1).length);
    expect(counts).toStrictEqual([2, 4, 2, 2, 4, 2]);
  });

  // foldEvery ns f p = foldr (`_every` f) p ns — nested every's compose via
  // time-warping, not independent per-cycle application; verified against a
  // hand derivation before trusting it (see the comment in tidal.mjs).
  it('foldEvery composes nested every transformations', () => {
    const result = stdlib.foldEvery([3, 5])((p) => p.fast(2))(s(m('bd')));
    expect(result.queryArc(0, 1).length).toBe(3);
    expect(result.queryArc(1, 2).length).toBe(1);
    expect(result.queryArc(3, 4).length).toBe(2);
  });

  // slowSqueeze = patternifySqueeze _slow — verified against Tidal's own
  // documented equivalence: slowSqueeze "2 4 8 16" $ s "bd*8" ==
  // s "bd*4 bd*2 bd bd/2".
  it('slowSqueeze matches the Tidal doc equivalence for "2 4 8 16" on bd*8', () => {
    const result = stdlib.slowSqueeze(m('2 4 8 16'))(s(m('bd*8')));
    const expected = s(m('bd*4 bd*2 bd bd/2'));
    expect(
      result
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.whole.begin.toFraction()),
    ).toStrictEqual(
      expected
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => h.whole.begin.toFraction()),
    );
  });

  // compressTo (s, e) = compressArcTo (Arc s e) == focusSpan
  it('compressTo focuses one cycle of p onto the given absolute arc', () => {
    const result = stdlib.compressTo([0.25, 0.75])(s(m('bd sn')));
    const haps = result
      .queryArc(0, 1)
      .sort((a, b) => a.whole.begin - b.whole.begin)
      .map((h) => ({ v: h.value.s, b: h.whole.begin.toFraction() }));
    expect(haps).toStrictEqual([
      { v: 'sn', b: '0' },
      { v: 'bd', b: '1/4' },
      { v: 'sn', b: '1/2' },
      { v: 'bd', b: '3/4' },
    ]);
  });

  it('densityGap is fastGap', () => {
    expect(stdlib.densityGap).toBe(fastGap);
  });

  // fromMaybes = fastcat . map f where f Nothing = silence; f (Just x) = pure x
  it('fromMaybes fastcats xs, silencing the null slots', () => {
    const result = stdlib.fromMaybes([1, null, 3]);
    expect(
      result
        .queryArc(0, 1)
        .sort((a, b) => a.whole.begin - b.whole.begin)
        .map((h) => ({ v: h.value, b: h.whole.begin.toFraction() })),
    ).toStrictEqual([
      { v: 1, b: '0' },
      { v: 3, b: '2/3' },
    ]);
  });

  it('slowCat is slowcat', () => {
    expect(stdlib.slowCat).toBe(slowcat);
  });

  it('fastCat is fastcat (identical timing to fast(length) . cat)', () => {
    expect(stdlib.fastCat).toBe(fastcat);
  });

  // zoompat = patternify2 $ curry zoom — Strudel's own zoom is already
  // patternified via register()'s default patternify=true, verified with a
  // cycle-varying begin pattern before trusting the direct alias.
  it('zoompat is zoom, already patternified for a cycle-varying begin', () => {
    expect(stdlib.zoompat).toBe(zoom);
    const result = stdlib.zoompat(m('<0 0.5>'))(1)(s(m('bd sn cp hh')));
    expect(result.queryArc(0, 1).map((h) => h.value.s)).toStrictEqual(['bd', 'sn', 'cp', 'hh']);
    expect(result.queryArc(1, 2).map((h) => h.value.s)).toStrictEqual(['cp', 'hh']);
  });

  it('repeatCycles is fastRepeatCycles (identical body in real Tidal, different name)', () => {
    expect(stdlib.repeatCycles).toBe(stdlib.fastRepeatCycles);
  });
});

// Not Sound.Tidal.UI — Strudel-native browser visualizations, only reachable
// via .method() chaining in JS. Tidal-Haskell has no method-call syntax, so
// registerStdlib must bind a prefix-callable wrapper for each.
// packages/tidal has no @strudel/draw dependency (visualization is the
// host app's concern), so these are tested against a stub with a spy
// method rather than a real Pattern instance.
describe('tidal.mjs registerStdlib: draw-visualization prefix wrappers', () => {
  const stdlib = registerStdlib({});

  // Full reference-docs "visualization" category minus color/colour/label/
  // drawLine (registerControl()/@strudel/core exports, already global via
  // evalScope()) and slider (AST-transpiler magic, deliberately deferred).
  for (const name of [
    'punchcard',
    'wordfall',
    'pianoroll',
    'spiral',
    'pitchwheel',
    'log',
    'logValues',
    'fscope',
    'tscope',
    'scope',
    'spectrum',
  ]) {
    it(`${name} calls .${name}() on the pattern it's given`, () => {
      let called = false;
      const stubPat = { [name]: () => (called = true) };
      stdlib[name](stubPat);
      expect(called).toBe(true);
    });
  }
});
