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
  it('should recover slope and intercept', () => {
    const fit = fitLine([0, 1, 2, 3].map((n) => ({ t: 10 + n * 0.5, n: n + 7 })));
    expect(fit.t0).toBe(10);
    expect(fit.b).toBeCloseTo(2, 9);
    expect(fit.a).toBeCloseTo(7, 9);
  });
  it('should be null when all samples share a time', () => {
    expect(
      fitLine([
        { t: 1, n: 0 },
        { t: 1, n: 1 },
      ]),
    ).toBe(null);
  });
});

describe('MidiClockFollower', () => {
  it('should lock on the second clock', () => {
    const follower = new MidiClockFollower();
    expect(follower.isRunning(0)).toBe(false);
    follower.feed(CLOCK, 1);
    expect(follower.isRunning(1)).toBe(false);
    follower.feed(CLOCK, 1 + period(120));
    expect(follower.isRunning(1.1)).toBe(true);
  });

  it('should measure a steady clock', () => {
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

  it('should follow a tempo ramp', () => {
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
      // the fit lags by half a window, never ahead
      expect(measured).toBeLessThan(expected);
      expect(measured).toBeGreaterThan(expected * 0.985);
    });
    expect(follower.bpm).toBeGreaterThan(157);
    // clock k is at k/96 cycles
    const k = times.length - 1;
    expect(Math.abs(follower.cycleAt(times.at(-1)) - k / 96) * 96).toBeLessThan(0.2);
  });

  it('should be stable against jitter', () => {
    const rand = noise(42);
    const times = steadyClocks(120, 96).map((t) => t + rand() * 0.001); // +-1ms
    const { follower } = follow(times);
    expect(Math.abs(follower.bpm - 120)).toBeLessThan(120 * 0.005);
    const k = times.length - 1;
    expect(Math.abs(follower.cycleAt(k * period(120)) - k / 96) * 96).toBeLessThan(0.1);
  });

  it('should put the clock after a start at 0', () => {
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

  it('should put the clock after a song position at that 16th', () => {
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

  it('should hold the position while stopped', () => {
    const times = steadyClocks(120, 20);
    const { follower, events } = follow(times);
    const t = 20 * period(120);
    expect(follower.isRunning(times.at(-1))).toBe(true);
    follower.feed([MIDI_STOP], t - 0.001);
    expect(follower.isRunning(t)).toBe(false);
    // the leader keeps clocking while stopped, at a new tempo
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

  it('should notice a stalled clock', () => {
    const times = steadyClocks(120, 20);
    const { follower, events } = follow(times);
    const last = times.at(-1);
    expect(follower.isRunning(last + 0.5)).toBe(true);
    expect(follower.isRunning(last + 1.5)).toBe(false);
    expect(events).toEqual(['lock']);
    // back on the first clock, at the last tempo, keeping the position
    const back = last + 3;
    follower.feed(CLOCK, back);
    expect(follower.isRunning(back)).toBe(true);
    expect(events).toEqual(['lock', 'lock']);
    expect(follower.bpm).toBeCloseTo(120, 6);
    expect(follower.cycleAt(back)).toBeCloseTo(20 / 96, 9);
    follower.feed(CLOCK, back + period(120));
    expect(follower.bpm).toBeCloseTo(120, 6);
    expect(follower.cycleAt(back + period(120))).toBeCloseTo(21 / 96, 9);
  });

  it('should report a lock when it happens, not when asked', () => {
    const { follower, events } = follow(steadyClocks(120, 2));
    expect(events).toEqual(['lock']);
    follower.isRunning(0.1);
    follower.isRunning(5);
    follower.isRunning(0.1);
    expect(events).toEqual(['lock']);
  });

  it('should wait for the first clock after a quiet stop', () => {
    // a leader that sends no clock while stopped, started again half a second later
    const f = new MidiClockFollower();
    f.feed([MIDI_START], 0);
    const times = steadyClocks(120, 48, 0.01);
    times.forEach((t) => f.feed(CLOCK, t));
    f.feed([MIDI_STOP], times.at(-1) + 0.005);
    const restart = times.at(-1) + 0.5;
    f.feed([MIDI_START], restart);
    expect(f.isRunning(restart)).toBe(false);
    expect(f.isStopped()).toBe(true);
    expect(f.cycleAt(restart)).toBe(0);
    // locks on its first clock, at the last tempo
    const first = restart + 0.002;
    f.feed(CLOCK, first);
    expect(f.isRunning(first)).toBe(true);
    expect(f.bpm).toBeCloseTo(120, 6);
    expect(f.timeAt(0)).toBeCloseTo(first, 9);
    steadyClocks(120, 12, first)
      .slice(1)
      .forEach((t) => f.feed(CLOCK, t));
    expect(f.bpm).toBeCloseTo(120, 6);
    expect(f.timeAt(0)).toBeCloseTo(first, 9);
    expect(f.timeAt(0.25)).toBeCloseTo(first + 24 * period(120), 9);
  });

  it('should run from a start when the leader clocks while stopped', () => {
    const f = new MidiClockFollower();
    f.feed([MIDI_START], 0);
    const times = steadyClocks(120, 48, 0.01);
    times.forEach((t) => f.feed(CLOCK, t));
    f.feed([MIDI_STOP], times.at(-1) + 0.005);
    const more = steadyClocks(120, 24, times.at(-1) + period(120));
    more.forEach((t) => f.feed(CLOCK, t));
    const start = more.at(-1) + 0.005;
    f.feed([MIDI_START], start);
    // the downbeat is the next clock, which is still to come
    expect(f.isRunning(start)).toBe(true);
    expect(f.timeAt(0)).toBeCloseTo(more.at(-1) + period(120), 9);
    expect(f.cycleAt(start)).toBeLessThan(0);
  });

  it('should report tempo changes', () => {
    const times = rampClocks(100, 3, 10);
    const { follower, events } = follow(times);
    const tempoReports = events.filter((e) => e === 'tempo').length;
    expect(tempoReports).toBeGreaterThanOrEqual(25);
    expect(Math.abs(follower.reportedBpm - follower.bpm)).toBeLessThan(1);
  });

  it('should wait for a leader when waitForClock is set', () => {
    const f = new MidiClockFollower({ waitForClock: true });
    expect(f.waiting).toBe(true);
    let t = 0;
    f.feed([MIDI_START], t);
    expect(f.waiting).toBe(true); // a start is not a clock
    for (let i = 0; i < 24; i++) {
      f.feed([MIDI_CLOCK], (t += 0.02));
    }
    expect(f.waiting).toBe(false);
    f.feed([MIDI_STOP], (t += 0.02));
    expect(f.waiting).toBe(false); // a leader that stopped is still a leader
  });

  it('should not wait without waitForClock', () => {
    expect(new MidiClockFollower({}).waiting).toBe(false);
  });

  it('should forget a stop once the device is gone', () => {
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
    // unplugged while stopped
    f.leaderGone();
    expect(f.isStopped()).toBe(false);
    expect(f.isRunning(t)).toBe(false);
  });

  it('should shift the position', () => {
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
    // a quarter note is a quarter of a cycle
    expect(shifted.position - plain.position).toBeCloseTo(0.25, 10);
    expect(shifted.cycleAt(t) - plain.cycleAt(t)).toBeCloseTo(0.25, 10);
    expect(shifted.timeAt(shifted.cycleAt(t))).toBeCloseTo(t, 9);
  });

  it('should count a shift as a jump', () => {
    const f = new MidiClockFollower({});
    f.feed([MIDI_START], 0);
    let t = 0;
    for (let i = 0; i < 48; i++) {
      f.feed([MIDI_CLOCK], (t = (i + 1) * 0.02));
    }
    const before = { generation: f.generation, cycle: f.cycleAt(t) };
    f.shift = 1;
    expect(f.generation).toBe(before.generation + 1);
    expect(f.cycleAt(t) - before.cycle).toBeCloseTo(0.25, 10);
    // the same value again is no jump
    f.shift = 1;
    expect(f.generation).toBe(before.generation + 1);
  });

  it('should leave the beat a start landed on within catchup', () => {
    const f = new MidiClockFollower();
    expect(f.catchup).toBe(0.2);
    expect(f.jumpCycle).toBe(undefined);
    f.feed([MIDI_START], 0);
    expect(f.jumpCycle).toBe(0);
    f.feed(CLOCK, 0); // the downbeat
    f.feed(CLOCK, period(120)); // locks
    const tick = 0.05;
    expect(f.isRunning(tick)).toBe(true);
    expect(f.cycleAt(tick)).toBeGreaterThan(0);
    expect(f.jumpCycle).toBeGreaterThanOrEqual(f.cycleAt(tick - f.catchup));
    expect(f.timeAt(f.jumpCycle)).toBeCloseTo(0, 9);
    f.catchup = 0; // no jump
    expect(f.generation).toBe(1);
    f.feed([MIDI_SONG_POSITION, 16, 0], 0.1); // one cycle in
    expect(f.jumpCycle).toBe(1);
  });

  it('should ignore what it cannot use', () => {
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
