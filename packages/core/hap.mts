/*
hap.mts - <short description TODO>
Copyright (C) 2022 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/core/hap.mts>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/
import Fraction from 'fraction.js';
import newFraction from './fraction.mjs';
import TimeSpan from './timespan.mts';
import { stringifyValues } from './util.mts';
import fractionUtils from './internal/fractionUtils.mts';

/** 
 * Event class, representing a value active during the timespan
 * 'part'. This might be a fragment of an event, in which case the
 * timespan will be smaller than the 'whole' timespan, otherwise the
 * two timespans will be the same. The 'part' must never extend outside of the
 * 'whole'. If the event represents a continuously changing value
 * then the whole will be returned as None, in which case the given
 * value will have been sampled from the point halfway between the
 * start and end of the 'part' timespan.
 * The context is to store metadata, including a list of source code locations causing the event.
 *
 * The word 'Event' is more or less a reserved word in javascript, hence this
 * class is named called 'Hap'.
 * @class
 */
export class Hap {
  whole: TimeSpan | undefined;
  part: TimeSpan;
  value: any;
  context: { type?: string, processParts?: any, locations?: any, tags?: any };
  stateful: boolean;
  constructor(whole: TimeSpan | undefined, part: TimeSpan, value: any, context: { type?: string, processParts?: any, locations?: any, tags?: any } = {}, stateful = false) {
    this.whole = whole;
    this.part = part;
    this.value = value;
    /**
     * @type {{type:string,processParts:any}} context 
     */
    this.context = context;
    this.stateful = stateful;
    if (stateful) {
      console.assert(typeof this.value === 'function', 'Stateful values must be functions');
    }
  }

  get duration() {
    let duration;
    if (typeof this.value?.duration === 'number') {
      duration = newFraction(this.value.duration);
    } else {
      duration = this.whole?.end?.sub(this.whole.begin);
    }
    if (typeof this.value?.clip === 'number') {
      return duration?.mul(this.value.clip);
    }
    return duration;
  }

  get endClipped() {
    return this.whole!.begin.add(this.duration!);
  }

  isActive(currentTime: Fraction) {
    return this.whole!.begin <= currentTime && this.endClipped! >= currentTime;
  }

  isInPast(currentTime: Fraction) {
    return currentTime > this.endClipped!;
  }
  isInNearPast(margin: Fraction, currentTime: Fraction) {
    return currentTime.valueOf() - margin.valueOf() <= this.endClipped!.valueOf();
  }

  isInFuture(currentTime: Fraction) {
    return currentTime.valueOf() < this.whole!.begin.valueOf();
  }
  isInNearFuture(margin: Fraction, currentTime: Fraction) {
    return currentTime.valueOf() < this.whole!.begin.valueOf() && currentTime.valueOf() > this.whole!.begin.valueOf() - margin.valueOf();
  }
  isWithinTime(min: Fraction, max: Fraction) {
    return this.whole!.begin.valueOf() <= max.valueOf() && this.endClipped!.valueOf() >= min.valueOf();
  }

  wholeOrPart() {
    return this.whole ? this.whole : this.part;
  }

  withSpan(func: (arg0: TimeSpan) => TimeSpan) {
    // Returns a new hap with the function f applies to the hap timespan.
    const whole = this.whole ? func(this.whole) : undefined;
    return new Hap(whole, func(this.part), this.value, this.context);
  }

  withValue(func: (arg0: number | boolean | Fraction | ((_: any) => any)) => number | boolean | Fraction | ((_: any) => any)) {
    // Returns a new hap with the function f applies to the hap value.
    return new Hap(this.whole, this.part, func(this.value), this.context);
  }

  hasOnset() {
    // Test whether the hap contains the onset, i.e that
    // the beginning of the part is the same as that of the whole timespan."""
    return this.whole != undefined && this.whole.begin.equals(this.part.begin);
  }

  hasTag(tag: any) {
    return this.context.tags?.includes(tag);
  }

  resolveState(state: any) {
    if (this.stateful && this.hasOnset()) {
      console.log('stateful');
      const func = this.value as ((_: any) => any);
      const [newState, newValue] = func(state);
      return [newState, new Hap(this.whole, this.part, newValue, this.context, false)];
    }
    return [state, this];
  }

  spanEquals(other: Hap) {
    return (this.whole == undefined && other.whole == undefined) || this.whole!.equals(other.whole!);
  }

  equals(other: Hap) {
    return (
      this.spanEquals(other) &&
      this.part.equals(other.part) &&
      // TODO would == be better ??
      this.value === other.value
    );
  }

  show(compact = false) {
    const value =
      typeof this.value === 'object'
        ? compact
          ? JSON.stringify(this.value).slice(1, -1).replaceAll('"', '').replaceAll(',', ' ')
          : JSON.stringify(this.value)
        : this.value;
    var spans = '';
    if (this.whole == undefined) {
      spans = '~' + this.part.show;
    } else {
      var is_whole = this.whole.begin.equals(this.part.begin) && this.whole.end.equals(this.part.end);
      if (!this.whole.begin.equals(this.part.begin)) {
        spans = fractionUtils.show(this.whole.begin) + ' ⇜ ';
      }
      if (!is_whole) {
        spans += '(';
      }
      spans += this.part.show();
      if (!is_whole) {
        spans += ')';
      }
      if (!this.whole.end.equals(this.part.end)) {
        spans += ' ⇝ ' + fractionUtils.show(this.whole.end);
      }
    }
    return '[ ' + spans + ' | ' + value + ' ]';
  }

  showWhole(compact = false) {
    return `${this.whole == undefined ? '~' : this.whole.show()}: ${stringifyValues(this.value, compact)}`;
  }

  combineContext(b: { context: { locations?: any; }; }) {
    const a = this;
    return { ...a.context, ...b.context, locations: (a.context.locations || []).concat(b.context.locations || []) };
  }

  setContext(context: { locations?: any } | undefined) {
    return new Hap(this.whole, this.part, this.value, context);
  }

  withContext(f: (arg0: {}) => {} | undefined) {
    return new Hap(this.whole, this.part, this.value, f(this.context));
  }

  ensureObjectValue() {
    /* if (isNote(hap.value)) {
      // supports primitive hap values that look like notes
      hap.value = { note: hap.value };
    } */
    if (typeof this.value !== 'object') {
      throw new Error(
        `expected hap.value to be an object, but got "${this.value}". Hint: append .note() or .s() to the end`,
      );
    }
  }
}

export default Hap;
