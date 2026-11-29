/*
util.mts - <short description TODO>
Copyright (C) 2022 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/core/util.mts>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import Hap from './hap.mts';
import { logger } from './logger.mjs';

// returns true if the given string is a note
export const isNoteWithOctave = (name: string) => /^[a-gA-G][#bsf]*[0-9]*$/.test(name);
export const isNote = (name: string) => /^[a-gA-G][#bsf]*-?[0-9]*$/.test(name);
export const tokenizeNote = (note: string): [] | [string, string, number | undefined] => {
  if (typeof note !== 'string') {
    return [];
  }
  const [pc, acc = '', oct] = note.match(/^([a-gA-G])([#bsf]*)(-?[0-9]*)$/)?.slice(1) || [];
  if (!pc) {
    return [];
  }
  return [pc, acc, oct ? Number(oct) : undefined];
};

const chromas: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const accs: Record<string, number> = { '#': 1, b: -1, s: 1, f: -1 };

export const getAccidentalsOffset = (accidentals: string | undefined) => {
  return accidentals?.split('').reduce((o, char) => o + accs[char], 0) || 0;
};

// turns the given note into its midi number representation
export const noteToMidi = (note: string, defaultOctave = 3) => {
  const [pc, acc, oct = defaultOctave] = tokenizeNote(note);
  if (!pc) {
    throw new Error('not a note: "' + note + '"');
  }
  const chroma = chromas[pc.toLowerCase()];
  const offset = getAccidentalsOffset(acc);
  return (Number(oct) + 1) * 12 + chroma + offset;
};
export const midiToFreq = (n: number) => {
  return Math.pow(2, (n - 69) / 12) * 440;
};

export const freqToMidi = (freq: number) => {
  return (12 * Math.log(freq / 440)) / Math.LN2 + 69;
};

export const valueToMidi = (value: { freq: number | undefined, note: string | number | undefined }, fallbackValue: number | undefined) => {
  if (typeof value !== 'object') {
    throw new Error('valueToMidi: expected object value');
  }
  let { freq, note } = value;
  if (typeof freq === 'number') {
    return freqToMidi(freq);
  }
  if (typeof note === 'string') {
    return noteToMidi(note);
  }
  if (typeof note === 'number') {
    return note;
  }
  if (!fallbackValue) {
    throw new Error('valueToMidi: expected freq or note to be set');
  }
  return fallbackValue;
};

// used to schedule external event like midi and osc out
export const getEventOffsetMs = (targetTimeSeconds: number, currentTimeSeconds: number) => {
  return (targetTimeSeconds - currentTimeSeconds) * 1000;
};

const pcs = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
/**
 * converts midi values into notes
 * @param {number} n
 * @deprecated only used in workshop (first-notes)
 * @noAutocomplete
 * @returns {string}
 */
export const midi2note = (n: number) => {
  const oct = Math.floor(n / 12) - 1;
  const pc = pcs[n % 12];
  return pc + oct;
};

// modulo that works with negative numbers e.g. _mod(-1, 3) = 2. Works on numbers (rather than patterns of numbers, as @mod@ from pattern.mjs does)
export const _mod = (n: number, m: number) => ((n % m) + m) % m;

// average numbers in an array
export const averageArray = (arr: number[]) => arr.reduce((a: number, b: number) => a + b) / arr.length;

export function nanFallback(value: any, fallback = 0) {
  if (isNaN(Number(value))) {
    logger(`"${value}" is not a number, falling back to ${fallback}`, 'warning');
    return fallback;
  }
  return value;
}
// round to nearest int, negative numbers will output a subtracted index
export const getSoundIndex = (n: number | undefined, numSounds: number) => {
  return _mod(Math.round(nanFallback(n ?? 0, 0)), numSounds);
};

export const getPlayableNoteValue = (hap: Hap) => {
  let { value, context } = hap as unknown as { value: any, context: { type: string } };
  let note = value;
  if (typeof note === 'object' && !Array.isArray(note)) {
    note = note.note || note.n || note.value;
    if (note === undefined) {
      throw new Error(`cannot find a playable note for ${JSON.stringify(value)}`);
    }
  }
  // if value is number => interpret as midi number as long as its not marked as frequency
  if (typeof note === 'number' && context.type !== 'frequency') {
    note = midiToFreq(hap.value);
  } else if (typeof note === 'number' && context.type === 'frequency') {
    note = hap.value; // legacy workaround.. will be removed in the future
  } else if (typeof note !== 'string' || !isNote(note)) {
    throw new Error('not a note: ' + JSON.stringify(note));
  }
  return note;
};

/**
 * Given a hap, returns the frequency of the note or freq, if defined
 *
 * Given a note, returns the frequency of that note
 * `getFreq('c3')`
 *
 * Given a midi note number, returns the frequency of that midi note
 * `getFreq('c3')`
 *
 * @name getFrequency
 * @tags pitch
 * @synonyms getFreq
 * @param {Hap | note | number} hap input
 * @returns {number}
 * @example
 * i("4 8 9 10 - - 5 7 9 11 - -").tune("tranh3")
 * .mul(getFreq('c3'))
 * .freq().clip(.5).room(1)
 */
export const getFrequency = (hap: Hap | number): number => {
  let { value, context } =
    typeof hap == 'object'
      ? hap
      : // default: interpret value as midi note.
      { value: hap, context: { type: 'note' } };
  // if value is number => interpret as midi number as long as its not marked as frequency
  if (typeof value === 'object') {
    if (value.freq) {
      return value.freq;
    }
    return getFreq(value.note ?? value.n ?? value.value);
  }
  if (typeof value === 'number' && context.type !== 'frequency') {
    value = midiToFreq(value);
  } else if (typeof value === 'string' && isNote(value)) {
    value = midiToFreq(noteToMidi(value));
  } else if (typeof value !== 'number') {
    throw new Error('not a note or frequency: ' + value);
  }
  return value;
};

export const getFreq = (hap: Hap | number) => getFrequency(hap);

/**
 * rotate array by n steps (to the left)
 * @template T
 * @param {T[]} arr
 * @param {number} n
 * @returns {T[]}
 */
export const rotate = <T,>(arr: T[], n: number): T[] => arr.slice(n).concat(arr.slice(0, n));

export const pipe = (...funcs: ((...args: any[]) => any)[]): (...args: any[]) => any => {
  return funcs.reduce(
    (f, g) =>
      (...args) =>
        f(g(...args)),
    (x) => x,
  );
};

export const compose = (...funcs: ((...args: any[]) => any)[]) => pipe(...funcs.reverse());

// Removes 'None' values from given list
export const removeUndefineds = <T,>(xs: (T | undefined)[]) => xs.filter((x) => x != undefined);

// flattens by one level
export const flatten = <T,>(arr: T[][]) => ([] as T[]).concat(...arr);

export const id = <T,>(a: T) => a;
export const constant = <T, S>(a: T, b: S) => a;

export const listRange = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => i + min);

export function curry(func: (...args: any[]) => any, overload: (partial: (...args: any[]) => any, args: any[]) => void, arity = func.length): (...args: any[]) => any {
  const fn = function curried(this: any, ...args: any[]): any {
    if (args.length >= arity) {
      return func.apply(this, args);
    } else {
      const partial = function (this: any, ...args2: any[]) {
        return curried.apply(this, args.concat(args2));
      };
      if (overload) {
        overload(partial, args);
      }
      return partial;
    }
  };
  if (overload) {
    // overload function without args... needed for chordBass.transpose(2)
    overload(fn, []);
  }
  return fn;
}

export function parseNumeral(numOrString: number | string) {
  const asNumber = Number(numOrString);
  if (!isNaN(asNumber)) {
    return asNumber;
  }
  if (isNote(numOrString as string)) {
    return noteToMidi(numOrString as string);
  }
  throw new Error(`cannot parse as numeral: "${numOrString}"`);
}

export function mapArgs<T>(fn: (...args: T[]) => any, mapFn: ((_: T) => T)) {
  return (...args: T[]) => fn(...args.map(mapFn));
}

export function numeralArgs(fn: (...args: (string | number)[]) => any) {
  return mapArgs(fn, parseNumeral);
}

export function parseFractional(numOrString: number | string) {
  const asNumber = Number(numOrString);
  if (!isNaN(asNumber)) {
    return asNumber;
  }
  const specialValue = {
    pi: Math.PI,
    w: 1,
    h: 0.5,
    q: 0.25,
    e: 0.125,
    s: 0.0625,
    t: 1 / 3,
    f: 0.2,
    x: 1 / 6,
  }[numOrString];
  if (typeof specialValue !== 'undefined') {
    return specialValue;
  }
  throw new Error(`cannot parse as fractional: "${numOrString}"`);
}

export const fractionalArgs = (fn: (...args: number[]) => any) => mapArgs(fn, parseFractional);

/** Splits an array an an index
 * @template T
 * @param {number} index
 * @param {T[]} value
 * @returns {T[][]}
 */
export const splitAt = function <T>(index: number, value: T[]) {
  return [value.slice(0, index), value.slice(index)];
};

/**
 * Uses the function f to combine the arrays xs, ys element-wise
 * @template X,Y,O
 * @param {function(X,Y):O} f
 * @param {X[]} xs
 * @param {Y[]} ys
 * @returns {O[]}
 */
export const zipWith = <X, Y, O>(f: (x: X, y: Y) => O, xs: X[], ys: Y[]) => xs.map((n, i) => f(n, ys[i]));

export const pairs = function (xs: any[]) {
  const result = [];
  for (let i = 0; i < xs.length - 1; ++i) {
    result.push([xs[i], xs[i + 1]]);
  }
  return result;
};

export const clamp = (num: number, min: number, max: number) => Math.min(Math.max(num, min), max);

/* solmization, not used yet */
const solfeggio = ['Do', 'Reb', 'Re', 'Mib', 'Mi', 'Fa', 'Solb', 'Sol', 'Lab', 'La', 'Sib', 'Si']; /*solffegio notes*/
const indian = [
  'Sa',
  'Re',
  'Ga',
  'Ma',
  'Pa',
  'Dha',
  'Ni',
]; /*indian musical notes,  seems like they do not use flats or sharps*/
const german = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Hb', 'H']; /*german & dutch musical notes*/
const byzantine = [
  'Ni',
  'Pab',
  'Pa',
  'Voub',
  'Vou',
  'Ga',
  'Dib',
  'Di',
  'Keb',
  'Ke',
  'Zob',
  'Zo',
]; /*byzantine musical notes*/
const japanese = [
  'I',
  'Ro',
  'Ha',
  'Ni',
  'Ho',
  'He',
  'To',
]; /*traditional japanese musical notes, seems like they do not use falts or sharps*/

const english = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export const sol2note = (n: number, notation = 'letters') => {
  const pc =
    notation === 'solfeggio'
      ? solfeggio /*check if its is any of the following*/
      : notation === 'indian'
        ? indian
        : notation === 'german'
          ? german
          : notation === 'byzantine'
            ? byzantine
            : notation === 'japanese'
              ? japanese
              : english; /*if not use standard version*/
  const note = pc[n % 12]; /*calculating the midi value to the note*/
  const oct = Math.floor(n / 12) - 1;
  return note + oct;
};

// Remove duplicates from list
export function uniq(a: any[]) {
  var seen: Record<string, boolean> = {};
  return a.filter(function (item) {
    return Object.hasOwn(seen, item) ? false : (seen[item] = true);
  });
}

// Remove duplicates from list, sorting in the process. Mutates argument!
export function uniqsort(a: any[]) {
  return a.sort().filter(function (item, pos, ary) {
    return !pos || item != ary[pos - 1];
  });
}

// rational version
export function uniqsortr(a: any[]) {
  return a
    .sort((x, y) => x.compare(y))
    .filter(function (item, pos, ary) {
      return !pos || item.ne(ary[pos - 1]);
    });
}

// code hashing helpers

export function unicodeToBase64(text: string) {
  const utf8Bytes = new TextEncoder().encode(text);
  let binaryString = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < utf8Bytes.length; i += chunkSize) {
    const chunk = utf8Bytes.subarray(i, i + chunkSize);
    binaryString += String.fromCharCode(...chunk);
  }
  return btoa(binaryString);
}

export function base64ToUnicode(base64String: string) {
  const utf8Bytes = new Uint8Array(
    atob(base64String)
      .split('')
      .map((char) => char.charCodeAt(0)),
  );
  const decodedText = new TextDecoder().decode(utf8Bytes);
  return decodedText;
}

export function code2hash(code: string) {
  return encodeURIComponent(unicodeToBase64(code));
  //return '#' + encodeURIComponent(btoa(code));
}

export function hash2code(hash: string) {
  return base64ToUnicode(decodeURIComponent(hash));
  //return atob(decodeURIComponent(codeParam || ''));
}

export function objectMap<T>(obj: any, fn: (..._: any) => any): { [k: string]: any; } {
  if (Array.isArray(obj)) {
    return obj.map(fn);
  }
  return Object.fromEntries(Object.entries(obj).map(([k, v], i) => [k, fn(v, k, i)]));
}
export function cycleToSeconds(cycle: number, cps: number) {
  return cycle / cps;
}

// utility for averaging two clocks together to account for drift
export class ClockCollator {
  offsetTime: any;
  timeAtPrevOffsetSample: any;
  prevOffsetTimes: any;
  getTargetClockTime;
  weight;
  offsetDelta;
  checkAfterTime;
  resetAfterTime;
  reset;
  constructor({
    getTargetClockTime = getUnixTimeSeconds,
    weight = 16,
    offsetDelta = 0.005,
    checkAfterTime = 2,
    resetAfterTime = 8,
  }) {
    this.offsetTime;
    this.timeAtPrevOffsetSample;
    this.prevOffsetTimes = [];
    this.getTargetClockTime = getTargetClockTime;
    this.weight = weight;
    this.offsetDelta = offsetDelta;
    this.checkAfterTime = checkAfterTime;
    this.resetAfterTime = resetAfterTime;
    this.reset = () => {
      this.prevOffsetTimes = [];
      this.offsetTime = null;
      this.timeAtPrevOffsetSample = null;
    };
  }
  calculateOffset(currentTime: number) {
    const targetClockTime = this.getTargetClockTime();
    const diffBetweenTimeSamples = targetClockTime - this.timeAtPrevOffsetSample;
    const newOffsetTime = targetClockTime - currentTime;
    // recalcuate the diff from scratch if the clock has been paused for some time.
    if (diffBetweenTimeSamples > this.resetAfterTime) {
      this.reset();
    }

    if (this.offsetTime == null) {
      this.offsetTime = newOffsetTime;
    }
    this.prevOffsetTimes.push(newOffsetTime);
    if (this.prevOffsetTimes.length > this.weight) {
      this.prevOffsetTimes.shift();
    }

    // after X time has passed, the average of the previous weight offset times is calculated and used as a stable reference
    // for calculating the timestamp
    if (this.timeAtPrevOffsetSample == null || diffBetweenTimeSamples > this.checkAfterTime) {
      this.timeAtPrevOffsetSample = targetClockTime;
      const rollingOffsetTime = averageArray(this.prevOffsetTimes);
      //when the clock offsets surpass the delta, set the new reference time
      if (Math.abs(rollingOffsetTime - this.offsetTime) > this.offsetDelta) {
        this.offsetTime = rollingOffsetTime;
      }
    }

    return this.offsetTime;
  }

  calculateTimestamp(currentTime: number, targetTime: number) {
    return this.calculateOffset(currentTime) + targetTime;
  }
}

export function getPerformanceTimeSeconds() {
  return performance.now() * 0.001;
}

function getUnixTimeSeconds() {
  return Date.now() * 0.001;
}

export const keyAlias = new Map([
  ['control', 'Control'],
  ['ctrl', 'Control'],
  ['alt', 'Alt'],
  ['shift', 'Shift'],
  ['down', 'ArrowDown'],
  ['up', 'ArrowUp'],
  ['left', 'ArrowLeft'],
  ['right', 'ArrowRight'],
]);
let keyState: Record<string, any>;

export function getCurrentKeyboardState() {
  if (keyState == null) {
    if (typeof window === 'undefined') {
      return;
    }
    keyState = {};
    // Listen for the keydown event to mark the key as pressed
    window.addEventListener('keydown', (event) => {
      keyState[event.key] = true; // Mark the key as pressed
    });

    // Listen for the keyup event to mark the key as released
    window.addEventListener('keyup', (event) => {
      keyState[event.key] = false; // Mark the key as released
    });
  }

  return { ...keyState }; // Return a shallow copy of the key state object
}

// Floating point versions, see Fraction for rational versions
// // greatest common divisor
// export const gcd = function (x, y, ...z) {
//   if (!y && z.length > 0) {
//     return gcd(x, ...z);
//   }
//   if (!y) {
//     return x;
//   }
//   return gcd(y, x % y, ...z);
// };

// // lowest common multiple
// export const lcm = function (x, y, ...z) {
//   if (z.length == 0) {
//     return (x * y) / gcd(x, y);
//   }
//   return lcm((x * y) / gcd(x, y), ...z);
// };

// Takes values -- typically derived from events, i.e. `hap`s -- and renders them
// into a readable format
export function stringifyValues(value: any, compact = false) {
  return typeof value === 'object'
    ? compact
      ? JSON.stringify(value).slice(1, -1).replaceAll('"', '').replaceAll(',', ' ')
      : JSON.stringify(value)
    : value;
}
