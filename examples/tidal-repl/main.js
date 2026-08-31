import { run, parse, loadParser } from 'hs2js';
import { initStrudel, reify, samples, stack } from '@strudel/web';
import { registerOrbits, registerStdlib, registerParams } from '@strudel/tidal';

// Bind the full Tidal stdlib (Sound.Tidal.UI, 119/119) and Params base
// names (197/197) onto window — but only AFTER initStrudel()'s own async
// scope-merging (defaultPrebake()'s evalScope(), which pulls in
// @strudel/core/mini/tonal/edo's own exports) has actually finished, not
// before. This ordering is required, not cosmetic: some Strudel exports
// share a name with a Tidal function but differ semantically (e.g.
// Strudel's own `choose` is variadic — choose(1,2,3) — while Tidal's
// takes a single list — choose [1,2,3]). Binding ours first and letting
// initStrudel()'s async merge finish afterward means Strudel's version
// silently overwrites ours — e.g. stripe's randArcs would get the *whole*
// [1,2,3] array back from choose([1,2,3]) instead of a single picked
// element.
const strudelReady = initStrudel({
  prebake: () => samples('github:tidalcycles/dirt-samples'),
}).then(() => {
  registerOrbits(window);
  registerStdlib(window);
  registerParams(window);
});

const ready = Promise.all([loadParser(), strudelReady]);

const textarea = document.getElementById('code');
if (window.location.hash) {
  textarea.value = atob(window.location.hash.slice(1));
} else {
  textarea.value = 'd1 $ s "jvbass(3,8)"';
}
textarea.addEventListener('input', (e) => {
  window.location.hash = btoa(e.target.value);
  update();
});
update();

function getInfixOperators() {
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
  // `t ~> p` shifts p later by t, not the other way round
  ops['~>'] = (l, r) => reify(r).late(reify(l));
  ops['<~'] = (l, r) => reify(r).early(reify(l));
  ops['<$>'] = (l, r) => reify(r).fmap(l).outerJoin(); // is this right?
  return ops;
}
const ops = getInfixOperators();

async function update() {
  let result, tree;
  await ready;
  try {
    tree = parse(textarea.value);
  } catch (err) {
    console.warn('parse error');
    console.error(err);
  }
  console.log('parsed tree');
  console.log(tree.rootNode.toString());
  try {
    let patterns = {};
    window.p = (name, pattern) => {
      patterns[name] = pattern;
    };
    window.d1 = (pat) => window.p(1, pat);
    window.d2 = (pat) => window.p(2, pat);
    window.d3 = (pat) => window.p(3, pat);
    // `rot` used to be aliased to `late` here as a crude stand-in before a
    // real Tidal `rot` (value-rotation, not time-shifting) existed —
    // registerStdlib() above now provides the real one, so this no longer
    // needs to shadow it.
    result = run(tree.rootNode, window, ops);
    if (Object.values(patterns).length) {
      stack(...Object.values(patterns)).play();
    }
  } catch (err) {
    console.warn('eval error');
    console.error(err);
    result = 'ERROR: ' + err.message;
  }
  document.getElementById('result').innerHTML = 'Result: ' + result;
}
