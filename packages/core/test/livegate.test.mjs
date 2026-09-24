/*
livegate.test.mjs - tests for live-gated masks and controls (e.g. gamepad inputs)
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/core/test/livegate.test.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.  See the GNU Affero General Public License for more details.  If not, see <https://www.gnu.org/licenses/>.
*/

import { describe, it, expect } from 'vitest';
import { sequence, pure } from '../pattern.mjs';
import { signal } from '../signal.mjs';
import '../controls.mjs';
import { getTrigger } from '../repl.mjs';

// simulates a live input (like a gamepad button or axis): a signal whose haps
// are marked as live, so they resample external state instead of cycle time
const liveInput = (state, key = 'on') =>
  signal(() => state[key]).withContext((context) => ({ ...context, live: true }));

const flushMicrotasks = () => new Promise((r) => globalThis.setTimeout(r, 0));

describe('mask() with live inputs', () => {
  it('keeps all haps and attaches a liveGate context', () => {
    const state = { on: 0 };
    const haps = sequence('a', 'b', 'c').mask(liveInput(state)).firstCycle(true);
    expect(haps).toHaveLength(3);
    haps.forEach((hap) => expect(typeof hap.context.liveGate).toBe('function'));
  });
  it('still filters at query time for normal patterns', () => {
    const haps = sequence('a', 'b', 'c', 'd')
      .mask(sequence(1, 0, 1, 0))
      .firstCycle(true);
    expect(haps.map((h) => h.value)).toEqual(['a', 'c']);
  });
  it('also live-gates struct', () => {
    const state = { on: 0 };
    const haps = sequence('a', 'b').struct(liveInput(state)).firstCycle(true);
    expect(haps).toHaveLength(2);
    haps.forEach((hap) => expect(typeof hap.context.liveGate).toBe('function'));
  });
  it('combines multiple live gates with AND', () => {
    const a = { on: 1 };
    const b = { on: 0 };
    const hap = sequence('a').mask(liveInput(a)).mask(liveInput(b)).firstCycle(true)[0];
    expect(hap.context.liveGate()).toBe(false);
    b.on = 1;
    expect(hap.context.liveGate()).toBe(true);
    a.on = 0;
    expect(hap.context.liveGate()).toBe(false);
  });
});

describe('controls with live inputs', () => {
  it('marks haps for trigger-time resampling', () => {
    const state = { x: 0.5 };
    const haps = pure({ s: 'bd' }).lpf(liveInput(state, 'x')).firstCycle(true);
    expect(haps).toHaveLength(1);
    expect(haps[0].value.cutoff).toBe(0.5);
    expect(haps[0].context.liveControls).toHaveLength(1);
  });
  it('leaves normal control values untouched', () => {
    const haps = pure({ s: 'bd' }).lpf(500).firstCycle(true);
    expect(haps[0].value.cutoff).toBe(500);
    expect(haps[0].context.liveControls).toBeUndefined();
  });
});

describe('getTrigger() live handling', () => {
  const makeTrigger = (overrides = {}) => {
    const calls = { outputs: [], timers: [], intervals: [] };
    const env = {
      now: 0,
      getTime: () => env.now,
      defaultOutput: async (...args) => calls.outputs.push(args),
      setTimeout: (fn, ms) => calls.timers.push([fn, ms]),
      setInterval: (fn) => calls.intervals.push(fn) && calls.intervals.length,
      clearInterval: () => {},
      ...overrides,
    };
    const trigger = getTrigger(env);
    const tick = () => calls.intervals.forEach((fn) => fn());
    return { calls, env, trigger, tick };
  };

  it('defers output and picks up a press after scheduling', async () => {
    const state = { on: 0 };
    const hap = sequence('a').mask(liveInput(state)).firstCycle(true)[0];
    const { calls, trigger } = makeTrigger();
    await trigger(hap, 0.1, 0.5, 1, 0.1);
    expect(calls.outputs).toHaveLength(0); // deferred
    expect(calls.timers).toHaveLength(1);
    state.on = 1; // pressed after the hap was scheduled
    calls.timers.forEach(([fn]) => fn());
    await flushMicrotasks();
    expect(calls.outputs).toHaveLength(1);
  });

  it('skips output when the gate is off at fire time', async () => {
    const state = { on: 0 };
    const hap = sequence('a').mask(liveInput(state)).firstCycle(true)[0];
    const { calls, trigger } = makeTrigger();
    await trigger(hap, 0.1, 0.5, 1, 0.1);
    calls.timers.forEach(([fn]) => fn());
    await flushMicrotasks();
    expect(calls.outputs).toHaveLength(0);
  });

  it('fires mid-span when the gate opens between onsets', async () => {
    const state = { on: 0 };
    const hap = sequence('a').mask(liveInput(state)).firstCycle(true)[0];
    const { calls, env, trigger, tick } = makeTrigger();
    await trigger(hap, 0.4, 0.5, 1, 0.5); // hap covers t=0.5..1.0, now=0
    calls.timers.forEach(([fn]) => fn()); // gate still closed at onset check
    await flushMicrotasks();
    expect(calls.outputs).toHaveLength(0);
    state.on = 1; // pressed mid-span
    env.now = 0.6;
    tick();
    await flushMicrotasks();
    expect(calls.outputs).toHaveLength(1);
    const [, , dur, , t] = calls.outputs[0];
    expect(t).toBe(0.6); // fired right when pressed
    expect(dur).toBeCloseTo(0.4); // plays only the remaining span
  });

  it('does not fire haps whose span already ended', async () => {
    const state = { on: 0 };
    const hap = sequence('a').mask(liveInput(state)).firstCycle(true)[0];
    const { calls, env, trigger, tick } = makeTrigger();
    await trigger(hap, 0, 0.5, 1, 0); // hap covers t=0..0.5
    calls.timers.forEach(([fn]) => fn());
    await flushMicrotasks();
    env.now = 0.7; // span over
    state.on = 1;
    tick();
    await flushMicrotasks();
    expect(calls.outputs).toHaveLength(0);
  });

  it('cuts a sounding hap immediately when the gate closes', async () => {
    const state = { on: 1 };
    const hap = sequence('a').mask(liveInput(state)).firstCycle(true)[0];
    const stopped = [];
    const ramps = [];
    const fakeHandle = {
      node: {
        gain: {
          value: 1,
          setValueAtTime: () => {},
          linearRampToValueAtTime: (v, t) => ramps.push([v, t]),
        },
      },
      stop: (t) => stopped.push(t),
    };
    const { calls, env, trigger, tick } = makeTrigger({ defaultOutput: async () => fakeHandle });
    await trigger(hap, 0, 0.5, 1, 0); // onset already due
    calls.timers.forEach(([fn]) => fn());
    await flushMicrotasks();
    state.on = 0; // released while sounding
    env.now = 0.2;
    tick();
    await flushMicrotasks();
    expect(stopped).toHaveLength(1);
    expect(ramps).toEqual([[0, expect.closeTo(0.22, 5)]]);
  });

  it('resamples live control values at fire time', async () => {
    const state = { x: 0.1 };
    const hap = pure({ s: 'bd' }).lpf(liveInput(state, 'x')).firstCycle(true)[0];
    const { calls, trigger } = makeTrigger();
    await trigger(hap, 0.1, 0.5, 1, 0.1);
    state.x = 0.9; // axis moved after scheduling
    calls.timers.forEach(([fn]) => fn());
    await flushMicrotasks();
    expect(calls.outputs).toHaveLength(1);
    expect(calls.outputs[0][0].value.cutoff).toBe(0.9);
  });

  it('keeps pushing live control values into the sounding note', async () => {
    const state = { x: 0.1 };
    const hap = pure({ s: 'bd' }).lpf(liveInput(state, 'x')).firstCycle(true)[0];
    const controlCalls = [];
    const outputs = [];
    const fakeHandle = { setControl: (k, v) => controlCalls.push([k, v]) };
    const { calls, env, trigger, tick } = makeTrigger({
      defaultOutput: async (...args) => (outputs.push(args), fakeHandle),
    });
    await trigger(hap, 0, 0.5, 1, 0); // span t=0..0.5
    calls.timers.forEach(([fn]) => fn()); // fire at onset
    await flushMicrotasks();
    expect(outputs).toHaveLength(1);
    state.x = 0.7; // axis moved while the note is sounding
    env.now = 0.1;
    tick();
    await flushMicrotasks();
    expect(controlCalls).toEqual([['cutoff', 0.7]]);
  });

  it('does not fire after the scheduler stopped', async () => {
    const state = { on: 1 };
    const hap = sequence('a').mask(liveInput(state)).firstCycle(true)[0];
    let running = true;
    const { calls, trigger } = makeTrigger({ isRunning: () => running });
    await trigger(hap, 0.1, 0.5, 1, 0.1);
    running = false; // stopped between scheduling and fire time
    calls.timers.forEach(([fn]) => fn());
    await flushMicrotasks();
    expect(calls.outputs).toHaveLength(0);
  });

  it('triggers non-live haps immediately as before', async () => {
    const hap = sequence('a').firstCycle(true)[0];
    const { calls, trigger } = makeTrigger();
    await trigger(hap, 0.1, 0.5, 1, 0.1);
    expect(calls.outputs).toHaveLength(1);
    expect(calls.timers).toHaveLength(0);
    expect(calls.intervals).toHaveLength(0);
  });
});
