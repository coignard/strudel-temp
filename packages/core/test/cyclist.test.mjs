/*
cyclist.test.mjs - Tests for the scheduler, with and without an external clock source
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/core/test/cyclist.test.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { describe, expect, it } from 'vitest';
import { Cyclist } from '../cyclist.mjs';
import { sequence } from '../pattern.mjs';

const round = (x) => Math.round(x * 1e6) / 1e6;

// a fake audio clock plus the interval timer the scheduler's clock runs on
function fakeEnvironment() {
  let now = 0;
  const timers = new Map();
  let nextId = 0;
  return {
    getTime: () => now,
    setInterval: (fn, ms) => {
      const id = ++nextId;
      timers.set(id, { fn, ms });
      return id;
    },
    clearInterval: (id) => timers.delete(id),
    // run time forward in 0.1s steps, firing the scheduler's interval at each
    advanceTo(target) {
      while (now + 0.1 <= target + 1e-9) {
        now = round(now + 0.1);
        [...timers.values()].forEach(({ fn }) => fn());
      }
    },
    get now() {
      return now;
    },
  };
}

// an exact external clock: cycle 0 at t0, constant cps, until a test changes it
function linearSource({ t0 = 0, cps = 0.5, running = true, stopped = false } = {}) {
  return {
    t0,
    cps,
    running,
    stopped,
    generation: 0,
    isRunning() {
      return this.running;
    },
    isStopped() {
      return this.stopped;
    },
    cycleAt(t) {
      return (t - this.t0) * this.cps;
    },
    timeAt(cycle) {
      return this.t0 + Number(cycle) / this.cps;
    },
  };
}

async function setup({ pattern = sequence('a', 'b'), source } = {}) {
  const env = fakeEnvironment();
  const triggers = [];
  const queries = [];
  const cyclist = new Cyclist({
    interval: 0.05,
    getTime: env.getTime,
    setInterval: env.setInterval,
    clearInterval: env.clearInterval,
    onTrigger: (hap, deadline, duration, cps, targetTime) =>
      triggers.push([hap.value, Number(hap.whole.begin), round(targetTime), cps]),
    onError: (e) => {
      throw e;
    },
  });
  cyclist.pattern = {
    queryArc: (begin, end, state) => {
      queries.push([begin, end]);
      return pattern.queryArc(begin, end, state);
    },
  };
  if (source) {
    cyclist.setClockSource(source);
  }
  await cyclist.start();
  return { env, cyclist, triggers, queries };
}

const fired = (triggers) => triggers.map(([value, cycle, time]) => [value, cycle, time]);

describe('Cyclist', () => {
  it('schedules from its own clock, one latency after the first tick', async () => {
    const { env, triggers, queries } = await setup();
    env.advanceTo(2.5);
    expect(fired(triggers)).toEqual([
      ['a', 0, 0.11],
      ['b', 0.5, 1.11],
      ['a', 1, 2.11],
    ]);
    // every query window starts where the previous one ended
    queries.slice(1).forEach(([begin], i) => expect(begin).toBe(queries[i][1]));
  });

  describe('with an external clock source', () => {
    it('takes time, position and tempo from the source', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, cyclist, triggers, queries } = await setup({ source });
      env.advanceTo(2.5);
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.3],
        ['b', 0.5, 1.3],
        ['a', 1, 2.3],
      ]);
      triggers.forEach(([, , , cps]) => expect(cps).toBe(0.5));
      expect(cyclist.cps).toBe(0.5);
      expect(cyclist.now()).toBeCloseTo(1.1, 9);
      queries.slice(1).forEach(([begin], i) => expect(begin).toBe(queries[i][1]));
    });

    it('keeps playing on the internal clock until the source first runs, then relocates to it', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5, running: false });
      const { env, triggers } = await setup({ source });
      env.advanceTo(1.0);
      // a clock that has never ticked must not mean silence: the internal clock is still playing
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.11],
        ['b', 0.5, 1.11],
      ]);
      source.running = true;
      env.advanceTo(3.5);
      // taking over relocates to the leader's position (cycle 0.35 here), so the pattern carries on
      // from there. 'b' sounds once more because the internal clock had already queued it ahead
      expect(fired(triggers).slice(2)).toEqual([
        ['b', 0.5, 1.3],
        ['a', 1, 2.3],
        ['b', 1.5, 3.3],
      ]);
    });

    it('holds when a leader that is still there stops the transport', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, triggers } = await setup({ source });
      env.advanceTo(1.5);
      const fromTheClock = triggers.length;
      expect(fromTheClock).toBeGreaterThan(0);
      source.running = false;
      source.stopped = true;
      env.advanceTo(4);
      // the leader said stop, so stopping is what it asked for
      expect(triggers.length).toBe(fromTheClock);
    });

    it('carries on locally when the clock goes away, and re-anchors when it returns', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, cyclist, triggers } = await setup({ source });
      env.advanceTo(1.5);
      const whileFollowing = triggers.length;
      expect(whileFollowing).toBeGreaterThan(0);
      // the cable is pulled: no stop message, the clock simply stops arriving
      source.running = false;
      env.advanceTo(6);
      expect(triggers.length).toBeGreaterThan(whileFollowing);
      // and the tempo it was following is kept, rather than snapping back to a default
      expect(cyclist.cps).toBe(0.5);
      // setcps is yours again while nothing is driving
      cyclist.setCps(1);
      expect(cyclist.cps).toBe(1);
      const whileLocal = triggers.length;
      source.running = true;
      env.advanceTo(9);
      expect(triggers.length).toBeGreaterThan(whileLocal);
      expect(cyclist.cps).toBe(0.5);
    });

    it('lets setCps through until the source takes over', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5, running: false });
      const { env, cyclist } = await setup({ source });
      cyclist.setCps(2);
      expect(cyclist.cps).toBe(2);
      source.running = true;
      env.advanceTo(1);
      expect(cyclist.cps).toBe(0.5);
      cyclist.setCps(4);
      expect(cyclist.cps).toBe(0.5);
    });

    it("plays on the leader's timeline, not one output latency behind it", async () => {
      const source = linearSource({ t0: 0, cps: 0.5 });
      const { env, triggers } = await setup({ source });
      env.advanceTo(2.5);
      // the leader says cycle 0 is at t=0 and cycle 0.5 at t=1, so that is when they must sound.
      // adding the scheduler's own 0.1s latency here would put every beat behind the leader
      expect(fired(triggers)).toEqual([
        ['a', 0, 0],
        ['b', 0.5, 1],
        ['a', 1, 2],
      ]);
    });

    it('offsets every trigger by nudge, for trimming the audio path', async () => {
      const source = { ...linearSource({ t0: 0, cps: 0.5 }), nudge: 0.02 };
      const { env, triggers } = await setup({ source });
      env.advanceTo(2.5);
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.02],
        ['b', 0.5, 1.02],
        ['a', 1, 2.02],
      ]);
    });

    it('always hands back to the clock when it returns, whatever happened locally in between', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, cyclist, triggers } = await setup({ source });

      // 1. it takes charge in the first place
      env.advanceTo(1.5);
      expect(cyclist.clockInCharge).toBe(true);
      expect(triggers.length).toBeGreaterThan(0);

      // 2. the leader stops the transport, then starts again: the clock wins
      source.running = false;
      source.stopped = true;
      env.advanceTo(3);
      const held = triggers.length;
      source.running = true;
      source.stopped = false;
      source.generation++;
      env.advanceTo(5);
      expect(cyclist.clockInCharge).toBe(true);
      expect(triggers.length).toBeGreaterThan(held);

      // 3. the clock vanishes and we drift locally at a tempo of our own choosing...
      source.running = false;
      env.advanceTo(7);
      expect(cyclist.clockInCharge).toBe(false);
      cyclist.setCps(2);
      expect(cyclist.cps).toBe(2);
      const local = triggers.length;
      env.advanceTo(9);
      expect(triggers.length).toBeGreaterThan(local);

      // ...and the moment it is back it takes precedence again, tempo included
      source.running = true;
      source.generation++;
      env.advanceTo(11);
      expect(cyclist.clockInCharge).toBe(true);
      expect(cyclist.cps).toBe(0.5);
      cyclist.setCps(3);
      expect(cyclist.cps).toBe(0.5); // and setcps is the leader's business again
    });

    it('re-anchors when the source jumps (new generation)', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, triggers } = await setup({ source });
      env.advanceTo(2.5);
      source.t0 = 3.0; // the leader restarted: cycle 0 is now at 3.0s
      source.generation++;
      env.advanceTo(5.0);
      expect(fired(triggers).slice(3)).toEqual([
        ['a', 0, 3],
        ['b', 0.5, 4],
        ['a', 1, 5],
      ]);
    });

    it('never re-queries what was scheduled when the tempo estimate drops', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, triggers } = await setup({ source });
      env.advanceTo(1.2);
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.3],
        ['b', 0.5, 1.3],
      ]);
      source.cps = 0.4; // slower: the estimate of cycleAt(now) falls below what was already scheduled
      env.advanceTo(3.0);
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.3],
        ['b', 0.5, 1.3],
        ['a', 1, 2.8],
      ]);
    });

    it('ignores setCps, and picks the internal clock back up when released', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, cyclist, triggers } = await setup({ source });
      env.advanceTo(1.2);
      cyclist.setCps(1);
      expect(cyclist.cps).toBe(0.5);
      cyclist.setClockSource(null);
      expect(cyclist.clockSource).toBe(null);
      env.advanceTo(3.5);
      expect(fired(triggers)).toEqual([
        // on the leader's timeline while following...
        ['a', 0, 0.3],
        ['b', 0.5, 1.3],
        // ...and back on the internal one, which has its own output latency, once released
        ['a', 1, 2.4],
        ['b', 1.5, 3.4],
      ]);
      expect(cyclist.cps).toBe(0.5);
    });
  });
});
