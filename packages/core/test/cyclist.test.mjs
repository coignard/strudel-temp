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
function linearSource({ t0 = 0, cps = 0.5, running = true } = {}) {
  return {
    t0,
    cps,
    running,
    generation: 0,
    isRunning() {
      return this.running;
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
        ['a', 0, 0.4],
        ['b', 0.5, 1.4],
        ['a', 1, 2.4],
      ]);
      triggers.forEach(([, , , cps]) => expect(cps).toBe(0.5));
      expect(cyclist.cps).toBe(0.5);
      expect(cyclist.now()).toBeCloseTo(1.1, 9);
      queries.slice(1).forEach(([begin], i) => expect(begin).toBe(queries[i][1]));
    });

    it('holds while the source is not running and joins at its position once it is', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5, running: false });
      const { env, triggers } = await setup({ source });
      env.advanceTo(1.0);
      expect(triggers).toEqual([]);
      source.running = true;
      env.advanceTo(2.5);
      // joined at cycle 0.35 (one latency before now), so cycle 0 is gone and 0.5 is next
      expect(fired(triggers)).toEqual([
        ['b', 0.5, 1.4],
        ['a', 1, 2.4],
      ]);
    });

    it('re-anchors when the source jumps (new generation)', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, triggers } = await setup({ source });
      env.advanceTo(2.5);
      source.t0 = 3.0; // the leader restarted: cycle 0 is now at 3.0s
      source.generation++;
      env.advanceTo(5.0);
      expect(fired(triggers).slice(3)).toEqual([
        ['a', 0, 3.1],
        ['b', 0.5, 4.1],
        ['a', 1, 5.1],
      ]);
    });

    it('never re-queries what was scheduled when the tempo estimate drops', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, triggers } = await setup({ source });
      env.advanceTo(1.2);
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.4],
        ['b', 0.5, 1.4],
      ]);
      source.cps = 0.4; // slower: the estimate of cycleAt(now) falls below what was already scheduled
      env.advanceTo(3.0);
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.4],
        ['b', 0.5, 1.4],
        ['a', 1, 2.9],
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
        ['a', 0, 0.4],
        ['b', 0.5, 1.4],
        ['a', 1, 2.4],
        ['b', 1.5, 3.4],
      ]);
      expect(cyclist.cps).toBe(0.5);
    });
  });
});
