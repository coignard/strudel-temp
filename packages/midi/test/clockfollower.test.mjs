/*
clockfollower.test.mjs - Tests for the MIDI clock follower
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/midi/test/clockfollower.test.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { describe, expect, it } from 'vitest';
import {
  MIDI_CLOCK,
  MIDI_CONTINUE,
  MIDI_SONG_POSITION,
  MIDI_START,
  MIDI_STOP,
  MidiClockFollower,
  fitLine,
} from '../clockfollower.mjs';

const CLOCK = [MIDI_CLOCK];
const period = (bpm) => 60 / bpm / 24; // seconds per clock

// clock times of a constant tempo, starting at `start`
function steadyClocks(bpm, count, start = 0) {
  return Array.from({ length: count }, (_, k) => start + k * period(bpm));
}

// clock times of a tempo that ramps linearly from bpm0 by `rate` bpm per second, starting at 0
function rampClocks(bpm0, rate, seconds) {
  const times = [];
  // quarter notes elapsed: q(t) = bpm0 t / 60 + rate t^2 / 120; clock k is at q = k / 24
  for (let k = 0; ; k++) {
    const a = rate / 120;
    const b = bpm0 / 60;
    const c = -k / 24;
    const t = (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
    if (t > seconds) break;
    times.push(t);
  }
  return times;
}

const bpmAt = (bpm0, rate) => (t) => bpm0 + rate * t;

function follow(times, options) {
  const events = [];
  const follower = new MidiClockFollower({ ...options, onChange: (type) => events.push(type) });
  times.forEach((t) => follower.feed(CLOCK, t));
  return { follower, events };
}

// deterministic uniform noise in [-1, 1)
function noise(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return (s / 4294967296) * 2 - 1;
  };
}

describe('fitLine', () => {
  it('recovers slope and intercept of exact samples', () => {
    const fit = fitLine([0, 1, 2, 3].map((n) => ({ t: 10 + n * 0.5, n: n + 7 })));
    expect(fit.t0).toBe(10);
    expect(fit.b).toBeCloseTo(2, 9);
    expect(fit.a).toBeCloseTo(7, 9);
  });
  it('is null when all samples share a time', () => {
    expect(
      fitLine([
        { t: 1, n: 0 },
        { t: 1, n: 1 },
      ]),
    ).toBe(null);
  });
});

describe('MidiClockFollower', () => {
  it('locks on the second clock', () => {
    const follower = new MidiClockFollower();
    expect(follower.isRunning(0)).toBe(false);
    follower.feed(CLOCK, 1);
    expect(follower.isRunning(1)).toBe(false);
    follower.feed(CLOCK, 1 + period(120));
    expect(follower.isRunning(1.1)).toBe(true);
  });

  it('measures a steady clock exactly and maps both ways', () => {
    const times = steadyClocks(120, 48, 1);
    const { follower, events } = follow(times);
    expect(follower.isRunning(2)).toBe(true);
    expect(events).toEqual(['lock']);
    expect(follower.bpm).toBeCloseTo(120, 9);
    expect(follower.cps).toBeCloseTo(0.5, 9);
    // 47 clocks in: 47/96 of a bar
    expect(follower.position).toBeCloseTo(47 / 96, 12);
    expect(follower.cycleAt(times.at(-1))).toBeCloseTo(47 / 96, 9);
    // two seconds after the first clock, 96 clocks = one cycle have passed
    expect(follower.cycleAt(3)).toBeCloseTo(1, 9);
    expect(follower.timeAt(1)).toBeCloseTo(3, 9);
    expect(follower.timeAt(follower.cycleAt(2.345))).toBeCloseTo(2.345, 9);
  });

  it('follows a tempo ramp with the lag of half a window', () => {
    const rate = 3; // 100 -> 160 bpm over 20s
    const times = rampClocks(100, rate, 20);
    const follower = new MidiClockFollower();
    const truth = bpmAt(100, rate);
    const checks = [];
    times.forEach((t) => {
      follower.feed(CLOCK, t);
      if (follower.fit && [5, 10, 15, 20].some((c) => Math.abs(t - c) < period(truth(t)) / 2)) {
        checks.push([t, follower.bpm, truth(t)]);
      }
    });
    expect(checks.length).toBeGreaterThanOrEqual(3);
    checks.forEach(([, measured, expected]) => {
      // the fit sits at the middle of the window: ~0.25s behind, 0.75 bpm, and never ahead
      expect(measured).toBeLessThan(expected);
      expect(measured).toBeGreaterThan(expected * 0.985);
    });
    expect(follower.bpm).toBeGreaterThan(157);
    // position stays right despite the lag: clock k is at k/96 cycles
    const k = times.length - 1;
    expect(Math.abs(follower.cycleAt(times.at(-1)) - k / 96) * 96).toBeLessThan(0.2);
  });

  it('is stable against timestamp jitter', () => {
    const rand = noise(42);
    const times = steadyClocks(120, 96).map((t) => t + rand() * 0.001); // +-1ms
    const { follower } = follow(times);
    expect(Math.abs(follower.bpm - 120)).toBeLessThan(120 * 0.005);
    const k = times.length - 1;
    expect(Math.abs(follower.cycleAt(k * period(120)) - k / 96) * 96).toBeLessThan(0.1);
  });

  it('start puts the next clock at position 0', () => {
    const times = steadyClocks(120, 10);
    const { follower, events } = follow(times);
    expect(follower.position).toBeCloseTo(9 / 96, 12);
    expect(follower.isRunning(times.at(-1))).toBe(true);
    const restart = 10 * period(120);
    follower.feed([MIDI_START], restart - 0.001);
    expect(follower.generation).toBe(1);
    expect(follower.position).toBe(0);
    follower.feed(CLOCK, restart);
    follower.feed(CLOCK, restart + period(120));
    expect(follower.cycleAt(restart)).toBeCloseTo(0, 9);
    expect(follower.cycleAt(restart + period(120))).toBeCloseTo(1 / 96, 9);
    expect(follower.isRunning(restart + 0.03)).toBe(true);
    expect(events).toEqual(['lock', 'start']);
  });

  it('song position pointer puts the next clock at that 16th', () => {
    const times = steadyClocks(120, 10);
    const { follower } = follow(times);
    const next = 10 * period(120);
    follower.feed([MIDI_SONG_POSITION, 16, 0], next - 0.001); // 16 MIDI beats = 96 clocks = 1 cycle
    expect(follower.generation).toBe(1);
    expect(follower.position).toBe(1);
    follower.feed(CLOCK, next);
    expect(follower.cycleAt(next)).toBeCloseTo(1, 9);
    expect(follower.timeAt(1)).toBeCloseTo(next, 9);
    const [lsb, msb] = [0x05, 0x02]; // 261 beats
    follower.feed([MIDI_SONG_POSITION, lsb, msb], next + 0.001);
    expect(follower.position).toBeCloseTo((261 * 6) / 96, 12);
  });

  it('stop holds the position while still measuring the tempo, continue resumes', () => {
    const times = steadyClocks(120, 20);
    const { follower, events } = follow(times);
    const t = 20 * period(120);
    expect(follower.isRunning(times.at(-1))).toBe(true);
    follower.feed([MIDI_STOP], t - 0.001);
    expect(follower.isRunning(t)).toBe(false);
    // the leader keeps clocking while stopped, at a new tempo (more than a window of clocks)
    steadyClocks(130, 30, t).forEach((time) => follower.feed(CLOCK, time));
    expect(follower.isRunning(t + 0.1)).toBe(false);
    expect(follower.position).toBeCloseTo(19 / 96, 12);
    expect(follower.cycleAt(t + 0.1)).toBeCloseTo(19 / 96, 12);
    expect(follower.bpm).toBeCloseTo(130, 6);
    const resume = t + 30 * period(130);
    follower.feed([MIDI_CONTINUE], resume - 0.001);
    expect(follower.generation).toBe(0);
    follower.feed(CLOCK, resume);
    expect(follower.isRunning(resume)).toBe(true);
    expect(follower.cycleAt(resume)).toBeCloseTo(20 / 96, 9);
    expect(events.filter((e) => e !== 'tempo')).toEqual(['lock', 'stop', 'continue', 'lock']);
  });

  it('notices a stalled clock and re-locks keeping its position', () => {
    const times = steadyClocks(120, 20);
    const { follower, events } = follow(times);
    const last = times.at(-1);
    expect(follower.isRunning(last + 0.5)).toBe(true);
    expect(follower.isRunning(last + 1.5)).toBe(false);
    expect(events).toEqual(['lock', 'stall']);
    const back = last + 3;
    follower.feed(CLOCK, back);
    expect(follower.isRunning(back)).toBe(false);
    follower.feed(CLOCK, back + period(120));
    expect(follower.isRunning(back + period(120))).toBe(true);
    expect(follower.bpm).toBeCloseTo(120, 6);
    expect(follower.cycleAt(back + period(120))).toBeCloseTo(21 / 96, 9);
  });

  it('reports tempo changes of a bpm or more', () => {
    const times = rampClocks(100, 3, 10);
    const { follower, events } = follow(times);
    const tempoReports = events.filter((e) => e === 'tempo').length;
    expect(tempoReports).toBeGreaterThanOrEqual(25);
    expect(Math.abs(follower.reportedBpm - follower.bpm)).toBeLessThan(1);
  });

  it('forgets a stop once the device is gone, so the scheduler does not hold for a dead leader', () => {
    const f = new MidiClockFollower({});
    let t = 0;
    f.feed([MIDI_START], t);
    for (let i = 0; i < 24; i++) {
      f.feed([MIDI_CLOCK], (t += 0.02));
    }
    expect(f.isRunning(t)).toBe(true);
    f.feed([MIDI_STOP], (t += 0.02));
    expect(f.isStopped()).toBe(true);
    expect(f.isRunning(t)).toBe(false);
    // unplugged while stopped: the transport state it left behind must not outlive it
    f.leaderGone();
    expect(f.isStopped()).toBe(false);
  });

  it('shift moves the position by whole or part beats, for lining up by ear', () => {
    const plain = new MidiClockFollower({});
    const shifted = new MidiClockFollower({ shift: 1 }); // one quarter note later
    let t = 0;
    for (const f of [plain, shifted]) {
      f.feed([MIDI_START], 0);
    }
    for (let i = 0; i < 48; i++) {
      t = (i + 1) * 0.02;
      plain.feed([MIDI_CLOCK], t);
      shifted.feed([MIDI_CLOCK], t);
    }
    // one quarter note of a four-beat cycle is a quarter of a cycle
    expect(shifted.position - plain.position).toBeCloseTo(0.25, 10);
    expect(shifted.cycleAt(t) - plain.cycleAt(t)).toBeCloseTo(0.25, 10);
    // and timeAt stays its exact inverse
    expect(shifted.timeAt(shifted.cycleAt(t))).toBeCloseTo(t, 9);
  });

  it('moving shift while running relocates, so the scheduler re-anchors instead of bursting', () => {
    const f = new MidiClockFollower({});
    f.feed([MIDI_START], 0);
    let t = 0;
    for (let i = 0; i < 48; i++) {
      f.feed([MIDI_CLOCK], (t = (i + 1) * 0.02));
    }
    const before = { generation: f.generation, cycle: f.cycleAt(t) };
    f.shift = 1; // a quarter note later, applied live
    expect(f.generation).toBe(before.generation + 1);
    expect(f.cycleAt(t) - before.cycle).toBeCloseTo(0.25, 10);
    // setting the same value again is not a relocation
    f.shift = 1;
    expect(f.generation).toBe(before.generation + 1);
  });

  it('ignores what it cannot use', () => {
    const times = steadyClocks(120, 4);
    const { follower } = follow(times);
    expect(follower.feed([0x90, 60, 100], 5)).toBe(false);
    expect(follower.feed(CLOCK, NaN)).toBe(false);
    expect(follower.feed(CLOCK, times.at(-1))).toBe(false); // duplicate timestamp
    expect(follower.feed(CLOCK, times.at(-1) - 0.01)).toBe(false); // out of order
    expect(follower.samples.length).toBe(4);
    expect(follower.timeAt(1)).toBeTypeOf('number');
    expect(new MidiClockFollower({ window: 1 }).window).toBe(2);
    expect(new MidiClockFollower().timeAt(0)).toBeNaN();
  });
});
