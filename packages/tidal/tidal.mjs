import {
  reify,
  stack,
  degradeBy,
  undegradeBy,
  sometimesBy,
  iterBack,
  chunkBack,
  zoom,
  compress,
  gain,
  end,
  begin,
  speed,
  fastGap,
  mask,
  every,
  inv,
  rev,
  slowcat,
  struct,
  outside,
  inside,
  focusSpan,
  off,
  segment,
  TimeSpan,
  Hap,
  chooseWith,
  rand,
  pure,
  sequenceP,
  fastcat,
  pan,
  euclid,
  silence,
  signal,
  Pattern,
  bjorklund,
  createParam,
} from '@strudel/core';
import { m } from '@strudel/mini';
import { loadParser, evaluate } from 'hs2js';

export function getInfixOperators() {
  let operators = {
    '>': 'set',
    '#': 'set',
    '+': 'add',
    '-': 'sub',
    '*': 'mul',
    '/': 'div',
  };
  let alignments = {
    in: (s) => '|' + s,
    out: (s) => s + '|',
    mix: (s) => '|' + s + '|',
  };
  let ops = {};
  Object.entries(operators).forEach(([o, name]) => {
    // operator without alignment
    ops[o] = (l, r) => reify(l)[name](reify(r));
    Object.entries(alignments).forEach(([a, getSymbol]) => {
      // get symbol with alignment
      let symbol = getSymbol(o);
      ops[symbol] = (l, r) => reify(l)[name][a](reify(r));
    });
  });
  // `t ~> p` shifts p later by t (and `t <~ p` shifts p earlier by t) — the
  // pattern being shifted is the right operand, not the left one.
  ops['~>'] = (l, r) => reify(r).late(reify(l));
  ops['<~'] = (l, r) => reify(r).early(reify(l));
  ops['<$>'] = (l, r) => reify(r).fmap(l).outerJoin(); // is this right?
  return ops;
}
const ops = getInfixOperators();

// numeric ids (not 'd1'/'d2'/...) to match @strudel/core's own d1..d9
// getters (repl.mjs), so solo/hush (keyed off the same id space) work.
export function registerOrbits(target) {
  for (let i = 1; i <= 9; i++) {
    target[`d${i}`] = (pat) => pat.p(i);
  }
  return target;
}

// A handful of Tidal names that either aren't valid JS identifiers (the
// `'`-suffixed "variant" family) or where Strudel's own export of the same
// name has different semantics than real Tidal's. Written explicitly
// curried (one argument per nested function) to match Haskell application,
// rather than relying on foreign functions' arity: a function's own
// fn.length is not a reliable arity signal — Strudel's exports are already
// curried via register()'s own curry(), and auto-currying on top of that
// breaks them.
export function registerStdlib(target) {
  const inSlice = (s, e) => (t) => t.cyclePos() >= s && t.cyclePos() < e;

  // Real Tidal `within (s,e) f p`: apply f to the *whole* pattern first,
  // then keep only the (s,e) slice of the result, combined with the
  // untouched rest of p ("apply split combine"). Verified against Tidal's
  // own documented example: within (0,0.25) (fast 2) $ sound "bd hh cp sd"
  // sounds like "[bd hh] hh cp sd". NOT the same as Strudel's own `within`
  // export, which filters to the slice first and only applies f to that
  // (closer to, but see below, not quite, Tidal's within') — so this
  // shadows Strudel's `within` with the semantics real Tidal code expects.
  target.within = (se) => (f) => (pat) => {
    const p = reify(pat);
    const test = inSlice(se[0], se[1]);
    return stack(
      f(p).filterWhen(test),
      p.filterWhen((t) => !test(t)),
    );
  };

  // Real Tidal `within'`, "split apply combine": *zoom* into the (s,e)
  // slice (rescaling it to fill a whole cycle), apply f to that rescaled
  // view, then *compress* the result back into (s,e) — not just filterWhen
  // before applying f (that's what Strudel's own `within` does, and it
  // does NOT reduce to this: filterWhen masks events but leaves their
  // timing untouched, so a timing-changing f like `fast 2` behaves
  // differently than under real zoom+compress). Verified against Tidal's
  // own documented contrast: within' (0,0.25) (fast 2) $ sound "bd hh cp sd"
  // sounds like "[bd bd] hh cp sd" (vs. "[bd hh] hh cp sd" for `within`).
  target["within'"] = (se) => (f) => (pat) => {
    const [s, e] = se;
    const p = reify(pat);
    const test = inSlice(s, e);
    return stack(
      compress(s, e, f(zoom(s, e, p))).filterWhen(test),
      p.filterWhen((t) => !test(t)),
    );
  };

  // Strudel already has these, just under different names (its own docs
  // say "Known as iter'/chunk' in tidalcycles").
  target["iter'"] = iterBack;
  target["chunk'"] = chunkBack;

  // sometimesBy' x f pat = overlay (degradeBy x pat) (unDegradeBy x $ f pat)
  // — unlike sometimesBy, both halves are computed and stacked rather than
  // choosing per-event, which matters once f changes event timing.
  target["sometimesBy'"] = (x) => (f) => (pat) => {
    const p = reify(pat);
    return stack(degradeBy(x, p), f(undegradeBy(x, p)));
  };
  target["sometimes'"] = target["sometimesBy'"](0.5);
  target["often'"] = target["sometimesBy'"](0.75);
  target["rarely'"] = target["sometimesBy'"](0.25);
  target["almostAlways'"] = target["sometimesBy'"](0.9);
  // real Tidal's almostNever' actually calls the non-prime sometimesBy, not
  // sometimesBy' — ported faithfully rather than "fixed", since that's what
  // Sound.Tidal.UI does.
  target["almostNever'"] = (f) => (pat) => sometimesBy(0.1, f, pat);

  // ghostWith a f p = superimpose (((a*2.5) `rotR`) . f) $ superimpose (((a*1.5) `rotR`) . f) p
  // — two delayed, f-transformed copies layered on top of the original,
  // the second superimpose nesting *on top of* the first (so it also
  // echoes the first echo, not just the original — faithful to the source).
  target.ghostWith = (a) => (f) => (pat) =>
    reify(pat)
      .superimpose((x) => f(x).late(a * 1.5))
      .superimpose((x) => f(x).late(a * 2.5));
  target["ghost''"] = target.ghostWith;

  // ghost' a p = ghostWith a ((|*| gain 0.7) . (|> end 0.2) . (|*| speed 1.25)) p
  // composition applies right-to-left: speed first, then end, then gain.
  target["ghost'"] = (a) => (pat) =>
    target.ghostWith(a)((x) => ops['|*|'](ops['|>'](ops['|*|'](x, speed(1.25)), end(0.2)), gain(0.7)))(pat);

  // ghost = ghost' 0.125
  target.ghost = target["ghost'"](0.125);

  // layer fs p = stack $ map ($ p) fs
  target.layer = (fs) => (pat) => stack(...fs.map((f) => f(pat)));

  // stutter n t p = stack $ map (\i -> (t*i) `rotR` p) [0..(n-1)]
  target.stutter = (n) => (t) => (pat) => {
    const p = reify(pat);
    return stack(...Array.from({ length: n }, (_, i) => p.late(t * i)));
  };

  // _trunc t = compress (0, t) . zoomArc (Arc 0 t)
  target.trunc = (t) => (pat) => compress(0, t, zoom(0, t, reify(pat)));

  // swap things p = filterJust $ (`lookup` things) <$> p — things is a list
  // of [key, value] pairs; events whose value has no matching key are
  // dropped, matching Tidal's filterJust.
  target.swap = (things) => (pat) => {
    const table = new Map(things);
    return reify(pat)
      .fmap((v) => (table.has(v) ? table.get(v) : undefined))
      .filterValues((v) => v !== undefined);
  };

  // _wedge t p p' = overlay (fastGap (1/t) p) (t `rotR` fastGap (1/(1-t)) p')
  // NOTE: t is taken as a plain number here, not a full Pattern Time as in
  // real Tidal's `wedge` (which patternifies t via innerJoin) — a constant
  // wedge point covers the common case; a time-varying wedge point isn't
  // supported yet.
  target.wedge = (t) => (pa) => (pb) => {
    const a = reify(pa);
    const b = reify(pb);
    if (t === 0) return b;
    if (t === 1) return a;
    return stack(fastGap(1 / t, a), fastGap(1 / (1 - t), b).late(t));
  };

  // sew pb a b = overlay (mask pb a) (mask (inv pb) b) — Tidal's own docs
  // note this is the simpler (if less efficient) equivalent of its actual
  // implementation; structure comes from a/b, not from pb (unlike `while`
  // below, whose structure comes from pb via sew's own binary pattern).
  target.sew = (pb) => (a) => (b) => stack(mask(pb, reify(a)), mask(inv(reify(pb)), reify(b)));

  // while b f pat = sew b (f pat) pat
  target.while = (b) => (f) => (pat) => target.sew(b)(f(reify(pat)))(pat);

  // _select f ps = ps !! floor (clamp 0 1 f * (length ps - 1))
  // NOTE: f taken as a plain number, not patternified (see wedge above).
  target.select = (f) => (ps) => {
    const clamped = Math.max(0, Math.min(1, f));
    return ps[Math.floor(clamped * (ps.length - 1))];
  };

  // _selectF f ps p = (ps !! floor (clamp 0 0.999999 f * length ps)) p
  target.selectF = (f) => (ps) => (pat) => {
    const clamped = Math.max(0, Math.min(0.999999, f));
    return ps[Math.floor(clamped * ps.length)](reify(pat));
  };

  // contrastBy comp f f' p p' = overlay (f matched) (f' unmatched), where
  // matched/unmatched come from tagging each event of p' (the main
  // pattern) with whether its value is a "submap" of whatever p (the small
  // matcher pattern) is playing at that instant: every key present in the
  // matcher's value must also be in the main value, with comp(matcherVal,
  // mainVal) true for each. Verified against a worked example derived from
  // Tidal's own docs (contrastBy (>=) ... (n "2") $ n "0 1 2 [3 4]" ...)
  // before writing the test.
  const isSubmap = (comp, small, big) => Object.entries(small).every(([k, v]) => k in big && comp(v, big[k]));
  target.contrastBy = (comp) => (f) => (fPrime) => (matcherPat) => (pat) => {
    const matcher = reify(matcherPat);
    const p = reify(pat);
    const tagged = p.withHaps((haps) =>
      haps.map((hap) => {
        const t = hap.wholeOrPart().begin;
        const matcherHaps = matcher.queryArc(t, t);
        const isMatch = matcherHaps.some((mh) => isSubmap(comp, mh.value, hap.value));
        return hap.setContext({ ...hap.context, tidalContrastMatch: isMatch });
      }),
    );
    return stack(
      f(tagged.filterHaps((h) => h.context.tidalContrastMatch === true)),
      fPrime(tagged.filterHaps((h) => h.context.tidalContrastMatch === false)),
    );
  };
  // contrast = contrastBy (==)
  target.contrast = target.contrastBy((a, b) => a === b);
  // contrastRange = contrastBy f where f (lo,hi) v = v >= lo && v <= hi —
  // the matcher pattern's value at each key is a [lo, hi] pair (our tuple
  // representation) rather than a plain value.
  target.contrastRange = target.contrastBy((range, v) => Array.isArray(range) && v >= range[0] && v <= range[1]);

  // fix f = contrast f id ; unfix = contrast id
  target.fix = (f) => (matcherPat) => (pat) => target.contrast(f)((x) => x)(matcherPat)(pat);
  target.unfix = (f) => (matcherPat) => (pat) => target.contrast((x) => x)(f)(matcherPat)(pat);
  target.fixRange = (f) => (matcherPat) => (pat) => target.contrastRange(f)((x) => x)(matcherPat)(pat);
  target.unfixRange = (f) => (matcherPat) => (pat) => target.contrastRange((x) => x)(f)(matcherPat)(pat);

  // revArc a = within a rev
  target.revArc = (se) => target.within(se)(rev);

  // withinArc (Arc s e) = within (s, e) — real Tidal has a distinct Arc
  // type, but our tuple support already gives plain [s, e] arrays for
  // Haskell tuples, so this is the same representation `within` uses.
  target.withinArc = target.within;

  // spread f xs p = slowcat $ map (`f` p) xs — not in Strudel under any
  // name (only its variants spreadChoose/spreadf/spreadr were), so this is
  // a fresh (if simple) port, not a rename.
  target.spread = (f) => (xs) => (pat) => slowcat(...xs.map((x) => f(x)(pat)));
  // slowspread = spread
  target.slowspread = target.spread;
  // spreadf = spread ($) — applies each function in the list to p in turn,
  // one per cycle (compare with `layer`, the simultaneous/stacked version)
  target.spreadf = (fs) => (pat) => target.spread((f) => (p) => f(p))(fs)(pat);

  // offadd tp pn p = off tp (+ pn) p — off's own +-combination uses
  // whichever numeric semantics `add`/`+` already has for the pattern's
  // value type (works for plain numeric patterns; for control patterns
  // real Tidal would need per-key addition, not attempted here).
  target.offadd = (tp) => (pn) => (pat) => off(tp, (p) => p.add(reify(pn)), reify(pat));

  // stitch pb a b = overlay (struct pb a) (struct (inv pb) b) — like sew,
  // but structure comes from pb itself (via struct), not from a/b.
  target.stitch = (pb) => (a) => (b) => stack(struct(pb, reify(a)), struct(inv(reify(pb)), reify(b)));

  // quantise n = fmap ((/n) . round . (*n)) — rounds each value to the
  // nearest multiple of 1/n. qfloor/qceiling use floor/ceiling instead of
  // round; qround = quantise.
  target.quantise = (n) => (pat) => reify(pat).fmap((v) => Math.round(v * n) / n);
  target.qround = target.quantise;
  target.qfloor = (n) => (pat) => reify(pat).fmap((v) => Math.floor(v * n) / n);
  target.qceiling = (n) => (pat) => reify(pat).fmap((v) => Math.ceil(v * n) / n);

  // discretise = segment
  target.discretise = segment;

  // rolledWith t = withEvents aux — groups simultaneous events (those
  // sharing the same whole, i.e. a "chord"), then staggers each one's
  // onset progressively within the group (an arpeggio effect), clipping
  // each to whatever's left of its original part. t<0 arpeggiates the
  // group in reverse order; t=0 is a no-op.
  target.rolledWith = (t) => (pat) => {
    const p = reify(pat);
    if (t === 0) return p;
    return p.withHaps((haps) => {
      const groups = new Map();
      const order = [];
      for (const h of haps) {
        const key = h.whole ? `${h.whole.begin.toFraction()}:${h.whole.end.toFraction()}` : h;
        if (!groups.has(key)) {
          groups.set(key, []);
          order.push(key);
        }
        groups.get(key).push(h);
      }
      const result = [];
      for (const key of order) {
        let group = groups.get(key);
        if (t < 0) group = [...group].reverse();
        const d = group.length;
        group.forEach((h, i) => {
          if (!h.whole) {
            result.push(h);
            return;
          }
          const s = h.whole.begin;
          const e = h.whole.end;
          const dur = e.sub(s).mul(Math.abs(t)).div(d);
          const newS = s.add(dur.mul(i));
          const newWhole = new TimeSpan(newS, e);
          const newPart = newWhole.intersection(h.part);
          if (newPart) {
            result.push(new Hap(newWhole, newPart, h.value, h.context, h.stateful));
          }
        });
      }
      return result;
    });
  };
  // rolledBy pt = patternify rolledWith (segment 1 pt) — pt taken as a
  // plain scalar here (see wedge/select for the same simplification), so
  // this collapses to rolledWith itself.
  target.rolledBy = target.rolledWith;
  // rolled = rolledBy (1/4)
  target.rolled = target.rolledWith(1 / 4);

  // chooseBy f xs = (xs !!!) . floor <$> range 0 (length xs) f — Strudel's
  // own chooseWith(pat, xs) does exactly this (pat.range(0,xs.length).fmap
  // (i => xs[clamp(floor(i))])), confirmed by reading its source, so this
  // is a direct alias, not a port.
  target.chooseBy = chooseWith;
  // choose xs = chooseBy rand xs. NOTE: Strudel's own top-level `choose`
  // export is a false-positive name match for this — it's variadic
  // (choose(a, b, c)), not list-taking like Tidal's `choose [a, b, c]`, so
  // it can't be used directly; this binds the list-taking version instead.
  target.choose = (xs) => chooseWith(rand, xs);
  // cycleChoose = segment 1 . choose
  target.cycleChoose = (xs) => segment(1, target.choose(xs));

  // wchooseBy pat pairs — pairs is a list of [value, weight] tuples (our
  // tuple representation). Strudel's own weighted-choice implementation
  // (_wchooseWith) isn't exported, only the rand-fixed `wchoose`, so this
  // ports the same cumulative-weight logic directly (accumulate weights
  // into a running-total pattern per pair, then for each value of pPat
  // find the first cumulative weight exceeding pPat's value * the total).
  // Verified to produce identical output to Strudel's own wchoose (same
  // pairs, same rand signal) in a standalone script before writing tests.
  target.wchooseBy = (pPat) => (pairs) => {
    const values = pairs.map(([v]) => reify(v));
    const weights = [];
    let total = pure(0);
    for (const [, w] of pairs) {
      total = total.add(w);
      weights.push(total);
    }
    const weightspat = sequenceP(weights);
    const match = (r) => {
      const findpat = total.mul(r);
      return weightspat.fmap((ws) => (find) => values[ws.findIndex((x) => x > find)]).appLeft(findpat);
    };
    return reify(pPat).bind(match).outerJoin();
  };
  // wchoose = wchooseBy rand
  target.wchoose = (pairs) => target.wchooseBy(rand)(pairs);

  // fastspread f xs p = fastcat $ map (`f` p) xs — like spread, but
  // fastcat instead of slowcat (all in one cycle instead of one per cycle)
  target.fastspread = (f) => (xs) => (pat) => fastcat(...xs.map((x) => f(x)(pat)));

  // _euclidInv n k a = _euclid (-n) k a — confirmed Strudel's own euclid()
  // already supports negative pulse counts as "the inverse" the same way,
  // in a standalone script, before relying on it here.
  target.euclidInv = (n) => (k) => (pat) => euclid(-n, k, reify(pat));
  // _euclidOff n k s p = rotL (s/k) (euclid n k p), silence if k=0
  target.euclidOff = (n) => (k) => (sh) => (pat) => (k === 0 ? silence : euclid(n, k, reify(pat)).early(sh / k));
  // eoff = euclidOff
  target.eoff = target.euclidOff;
  // euclidFull n k pa pb = stack [euclid n k pa, euclidInv n k pb]
  target.euclidFull = (n) => (k) => (pa) => (pb) => stack(euclid(n, k, reify(pa)), target.euclidInv(n)(k)(reify(pb)));

  // jux4 f p = stack [p # pan (5/8), f $ p # pan (1/8)] — a fixed 2-way
  // jux variant with specific (not 0/1) pan positions.
  target.jux4 = (f) => (pat) => {
    const p = reify(pat);
    return stack(p.set(pan(5 / 8)), f(p.set(pan(1 / 8))));
  };

  // flatpat p = <splits each list-valued event into one event per element,
  // all sharing the same whole/part> — Pattern [a] -> Pattern a
  target.flatpat = (pat) =>
    reify(pat).withHaps((haps) =>
      haps.flatMap((h) => h.value.map((v) => new Hap(h.whole, h.part, v, h.context, h.stateful))),
    );

  // enclosingArc [] = Arc 0 1 ; enclosingArc as = Arc (min starts) (max stops)
  // — a plain list helper, not a pattern transform; arcs are our [s,e] tuples.
  target.enclosingArc = (arcs) =>
    arcs.length === 0 ? [0, 1] : [Math.min(...arcs.map((a) => a[0])), Math.max(...arcs.map((a) => a[1]))];

  // envL = sig $ \t -> max 0 $ min (fromRational t) 1
  target.envL = signal((t) => Math.max(0, Math.min(Number(t), 1)));
  // envLR = (1-) <$> envL
  target.envLR = signal((t) => 1 - Math.max(0, Math.min(Number(t), 1)));
  // envEq = sig $ \t -> sqrt (sin (pi/2 * max 0 (min (1-t) 1)))
  target.envEq = signal((t) => Math.sqrt(Math.sin((Math.PI / 2) * Math.max(0, Math.min(1 - Number(t), 1)))));
  // envEqR = sig $ \t -> sqrt (cos (pi/2 * max 0 (min (1-t) 1)))
  target.envEqR = signal((t) => Math.sqrt(Math.cos((Math.PI / 2) * Math.max(0, Math.min(1 - Number(t), 1)))));

  // fadeOut dur p = innerJoin $ (`_degradeBy` p) <$> _slow dur envL
  target.fadeOut = (dur) => (pat) =>
    target.envL
      .slow(dur)
      .fmap((x) => degradeBy(x, reify(pat)))
      .innerJoin();
  // fadeIn dur p = innerJoin $ (`_degradeBy` p) <$> _slow dur envLR
  target.fadeIn = (dur) => (pat) =>
    target.envLR
      .slow(dur)
      .fmap((x) => degradeBy(x, reify(pat)))
      .innerJoin();
  // fadeOutFrom from dur p = innerJoin $ (`_degradeBy` p) <$> (from `rotR` _slow dur envL)
  // (from `rotR` sig) === sig.late(from) — rotR takes the shift amount as
  // its left operand, the pattern being shifted as its right one
  target.fadeOutFrom = (from) => (dur) => (pat) =>
    target.envL
      .slow(dur)
      .late(from)
      .fmap((x) => degradeBy(x, reify(pat)))
      .innerJoin();
  // fadeInFrom from dur p = innerJoin $ (`_degradeBy` p) <$> (from `rotR` _slow dur envLR)
  target.fadeInFrom = (from) => (dur) => (pat) =>
    target.envLR
      .slow(dur)
      .late(from)
      .fmap((x) => degradeBy(x, reify(pat)))
      .innerJoin();

  // spreadChoose f vs p = do { v <- _segment 1 (choose vs); f v p }
  // real Tidal's default Monad bind intersects outer/inner wholes — Strudel's .bind() matches.
  target.spreadChoose = (f) => (vs) => (pat) => target.cycleChoose(vs).bind((v) => f(v)(reify(pat)));
  target.spreadr = target.spreadChoose;

  // soak depth f pat = cat $ take depth $ iterate f pat
  target.soak = (depth) => (f) => (pat) => {
    let cur = reify(pat);
    const pats = [cur];
    for (let i = 1; i < depth; i++) {
      cur = f(cur);
      pats.push(cur);
    }
    return slowcat(...pats);
  };

  // snowball depth combFn f pat = cat $ take depth $ scanl combFn pat $ drop 1 $ iterate f pat
  target.snowball = (depth) => (combFn) => (f) => (pat) => {
    const p0 = reify(pat);
    const iterated = [p0];
    for (let i = 1; i < depth; i++) iterated.push(f(iterated[i - 1]));
    const scanned = [p0];
    for (let i = 1; i < depth; i++) scanned.push(combFn(scanned[i - 1])(iterated[i]));
    return slowcat(...scanned);
  };

  // spaceOut xs p = _slow (sum xs) $ stack $ map (`compressArc` p) spaceArcs
  //   spaceArcs = successive [offset, offset+x] / sum(xs) windows, one per x in xs
  target.spaceOut = (xs) => (pat) => {
    const total = xs.reduce((a, b) => a + b, 0);
    const p = reify(pat);
    let offset = 0;
    const compressed = xs.map((x) => {
      const a = offset / total;
      offset += x;
      return p.compress(a, offset / total);
    });
    return stack(...compressed).slow(total);
  };

  // necklace perCycle xs = _slow (sum xs / perCycle) $ listToPat $ list xs
  //   where list (x:xs') = (True : replicate (x-1) False) ++ list xs'
  target.necklace = (perCycle) => (xs) => {
    const bools = [];
    for (const x of xs) {
      bools.push(true);
      for (let i = 1; i < x; i++) bools.push(false);
    }
    return fastcat(...bools.map((b) => pure(b))).slow(bools.length / perCycle);
  };

  // whenT test f p = splitQueries $ p {query = apply}
  //   where apply st | test (start $ arc st) = query (f p) st | otherwise = query p st
  target.whenT = (test) => (f) => (pat) => {
    const p = reify(pat);
    const fp = reify(f(p));
    return new Pattern((state) => (test(Number(state.span.begin)) ? fp : p).query(state)).splitQueries();
  };

  // _whenmod a b = whenT (\t -> (t `mod'` a) >= b)
  // Known simplification: a/b taken as plain scalars here, not patternified
  // (real Tidal's whenmod = innerJoin over Pattern Time arguments a and b).
  target.whenmod = (a) => (b) => (f) => (pat) => target.whenT((t) => ((t % a) + a) % a >= b)(f)(pat);

  // ifp test f1 f2 p = splitQueries $ p {query = q}
  //   where q a | test (floor $ start $ arc a) = query (f1 p) a | otherwise = query (f2 p) a
  target.ifp = (test) => (f1) => (f2) => (pat) => {
    const p = reify(pat);
    const p1 = reify(f1(p));
    const p2 = reify(f2(p));
    return new Pattern((state) => (test(Math.floor(Number(state.span.begin))) ? p1 : p2).query(state)).splitQueries();
  };

  // juxcut f p = stack [p # pan 0 # cut (-1), f $ p # pan 1 # cut (-2)]
  target.juxcut = (f) => (pat) => {
    const p = reify(pat);
    return stack(p.pan(0).cut(-1), f(p.pan(1).cut(-2)));
  };

  // juxcut' fs p = stack $ map (\i -> ((fs!!i) p |+ cut(1-i)) # pan(i/l)) [0..l-1]
  target["juxcut'"] = (fs) => (pat) => {
    const p = reify(pat);
    const l = fs.length;
    return stack(
      ...fs.map((f, i) =>
        reify(f(p))
          .add({ cut: 1 - i })
          .pan(i / (l - 1)),
      ),
    );
  };

  // stackwith p ps | null ps = silence | otherwise =
  //   stack $ zipWith (\i p' -> p' # ((i%l) `rotL` p)) [0..] ps
  target.stackwith = (p) => (ps) => {
    if (ps.length === 0) return silence;
    const l = ps.length;
    return stack(...ps.map((p2, i) => reify(p2).set(reify(p).early(i / l))));
  };

  // playFor s e pat = pattern $ \st ->
  //   maybe [] (\a -> query pat (st {arc = a})) $ subArc (Arc s e) (arc st)
  target.playFor = (from) => (to) => (pat) => {
    const p = reify(pat);
    return new Pattern((state) => {
      const inter = state.span.intersection(new TimeSpan(from, to));
      return inter ? p.query(state.setSpan(inter)) : [];
    });
  };

  // seqP ps = stack $ map (\(s, e, p) -> playFor s e (sam s `rotR` p)) ps
  target.seqP = (ps) => stack(...ps.map(([from, to, p]) => target.playFor(from)(to)(reify(p).late(Math.floor(from)))));

  // index sz indexpat pat = spread' (zoom' sz) ((*(1-sz)) <$> indexpat) pat
  //   where zoom' tSz s = zoomArc (Arc s (s+tSz))
  // spread' f vpat pat = vpat >>= \v -> f v pat (default bind = intersecting wholes, .bind())
  target.index = (sz) => (indexpat) => (pat) =>
    reify(indexpat)
      .fmap((v) => v * (1 - sz))
      .bind((v) => reify(pat).zoom(v, v + sz));

  // deconstruct n p = unwords $ map showStep $ toList p
  //   toList slices p into n equal arcs via _segment n, one value-list per arc
  //   showStep [] = "~"; showStep [x] = x; showStep xs = "[x, y, ...]"
  target.deconstruct = (nSteps) => (pat) => {
    const segmented = segment(nSteps, reify(pat));
    const steps = [];
    for (let i = 0; i < nSteps; i++) {
      const vals = segmented.queryArc(i / nSteps, (i + 1) / nSteps).map((h) => h.value);
      if (vals.length === 0) steps.push('~');
      else if (vals.length === 1) steps.push(String(vals[0]));
      else steps.push('[' + vals.join(', ') + ']');
    }
    return steps.join(' ');
  };

  // fastRepeatCycles n p = cat (replicate n p)
  target.fastRepeatCycles = (nCycles) => (pat) => slowcat(...Array(nCycles).fill(reify(pat)));

  // degradeOverBy i tx p = unwrap $
  //   (\x -> fmap fst $ filterValues ((> x) . snd) $ (,) <$> p <* fastRepeatCycles i rand)
  //   <$> slow i tx
  // Unlike plain degradeBy (fresh randomness every cycle), the random source here
  // is itself cat'd i times, so all i cycles of one "block" share the same
  // rand-by-position values (round = floor(cycle/i) via cat's own cycle math):
  // cycles 0..i-1 keep an identical event subset, and the next block
  // (cycles i..2i-1) locks onto a different (but again shared) subset.
  target.degradeOverBy = (i) => (tx) => (pat) => {
    const p = reify(pat);
    const withPat = target.fastRepeatCycles(i)(rand);
    return reify(tx)
      .slow(i)
      .fmap((x) => p.fmap((a) => (_v) => a).appLeft(withPat.filterValues((v) => v > x)))
      .join();
  };

  // grain s w = P.begin b # P.end e where b = s; e = s + w
  target.grain = (sPat) => (wPat) => {
    const s_ = reify(sPat);
    const w_ = reify(wPat);
    return begin(s_).set(end(s_.add(w_)));
  };

  // arpWith f p = withEvents munge p
  //   where munge es = concatMap (spreadOut . f) (groupBy (whole ==) $ sortOn whole es)
  //   spreadOut divides each group's shared whole into len(group) equal,
  //   sequential slices — one per event, in group order (unlike rolledWith,
  //   which staggers onsets but keeps a shared end time).
  target.arpWith = (f) => (pat) => {
    const p = reify(pat);
    return p.withHaps((haps) => {
      const groups = new Map();
      const order = [];
      for (const h of haps) {
        const key = h.whole ? `${h.whole.begin.toFraction()}:${h.whole.end.toFraction()}` : h;
        if (!groups.has(key)) {
          groups.set(key, []);
          order.push(key);
        }
        groups.get(key).push(h);
      }
      const result = [];
      for (const key of order) {
        const group = f(groups.get(key));
        const d = group.length;
        group.forEach((h, i) => {
          if (!h.whole) {
            result.push(h);
            return;
          }
          const s_ = h.whole.begin;
          const e_ = h.whole.end;
          const dur = e_.sub(s_).div(d);
          const newS = s_.add(dur.mul(i));
          const newWhole = new TimeSpan(newS, newS.add(dur));
          const newPart = newWhole.intersection(h.part);
          if (newPart) {
            result.push(new Hap(newWhole, newPart, h.value, h.context, h.stateful));
          }
        });
      }
      return result;
    });
  };
  // arpeggiate = arpWith id
  target.arpeggiate = target.arpWith((es) => es);
  // arpg = arpeggiate
  target.arpg = target.arpeggiate;

  // substruct s p: for each True event in s, squeeze one whole cycle of p
  // into that event's span. struct(s, pure(p)) carries p as the "value" at
  // each True position (structure/gating from s, exactly as struct already
  // does), and squeezeJoin does the per-event whole-cycle compression —
  // matches Tidal's `queryArc (compressArcTo a' p) a'` for each True event.
  target.substruct = (sPat) => (pat) => struct(reify(sPat), pure(reify(pat))).squeezeJoin();

  // loopFirst p = splitQueries $ p {query = f}
  //   where f st = shift (query p (st {arc = minus (arc st)})) by +sam back
  //   Always plays cycle 0 of p, regardless of which absolute cycle is queried.
  target.loopFirst = (pat) => {
    const p = reify(pat);
    return new Pattern((state) => {
      const sam = state.span.begin.sam();
      const shifted = state.setSpan(state.span.withTime((t) => t.sub(sam)));
      return p.query(shifted).map((h) => h.withSpan((sp) => sp.withTime((t) => t.add(sam))));
    }).splitQueries();
  };

  // timeLoop n = outside n loopFirst — reuses Strudel's own (already-present)
  // inside/outside, which already match Tidal's _inside/_outside formula
  // exactly (fast n $ f $ slow n p). Known simplification: n taken as a
  // plain scalar, not patternified.
  target.timeLoop = (nCycles) => (pat) => outside(nCycles, target.loopFirst, reify(pat));

  // _rot i pat = splitQueries $ pat {query = ...}
  //   Queries the whole cycle, sorts events by start, cyclically rotates
  //   just their VALUES by i (timing/structure stays put), then constrains
  //   back to the originally-queried arc. Known simplification: skips
  //   Tidal's defragParts step (merging fragmented same-whole parts before
  //   rotating) — a reasonable simplification for ordinary, unfragmented
  //   patterns, same category as other simplifications in this file.
  target.rot = (iPat) => (pat) => {
    const p = reify(pat);
    const doRot = (i) =>
      new Pattern((state) => {
        const cycleSpan = state.span.begin.wholeCycle();
        const cycleHaps = p
          .query(state.setSpan(cycleSpan))
          .filter((h) => h.whole)
          .sort((a, b) => a.whole.begin.sub(b.whole.begin));
        const nEvents = cycleHaps.length;
        if (nEvents === 0) return [];
        const values = cycleHaps.map((h) => h.value);
        const shift = ((i % nEvents) + nEvents) % nEvents;
        const rotated = values.slice(shift).concat(values.slice(0, shift));
        return cycleHaps
          .map((h, idx) => new Hap(h.whole, h.part, rotated[idx], h.context, h.stateful))
          .map((h) => {
            const inter = h.part.intersection(state.span);
            return inter ? new Hap(h.whole, inter, h.value, h.context, h.stateful) : undefined;
          })
          .filter((h) => h);
      }).splitQueries();
    return reify(iPat).fmap(doRot).innerJoin();
  };

  // squeezeJoinUp pp = pp {query = q}
  //   Like squeezeJoin, but also multiplies each squeezed-in ControlPattern's
  //   speed by 1/(outer whole's duration), so a slice squeezed into a wider
  //   or narrower slot than its own natural width plays back tempo-corrected
  //   instead of just time-stretched. Strudel's own squeezeJoin() already
  //   does the per-event whole-cycle compression; withHaps() gives access to
  //   each outer hap's whole to compute the multiplier before joining.
  target.squeezeJoinUp = (pp) =>
    reify(pp)
      .withHaps((haps) =>
        haps.map((h) => {
          if (!h.whole) return h;
          const dur = h.whole.end.sub(h.whole.begin);
          return new Hap(h.whole, h.part, h.value.mul({ speed: 1 / Number(dur) }), h.context, h.stateful);
        }),
      )
      .squeezeJoin();

  // _chew n ipat pat = squeezeJoinUp (zoomslice <$> ipat) |/ P.speed (pure n)
  //   where zoomslice i = zoom (i'/n, (i'+1)/n) pat; i' = i `mod` n
  // Same slicing as bite, but chew additionally tempo-corrects playback via
  // squeezeJoinUp instead of just squeezing/stretching the raw audio.
  target.chew = (nPat) => (iPat) => (pat) => {
    const p = reify(pat);
    const doChew = (nCyc) => {
      const zoomslice = (i) => {
        const iMod = ((i % nCyc) + nCyc) % nCyc;
        return p.zoom(iMod / nCyc, (iMod + 1) / nCyc);
      };
      return target.squeezeJoinUp(reify(iPat).fmap(zoomslice)).mul({ speed: 1 / nCyc });
    };
    return reify(nPat).fmap(doChew).innerJoin();
  };

  // samples p p' = pick <$> p <*> p' where pick name n = name ++ ":" ++ show n
  target.samples = (namePat) => (idxPat) =>
    reify(namePat)
      .fmap((name) => (idx) => `${name}:${idx}`)
      .appBoth(reify(idxPat));
  // samples' p p' = flip pick <$> p' <*> p
  target["samples'"] = (namePat) => (idxPat) =>
    reify(idxPat)
      .fmap((idx) => (name) => `${name}:${idx}`)
      .appBoth(reify(namePat));

  // permstep nSteps things p = unwrap $
  //   (\n -> fastFromList $ concatMap (uncurry replicate) $
  //     zip (ps !! floor (n * fromIntegral (length ps - 1))) things)
  //   <$> _segment 1 p
  //   where ps = permsort (length things) nSteps
  // perms/permsort: all ordered compositions of nSteps into length(things)
  // positive parts, sorted by absolute deviance from the average part size
  // (stable sort, ties keep perms' generation order). Purely deterministic
  // combinatorics, no PRNG involved, so verified against a hand-derived
  // example rather than just structure.
  target.permstep = (nSteps) => (things) => (pat) => {
    const perms = (nParts, total) => {
      if (nParts === 1) return [[total]];
      const result = [];
      for (let x = 1; x <= total - (nParts - 1); x++) {
        for (const rest of perms(nParts - 1, total - x)) result.push([x, ...rest]);
      }
      return result;
    };
    const avg = nSteps / things.length;
    const deviance = (xs) => xs.reduce((sum, x) => sum + Math.abs(avg - x), 0);
    const ps = perms(things.length, nSteps)
      .map((xs) => [xs, deviance(xs)])
      .sort((a, b) => a[1] - b[1])
      .map(([xs]) => xs);
    return segment(1, reify(pat))
      .fmap((frac) => {
        const selected = ps[Math.floor(frac * (ps.length - 1))];
        const items = [];
        selected.forEach((count, i) => {
          for (let j = 0; j < count; j++) items.push(things[i]);
        });
        return fastcat(...items.map((x) => pure(x)));
      })
      .join();
  };

  // ascii p = squeezeJoin $ listToPat . concatMap (__binary 8 . ord) <$> p
  //   __binary n num = map (testBit num) $ reverse [0..n-1]  -- MSB first
  // Encodes each character's ASCII code as 8 booleans, squeezed into that
  // character's span. Verified against a hand-derived example: 'A' = 65 =
  // 0b01000001 -> [F,T,F,F,F,F,F,T].
  target.ascii = (pat) => {
    const toBinaryPattern = (str) => {
      const bits = [];
      for (const ch of str) {
        const code = ch.codePointAt(0);
        for (let b = 7; b >= 0; b--) bits.push(Boolean((code >> b) & 1));
      }
      return fastcat(...bits.map((b) => pure(b)));
    };
    return reify(pat).fmap(toBinaryPattern).squeezeJoin();
  };

  // distrib ps p = do { p' <- sequence ps; _distrib p' p }
  // _distrib xs p = boolsToPat (foldr distrib' (replicate (last xs) True) (reverse $ layers xs)) p
  //   layers xs = map bjorklund $ zip xs (drop 1 xs)  -- Euclidean rhythm per adjacent pair
  //   distrib' merges a boolean "gate" layer with a "content" list, taking
  //   content only where gate is True, elsewhere False (content untouched
  //   while skipping a False gate slot)
  //   boolsToPat: struct's the final bool list onto p (True positions only)
  // foldr f z (reverse xs) == foldl (flip f) z xs, so this collapses to a
  // plain left-to-right fold over `layers` (in original order) — verified
  // this equivalence by hand before relying on it. Also verified two
  // concrete cases: a 2-element xs degenerates to plain euclid (confirmed
  // distrib([3,8])(p) matches euclid(3,8,p) exactly), and a 3-element case
  // ([1,2,4]) was hand-traced step by step and matched the code's output.
  target.distrib = (psArray) => (pat) => {
    const p = reify(pat);
    const distribMerge = (gate, content) => {
      if (gate.length === 0) return [];
      const [g0, ...gRest] = gate;
      if (content.length === 0) return [false, ...distribMerge(gRest, [])];
      if (g0 === true) {
        const [c0, ...cRest] = content;
        return [c0, ...distribMerge(gRest, cRest)];
      }
      return [false, ...distribMerge(gRest, content)];
    };
    const doDistrib = (xs) => {
      const layers = [];
      for (let i = 0; i < xs.length - 1; i++) {
        layers.push(bjorklund(xs[i], xs[i + 1]).map(Boolean));
      }
      let acc = Array(xs[xs.length - 1]).fill(true);
      for (const layer of layers) acc = distribMerge(layer, acc);
      return struct(fastcat(...acc.map((b) => pure(b))), p);
    };
    const sequenced = psArray.reduce(
      (accPat, ps) => accPat.fmap((arr) => (v) => [...arr, v]).appBoth(reify(ps)),
      pure([]),
    );
    return sequenced.fmap(doDistrib).join();
  };

  // randArcs n = do { rs <- mapM (\x -> pure (x/n) <~ choose [1,2,3]) [0..n-1]
  //                  ; let total = sum rs; pairs = pairUp (accumulate (map (/total) rs))
  //                  ; return pairs }
  // A continuous Pattern of [Arc]: n differently-phase-shifted `choose`s
  // (`x/n <~` is the same rotL/.early() correspondence used throughout this
  // file) combined into one list per query, normalized to weights summing
  // to 1, then turned into n consecutive [begin,end] pairs partitioning
  // [0,1). Verified the partition sums to 1 and varies cycle to cycle in a
  // standalone script before trusting it.
  target.randArcs = (nArcs) => {
    const rs = [];
    for (let x = 0; x < nArcs; x++) rs.push(target.choose([1, 2, 3]).early(x / nArcs));
    const sequenced = rs.reduce((accPat, p) => accPat.fmap((arr) => (v) => [...arr, v]).appBoth(p), pure([]));
    return sequenced.fmap((values) => {
      const total = values.reduce((a, b) => a + b, 0);
      let sum = 0;
      const cumsum = values.map((v) => (sum += v / total));
      const boundaries = [0, ...cumsum.slice(0, -1), 1];
      const arcs = [];
      for (let i = 0; i < boundaries.length - 1; i++) arcs.push([boundaries[i], boundaries[i + 1]]);
      return arcs;
    });
  };

  // randStruct n = splitQueries $ Pattern f Nothing Nothing
  //   Samples randArcs(n) ONCE per cycle (queried at the exact cycle-start
  //   point, so it stays fixed for the whole cycle), then builds one
  //   integer-valued (the index) event per arc, each positioned absolutely
  //   within the cycle and intersected with the actual query span.
  //
  // Queries randArcs at the exact `sam` POINT rather than the full
  // [sam, nextSam) cycle arc (which is what Tidal's own `queryArc
  // (randArcs n) (Arc (sam s) (nextSam s))` does literally). A full-arc
  // query can fragment into multiple haps here whenever one of randArcs'
  // n phase-shifted `choose(...).early(x/n)` sub-patterns has its shifted
  // query cross a cycle boundary — harmless on its own (`[0]` still picks
  // a correct fragment) but wasteful. randArcs' value is constant for the
  // whole cycle anyway, so a point query avoids the fragmentation and is
  // equivalent.
  //
  // registerStdlib(target) must run after Strudel's own scope has finished
  // merging (initStrudel()'s async prebake): Strudel's own `choose` is
  // variadic (choose(1,2,3)), not list-taking like Tidal's `choose
  // [1,2,3])` that randArcs depends on. If Strudel's choose registers
  // *after* this one, it silently overwrites it, and choose([1,2,3])
  // starts returning the whole array back instead of one picked element —
  // corrupting randArcs' sum/normalize step into NaN.
  target.randStruct = (nArcs) =>
    new Pattern((state) => {
      const sam = state.span.begin.sam();
      const arcs = target.randArcs(nArcs).queryArc(sam, sam)[0].value;
      const result = [];
      arcs.forEach(([a0, a1], i) => {
        const absWhole = new TimeSpan(sam.add(a0), sam.add(a1));
        const inter = absWhole.intersection(state.span);
        if (inter) result.push(new Hap(absWhole, inter, i));
      });
      return result;
    }).splitQueries();

  // substruct' s p = p {query = \st -> concatMap (f st) (query s st)}
  //   where f st (Event c (Just a') _ i) =
  //     queryArc (compressArcTo a' (inside (pure (1/n)) (rotR i) p)) a'
  //     n = length (queryArc s (wholeCycle (start (arc st))))
  // compressArcTo a' == Strudel's own focusSpan(a', ...) (focus one cycle of
  // the inner pattern onto an arbitrary absolute arc). `inside(1/n, late(i),
  // p)` slides a 1/n-cycle-wide window through p, offset by i whole cycles
  // in the sped-up domain — verified this rotation is real (not a no-op) by
  // testing against a pattern whose period doesn't evenly divide n (an
  // initial test with a matching period looked like a no-op purely by
  // coincidence, since fast(n) of an n-periodic pattern is itself periodic
  // with period 1 regardless of the late() shift — caught before trusting
  // the formula).
  target["substruct'"] = (sPat) => (pat) => {
    const sP = reify(sPat);
    const p = reify(pat);
    return new Pattern((state) => {
      const sam = state.span.begin.sam();
      const nextSam = state.span.begin.nextSam();
      const nCount = sP.queryArc(sam, nextSam).length;
      const result = [];
      for (const h of sP.query(state)) {
        if (!h.whole) continue;
        const innerBase = inside(1 / nCount, (x) => x.late(h.value), p);
        const focused = focusSpan(h.whole, innerBase);
        for (const ih of focused.queryArc(h.whole.begin, h.whole.end)) result.push(ih);
      }
      return result;
    });
  };

  // _stripe = substruct' . randStruct
  target.stripe = (nStripes) => (pat) => target["substruct'"](target.randStruct(nStripes))(pat);
  // slowstripe n = slow n . stripe n
  target.slowstripe = (nStripes) => (pat) => target.stripe(nStripes)(pat).slow(nStripes);

  // mono p = pattern $ \(State a cm) -> flatten $ query p (State a cm)
  //   flatten = mapMaybe constrainPart . truncateOverlaps . sortOn whole
  //   truncateOverlaps keeps the first (earliest-sorted) event and "snips"
  //   every later event against it: unaffected if it starts after the
  //   first ends, dropped entirely if it's fully contained within the
  //   first, otherwise truncated to start where the first ends — then
  //   recurses on the snipped remainder. constrainPart re-intersects each
  //   survivor's part with its (possibly truncated) whole.
  // Serializes overlapping events into a monophonic, non-overlapping
  // sequence, earlier-starting/ending events winning. Purely deterministic,
  // verified against two hand-derived overlap cases (partial overlap ->
  // truncated; full containment -> dropped) before trusting it.
  target.mono = (pat) => {
    const p = reify(pat);
    const wholeOrPart = (h) => h.whole || h.part;
    return new Pattern((state) => {
      const sorted = [...p.query(state)].sort((a, b) => {
        if (!a.whole && !b.whole) return 0;
        if (!a.whole) return -1;
        if (!b.whole) return 1;
        const beginCmp = a.whole.begin.compare(b.whole.begin);
        return beginCmp !== 0 ? beginCmp : a.whole.end.compare(b.whole.end);
      });
      const snip = (a, b) => {
        const aWP = wholeOrPart(a);
        const bWP = wholeOrPart(b);
        if (bWP.begin.compare(aWP.end) >= 0) return b;
        if (bWP.end.compare(aWP.end) <= 0) return null;
        return new Hap(new TimeSpan(aWP.end, bWP.end), b.part, b.value, b.context, b.stateful);
      };
      const truncateOverlaps = (events) => {
        if (events.length === 0) return [];
        const [e, ...rest] = events;
        return [e, ...truncateOverlaps(rest.map((b) => snip(e, b)).filter((x) => x !== null))];
      };
      const result = [];
      for (const h of truncateOverlaps(sorted)) {
        const wp = wholeOrPart(h);
        const inter = wp.intersection(h.part);
        if (inter) result.push(new Hap(h.whole, inter, h.value, h.context, h.stateful));
      }
      return result;
    });
  };

  // smooth p = pattern $ \st@(State a cm) -> tween st a $ query monoP (State (midArc a) cm)
  //   Queries mono(p) at the exact MIDPOINT of the current query span to
  //   find the "current" event e, then again at e's own end to find the
  //   "next" value v, then linearly interpolates between e's value and v
  //   based on how far through e's natural span the midpoint falls (pc).
  //   With no next value (e.g. at the end of the pattern), falls back to
  //   e's value unchanged. Continuous-signal shaped output: one hap per
  //   query, whole=part=the full queried span.
  target.smooth = (pat) => {
    const monoP = target.mono(pat);
    return new Pattern((state) => {
      const a = state.span;
      const mid = a.begin.add(a.end).div(2);
      const atMid = monoP.query(state.setSpan(new TimeSpan(mid, mid)));
      if (atMid.length === 0) return [];
      const e = atMid[0];
      const wp = e.whole || e.part;
      const nextEs = monoP.query(state.setSpan(new TimeSpan(wp.end, wp.end)));
      if (nextEs.length === 0) {
        return [new Hap(a, a, e.value, e.context, e.stateful)];
      }
      const v = nextEs[0].value;
      const delta = wp.end.sub(wp.begin);
      const pc = Number(delta) === 0 ? 0 : Number(e.part.begin.sub(wp.begin)) / Number(delta);
      return [new Hap(a, a, e.value + (v - e.value) * pc, e.context, e.stateful)];
    });
  };

  // _euclidBool n k | n >= 0 = fastFromList $ bjorklund (n, k)
  //                 | otherwise = fastFromList $ fmap not $ bjorklund (-n, k)
  // Unlike Strudel's own euclid() (which omits non-hit positions), this is
  // a full k-length grid of explicit True/False values.
  target._euclidBool = (n) => (k) => {
    const bits = n >= 0 ? bjorklund(n, k).map(Boolean) : bjorklund(-n, k).map((x) => !x);
    return fastcat(...bits.map((b) => pure(b)));
  };

  // _euclidOffBool n k s p = rotL (s/k) $ (\a b -> if b then a else not a) <$> _euclidBool n k <*> p
  // The combine function is exactly XNOR (a === b): true when euclidBool's
  // bit matches p's bit at that position, false otherwise. Verified via two
  // sanity checks (p=all-True reproduces euclidBool unchanged, p=all-False
  // gives its exact logical inverse) and a rotation check (shifting s by 2
  // out of k=8 exactly left-rotates the s=0 result by 2 positions) before
  // trusting it.
  target.euclidOffBool = (n) => (k) => (s) => (p) => {
    if (k === 0) return silence;
    const combined = target
      ._euclidBool(n)(k)
      .fmap((a) => (b) => a === b)
      .appBoth(reify(p));
    return combined.early(s / k);
  };

  // tabby n p p' = stack [maskedWarp, maskedWeft]
  //   weft = for n/2 reps: [0..n-1] then reverse [0..n-1] (a zigzag matrix)
  //   warp = transpose weft
  //   thread xs pat = slow n $ fastcat $ map (\i -> zoomArc (i/n,(i+1)/n) pat) (concat xs)
  //   maskedWeft/maskedWarp: mask each thread with an every-2-reversed,
  //   n/2-times-sped-up two-slot on/off pattern (opposite phase for
  //   warp vs weft), producing a plain "over/under" weave.
  // Verified structurally rather than against a documented example (none
  // exists in Tidal's own docs for this function): every cycle has exactly
  // n events summing to exactly 1 cycle of total duration (complete
  // coverage, no gaps/overlaps between warp and weft), and the weave
  // alternates in a checkerboard fashion cycle to cycle, matching the
  // every-2-rev masking.
  const transposeMatrix = (matrix) => {
    if (matrix.length === 0) return [];
    const result = [];
    for (let c = 0; c < matrix[0].length; c++) {
      result.push(matrix.map((row) => row[c]));
    }
    return result;
  };
  target.tabby = (nInt) => (p) => (pPrime) => {
    const n = nInt;
    const weft = [];
    for (let rep = 0; rep < Math.floor(n / 2); rep++) {
      weft.push(Array.from({ length: n }, (_, i) => i));
      weft.push(Array.from({ length: n }, (_, i) => n - 1 - i));
    }
    const warp = transposeMatrix(weft);
    const thread = (xs, pat) => {
      const slices = xs.flat().map((i) => reify(pat).zoom(i / n, (i + 1) / n));
      return fastcat(...slices).slow(n);
    };
    const weftP = thread(weft, pPrime);
    const warpP = thread(warp, p);
    const maskedWeft = mask(every(2, rev, fastcat(silence, pure(true)).fast(n / 2)), weftP);
    const maskedWarp = mask(every(2, rev, fastcat(pure(true), silence).fast(n / 2)), warpP);
    return stack(maskedWarp, maskedWeft);
  };

  // ur t outer_p ps fs = _slow t $ unwrap $ adjust <$> timedValues (getPat . split <$> outer_p)
  //   split = wordsBy (== ':')  -- Strudel's own mini-notation already
  //   parses "name:effect" into a ['name','effect'] array, so split is a
  //   no-op wrapper for the plain-string case here, not a re-implementation.
  //   match s = lookup s ps, pre-sped-up by t (cancels the final slow t,
  //   so each named pattern plays at its own natural tempo in its slot)
  //   transform: with an effect name, inside(1/(e-s), matchF(name), p).late(s)
  //   positions/scales the named function's "one cycle" onto the slot's
  //   own [s,e) span; with none, identity.
  //   timedValues + adjust: for each discrete outer event, apply its own
  //   transform to its matched pattern using its own whole [s,e).
  //   unwrap = default (wholes-intersecting) bind, here via withHaps
  //   (transforms values while keeping timing) + .bind(id).
  // Verified against all three of Tidal's own documented usage patterns:
  // plain sequencing (ur 12 "a b c" pats [] plays each pattern at its own
  // tempo across 4-cycle slots), named effects (ur 12 "a b c:faster" pats
  // [["faster", fast 2]] doubles only slot c), and simultaneous stacking
  // (ur 4 "[drums, melody] melody" pats [] plays both together, then just
  // melody).
  target.ur = (t) => (outerP) => (ps) => (fs) => {
    const psMap = new Map(ps.map(([name, pat]) => [name, reify(pat).fast(t)]));
    const fsMap = new Map(fs);
    const match = (name) => psMap.get(name) || silence;
    const matchF = (name) => fsMap.get(name) || ((x) => x);
    const transform = (parts, s0, e0) => {
      if (parts.length === 0) return (p) => p;
      const f = matchF(parts[0]);
      const width = Number(e0.sub(s0));
      return (p) => inside(1 / width, f, p).late(s0);
    };
    const getPat = (val) => {
      const parts = Array.isArray(val) ? val : [val];
      return [match(parts[0]), parts.slice(1)];
    };
    const patOfPats = reify(outerP)
      .fmap(getPat)
      .withHaps((haps) =>
        haps
          .filter((h) => h.whole)
          .map((h) => {
            const [pat, restParts] = h.value;
            const f = transform(restParts, h.whole.begin, h.whole.end);
            return new Hap(h.whole, h.part, f(pat), h.context, h.stateful);
          }),
      );
    return patOfPats.bind((x) => x).slow(t);
  };

  // The following are Sound.Tidal.Core gaps, not UI ones — see COVERAGE.md's
  // "Core missing" section. Most are trivial one-liners in real Tidal;
  // ported as such rather than reimplemented from scratch where an
  // already-verified building block exists.

  // sig f = pattern q; q (State (Arc s e) _) = [Event ... (f s)]
  // Exactly Strudel's own signal(): one hap per query, func(spanBegin).
  target.sig = signal;

  // overlay = (<>)  — Pattern's Semigroup instance is the same union/stack
  // behavior as Tidal's own `stack`, just 2-ary and curried.
  target.overlay = (a) => (b) => stack(reify(a), reify(b));

  // append a b = cat [a, b] — alternate whole cycles of a and b.
  target.append = (a) => (b) => slowcat(reify(a), reify(b));
  // slowAppend = slowappend = append
  target.slowAppend = target.append;
  target.slowappend = target.append;
  // fastAppend a b = _fast 2 $ append a b
  target.fastAppend = (a) => (b) => target.append(a)(b).fast(2);
  target.fastappend = target.fastAppend;

  // fromList = cat . map pure — one value per cycle, cycling through xs.
  target.fromList = (xs) => slowcat(...xs.map((x) => pure(x)));
  // fastFromList = fastcat . map pure — all of xs within one cycle.
  target.fastFromList = (xs) => fastcat(...xs.map((x) => pure(x)));
  // listToPat = fastFromList
  target.listToPat = target.fastFromList;

  // scan = (>>= _scan); _scan n = slowcat $ map _run [1..n]; _run k = fastFromList [0..k-1]
  // "starts from 1 for the first cycle, successively adds a number until n"
  // — event COUNT grows each cycle (1,2,3,...n), values always start at 0.
  // Verified against Tidal's own doc framing before trusting it.
  target.scan = (nPat) =>
    reify(nPat).bind((nVal) => {
      const parts = [];
      for (let k = 1; k <= nVal; k++) {
        parts.push(fastcat(...Array.from({ length: k }, (_v, j) => pure(j))));
      }
      return slowcat(...parts);
    });

  // when test f p = splitQueries $ p {query = apply}
  //   where apply st | test (floor $ start $ arc st) = query (f p) st | otherwise = query p st
  // DANGER: Strudel's own `when` export is a real, different function —
  // `when(on, func, pat) { return on ? func(pat) : pat; }`, a patternified
  // boolean-gated apply, not a cycle-number test (same class of collision
  // as `choose`/`within`/`spread`/`arpWith` — see the name-collision test
  // below). Calling it Tidal-style would apply f unconditionally on every
  // cycle, since a bare JS test function reified as a "boolean" is always
  // truthy. Built on whenT instead (same shape, but tests the floored
  // cycle number).
  target.when = (test) => (f) => (pat) => target.whenT((t) => test(Math.floor(t)))(f)(pat);

  // every' np op f p = do { n <- np; o <- op; _every' n o f p }
  //   _every' n o f p = when ((==o) . (mod n)) f p
  // Known simplification: np/op taken as plain scalars, not patternified.
  target["every'"] = (np) => (op) => (f) => (pat) => target.when((c) => ((c % np) + np) % np === op)(f)(reify(pat));

  // foldEvery ns f p = foldr (`_every` f) p ns
  // Reuses Strudel's own `every` (confirmed compatible — its doc example
  // matches Tidal's own verbatim, and cross-checked here: nested
  // every(3,f,every(5,f,p)) at a cycle divisible by both correctly pulls
  // in multiple already-transformed inner cycles via the outer fast(2)-
  // style time-warp, not a naive "apply f twice to one cycle" — matches a
  // hand-derivation before trusting it).
  target.foldEvery = (ns) => (f) => (pat) => ns.reduceRight((acc, nVal) => every(nVal, f, acc), reify(pat));

  // slowSqueeze = patternifySqueeze _slow — "a slowed version of the
  // pattern is made for each value in the time pattern, combined together
  // according to the structure of the time pattern": squeezeJoin one whole
  // (slowed) cycle into each value-event's own span. Verified against
  // Tidal's own documented equivalence: slowSqueeze "2 4 8 16" $ s "bd*8"
  // == s "bd*4 bd*2 bd bd/2".
  target.slowSqueeze = (tp) => (pat) =>
    reify(tp)
      .fmap((t) => reify(pat).slow(t))
      .squeezeJoin();

  // compressTo (s, e) = compressArcTo (Arc s e) — compressArcTo is
  // Strudel's own focusSpan (already established for substruct'/ur).
  target.compressTo =
    ([from, to]) =>
    (pat) =>
      focusSpan(new TimeSpan(from, to), reify(pat));

  // densityGap = fastGap — a direct alias in real Tidal's own source.
  target.densityGap = fastGap;

  // fromMaybes = fastcat . map f where f Nothing = silence; f (Just x) = pure x
  target.fromMaybes = (xs) => fastcat(...xs.map((x) => (x === null ? silence : pure(x))));

  // slowCat = cat (== slowcat, already imported) — a real Tidal case-variant alias.
  target.slowCat = slowcat;

  // fastCat [p] = p; fastCat ps = setSteps t $ _fast (length ps) $ cat ps
  // Functionally identical timing to fastcat (fast n . cat == fastcat for n
  // patterns — the same identity already relied on for jux4/euclidOff/etc.
  // elsewhere in this file), setSteps is a step-count display hint only.
  target.fastCat = fastcat;

  // zoompat = patternify2 $ curry zoom — Strudel's own zoom is already
  // patternified via register()'s default patternify=true (verified: a
  // cycle-varying begin pattern correctly changes the zoomed window per
  // cycle), so this is a direct alias, not a wrapper.
  target.zoompat = zoom;

  // repeatCycles = patternify _repeatCycles; _repeatCycles n p = cat (replicate n p)
  // — identical body to fastRepeatCycles, just under Tidal's newer/
  // alternate name. Known simplification: n taken as a scalar, not
  // patternified (matches fastRepeatCycles' own signature).
  target.repeatCycles = target.fastRepeatCycles;

  // Not part of Sound.Tidal.UI at all — these are Strudel-native browser
  // visualizations (packages/draw/*.mjs, packages/webaudio/{scope,spectrum}.mjs),
  // reachable in Strudel-JS only via method chaining (`pat.punchcard()`).
  // Tidal-Haskell syntax has no method-call sugar, only prefix application,
  // so without an explicit wrapper here `punchcard $ pat` has nothing bound
  // to call. Covers the reference docs' full "visualization" category except
  // `color`/`colour`/`label`/`drawLine`/`slider`: the first three are
  // registerControl()/@strudel/core exports, already merged into global
  // scope by evalScope() the same way `speed`/`gain`/etc. are, so they need
  // no Tidal-specific wrapper; `slider` is AST-transpiler magic
  // (packages/transpiler/plugin-widgets.mjs, rewrites `slider(...)` calls
  // via Acorn node offsets) that hs2js's tree-sitter path can't produce —
  // already documented, deliberately out of scope for this phase.
  //
  // NOT bound, same reason as `slider`: the `_`-prefixed inline-widget
  // variants (`_pianoroll`/`_punchcard`/`_spiral`/`_scope`/`_pitchwheel`/
  // `_spectrum`, packages/codemirror/widget.mjs, registerWidget()). Despite
  // the leading underscore looking like Tidal's own "raw/non-patternified"
  // convention (e.g. _fast vs fast), these are an unrelated mechanism: an
  // inline canvas rendered below the call, positioned via the same Acorn
  // node.arguments[0].start/end offsets as `slider` (plugin-widgets.mjs's
  // widgetTranspilerPlugin). The plain (non-`_`) names bound below give the
  // full-viewport background overlay instead — same visualization, just
  // not positioned inline — which is what Sound.Tidal-shaped code actually
  // gets today.
  // Duck-typed on whatever the host app has already loaded onto
  // Pattern.prototype (true for the real website, which imports both
  // @strudel/draw and @strudel/webaudio unconditionally) — calling these
  // before that package is loaded throws a plain "not a function", same as
  // any other Strudel method used before its package is registered.
  target.punchcard = (pat) => pat.punchcard();
  target.wordfall = (pat) => pat.wordfall();
  target.pianoroll = (pat) => pat.pianoroll();
  target.spiral = (pat) => pat.spiral();
  target.pitchwheel = (pat) => pat.pitchwheel();
  target.log = (pat) => pat.log();
  target.logValues = (pat) => pat.logValues();
  target.fscope = (pat) => pat.fscope();
  target.tscope = (pat) => pat.tscope();
  target.scope = (pat) => pat.scope();
  target.spectrum = (pat) => pat.spectrum();

  return target;
}

// registerParams(target): binds the Sound.Tidal.Params names that Strudel
// doesn't already export under a matching name. This is the "generator"
// described in COVERAGE.md, run once by hand rather than as a build step:
// scraped every `name = pF/pI/pS/pB/pR/pN/pX "key"` one-liner out of real
// Tidal's tidal-core/src/Sound/Tidal/Params.hs (197 found), skipped the
// ~5 auto-generated variant families per parameter (*Take/*Count/*CountTo/
// *bus/*recv — a state-cycling/OSC-control-bus system, not relevant
// without external OSC hardware, same call as the Core module's OSC-bus
// gaps), and diffed the remaining 197 base names against
// `@strudel/core`'s actual exports — 121 already present (Strudel already
// implements the parameters Tidal patterns actually use day to day:
// speed, gain, pan, cutoff, crush, legato, orbit, vowel, ...), 76 missing.
// Every one of the 76 is a niche MIDI/OSC-hardware-controller name
// (button0-15, slider0-15, a stereo "left/right channel" drum-machine
// parameter set for lagogo/lclap/.../sagogo/sclap/..., glissando
// from/to/toArg, portamento, rate) — genuinely low-value without
// external MIDI/OSC gear plugged in, but cheap and mechanical to bind
// correctly now that the list is known, so all 76 are included here
// rather than left as an open gap.
// Reuses Strudel's own createParam() (the exact JS equivalent of Tidal's
// pF/pI/pS/etc.: wraps a raw value into a one-key {name: value} object so
// it can be merged via `#`/.set()) — not a reimplementation.
// Format: a bare string when the exported name matches the internal
// ValueMap key; a [name, key] pair for the one case where they differ
// (nrpnv = pI "val" — the function is named nrpnv but sets the "val" key).
const missingParams = [
  'array',
  'button0',
  'button1',
  'button10',
  'button11',
  'button12',
  'button13',
  'button14',
  'button15',
  'button2',
  'button3',
  'button4',
  'button5',
  'button6',
  'button7',
  'button8',
  'button9',
  'clhatdecay',
  'cutoffegint',
  'from',
  'hatgrain',
  'lagogo',
  'lclap',
  'lclaves',
  'lclhat',
  'lcrash',
  'lfocutoffint',
  'lfodelay',
  'lfoint',
  'lfopitchint',
  'lfoshape',
  'lfosync',
  'lhitom',
  'lkick',
  'llotom',
  'lophat',
  'lsnare',
  'metatune',
  'modwheel',
  ['nrpnv', 'val'],
  'ophatdecay',
  'pitch1',
  'pitch2',
  'pitch3',
  'portamento',
  'rate',
  'sagogo',
  'sclap',
  'sclaves',
  'scrash',
  'slider0',
  'slider1',
  'slider10',
  'slider11',
  'slider12',
  'slider13',
  'slider14',
  'slider15',
  'slider2',
  'slider3',
  'slider4',
  'slider5',
  'slider6',
  'slider7',
  'slider8',
  'slider9',
  'stutterdepth',
  'stuttertime',
  'timescale',
  'timescalewin',
  'to',
  'toArg',
  'tomdecay',
  'tremolorate',
  'vcfegint',
  'vcoegint',
];

export function registerParams(target) {
  for (const entry of missingParams) {
    const [name, key] = Array.isArray(entry) ? entry : [entry, entry];
    target[name] = createParam(key);
  }
  return target;
}

export async function initTidal() {
  // TODO: implement this in regular land
  registerOrbits(window);
  registerStdlib(window);
  registerParams(window);
  return loadParser();
}

// offset is expected to be passed in from transpiler
/* 
1. acorn parses JS to find location of tidal call
2. haskell-tree-sitter calls "string" function with node (including location)
3. m function sets locations for individual mini notation atom

so the location for a mini notation atom is:

js offset + hs offset + atom offset
*/
export function tidal(code, offset = 0) {
  if (Array.isArray(code)) {
    code = code.join('');
  }
  return evaluate(code, window, {
    ...ops,
    string: (node) => {
      // parses strings as mini notation and passes location
      const str = node.text.slice(1, -1);
      const col = node.startIndex + offset;
      return m(str, col);
    },
  });
}
