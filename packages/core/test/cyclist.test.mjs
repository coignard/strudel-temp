/*
cyclist.test.mjs - Tests for the scheduler, with and without an external clock source
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/core/test/cyclist.test.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { describe, expect, it, vi } from 'vitest';
import { Cyclist } from '../cyclist.mjs';
import { logger } from '../logger.mjs';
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
    // move time without firing the interval, like a midi message arriving between ticks
    moveTo(target) {
      now = target;
    },
    get now() {
      return now;
    },
  };
}

// an exact external clock: cycle 0 at t0, constant cps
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
  it('should schedule from its own clock', async () => {
    const { env, triggers, queries } = await setup();
    env.advanceTo(2.5);
    expect(fired(triggers)).toEqual([
      ['a', 0, 0.11],
      ['b', 0.5, 1.11],
      ['a', 1, 2.11],
    ]);
    // every query starts where the last one ended
    queries.slice(1).forEach(([begin], i) => expect(begin).toBe(queries[i][1]));
  });

  describe('with an external clock source', () => {
    it('should take time, position and tempo from the source', async () => {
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

    it('should play on the internal clock until the source runs', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5, running: false });
      const { env, triggers } = await setup({ source });
      env.advanceTo(1.0);
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.11],
        ['b', 0.5, 1.11],
      ]);
      source.running = true;
      env.advanceTo(3.5);
      // relocated to the leader. 'b' again, the internal clock had already queued it
      expect(fired(triggers).slice(2)).toEqual([
        ['b', 0.5, 1.3],
        ['a', 1, 2.3],
        ['b', 1.5, 3.3],
      ]);
    });

    it('should follow the internal clock in now() until the source runs', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5, running: false });
      const { env, cyclist } = await setup({ source });
      env.advanceTo(1.0);
      expect(cyclist.now()).not.toBeCloseTo(source.cycleAt(1.0), 2);
      source.running = true;
      env.advanceTo(1.5);
      expect(cyclist.now()).toBeCloseTo(source.cycleAt(1.5), 9);
    });

    it('should hold when the leader stops', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, triggers } = await setup({ source });
      env.advanceTo(1.5);
      const fromTheClock = triggers.length;
      expect(fromTheClock).toBeGreaterThan(0);
      source.running = false;
      source.stopped = true;
      env.advanceTo(4);
      expect(triggers.length).toBe(fromTheClock);
    });

    it('should carry on when the clock goes away', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, cyclist, triggers } = await setup({ source });
      env.advanceTo(1.5);
      const whileFollowing = triggers.length;
      expect(whileFollowing).toBeGreaterThan(0);
      // no stop, the clock just stops arriving
      source.running = false;
      env.advanceTo(6);
      expect(triggers.length).toBeGreaterThan(whileFollowing);
      expect(cyclist.cps).toBe(0.5); // at the tempo it was following
      cyclist.setCps(1);
      expect(cyclist.cps).toBe(1);
      const whileLocal = triggers.length;
      source.running = true;
      env.advanceTo(9);
      expect(triggers.length).toBeGreaterThan(whileLocal);
      expect(cyclist.cps).toBe(0.5);
    });

    it('should take setcps until the source runs', async () => {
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

    it('should only warn once that setcps is ignored', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, cyclist } = await setup({ source });
      env.advanceTo(1);
      cyclist.setCps(1);
      logger('something else');
      cyclist.setCps(1);
      expect(log.mock.calls.filter(([message]) => message.includes('setcps')).length).toBe(1);
      log.mockRestore();
    });

    it("should play on the leader's timeline", async () => {
      const source = linearSource({ t0: 0.2, cps: 0.5 });
      const { env, triggers } = await setup({ source });
      env.advanceTo(2.5);
      // not one output latency behind it
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.2],
        ['b', 0.5, 1.2],
        ['a', 1, 2.2],
      ]);
    });

    it('should play a beat that is due right now as soon as it can', async () => {
      const source = linearSource({ t0: 0, cps: 0.5 });
      const { env, triggers } = await setup({ source });
      env.advanceTo(1.5);
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.01],
        ['b', 0.5, 1],
      ]);
    });

    it('should offset triggers by nudge', async () => {
      const source = { ...linearSource({ t0: 0, cps: 0.5 }), nudge: 0.02 };
      const { env, triggers } = await setup({ source });
      env.advanceTo(2.5);
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.02],
        ['b', 0.5, 1.02],
        ['a', 1, 2.02],
      ]);
    });

    it('should hand back to the clock when it returns', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, cyclist, triggers } = await setup({ source });
      env.advanceTo(1.5);
      expect(cyclist.clockInCharge).toBe(true);
      expect(triggers.length).toBeGreaterThan(0);

      // stop, then start again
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

      // the clock goes away and the tempo is changed locally
      source.running = false;
      env.advanceTo(7);
      expect(cyclist.clockInCharge).toBe(false);
      cyclist.setCps(2);
      expect(cyclist.cps).toBe(2);
      const local = triggers.length;
      env.advanceTo(9);
      expect(triggers.length).toBeGreaterThan(local);

      // and comes back
      source.running = true;
      source.generation++;
      env.advanceTo(11);
      expect(cyclist.clockInCharge).toBe(true);
      expect(cyclist.cps).toBe(0.5);
      cyclist.setCps(3);
      expect(cyclist.cps).toBe(0.5);
    });

    it('should re-anchor when the source jumps', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, triggers } = await setup({ source });
      env.advanceTo(2.5);
      source.t0 = 3.0; // restarted: cycle 0 is now at 3.0s
      source.generation++;
      env.advanceTo(5.0);
      expect(fired(triggers).slice(3)).toEqual([
        ['a', 0, 3],
        ['b', 0.5, 4],
        ['a', 1, 5],
      ]);
    });

    it('should not re-query when the tempo drops', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, triggers } = await setup({ source });
      env.advanceTo(1.2);
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.3],
        ['b', 0.5, 1.3],
      ]);
      source.cps = 0.4; // cycleAt(now) falls below what was already scheduled
      env.advanceTo(3.0);
      expect(fired(triggers)).toEqual([
        ['a', 0, 0.3],
        ['b', 0.5, 1.3],
        ['a', 1, 2.8],
      ]);
    });

    describe('catchup', () => {
      const waiting = (catchup, nudge) => ({ ...linearSource({ t0: 0, cps: 0.5, running: false }), catchup, nudge });
      // the leader starts: cycle 0 was `wasAt` seconds before now
      const press = (source, now, wasAt, jumped = true) => {
        source.t0 = now - wasAt;
        if (jumped) {
          source.jumpCycle = 0;
        }
        source.running = true;
        source.generation++;
      };

      it('should play the beat a start landed on late', async () => {
        const source = waiting(0.1);
        const { env, triggers } = await setup({ source });
        env.advanceTo(0.4);
        expect(fired(triggers)).toEqual([['a', 0, 0.11]]); // the internal clock
        press(source, 0.5, 0.03);
        env.advanceTo(0.5);
        expect(fired(triggers).slice(1)).toEqual([['a', 0, 0.51]]);
      });

      it('should skip it when later than catchup', async () => {
        const source = waiting(0.1);
        const { env, triggers } = await setup({ source });
        env.advanceTo(0.4);
        const internal = triggers.length;
        press(source, 0.5, 0.15);
        env.advanceTo(0.5);
        expect(triggers.length).toBe(internal);
      });

      it('should not play anything before the jump', async () => {
        const source = waiting(0.1);
        const pattern = sequence(...'abcdefghijklmnop');
        const { env, triggers } = await setup({ pattern, source });
        env.advanceTo(0.4);
        const internal = triggers.length;
        press(source, 0.5, 0.03);
        env.advanceTo(0.5);
        const caught = fired(triggers).slice(internal);
        expect(caught.length).toBeGreaterThan(0);
        expect(caught.every(([, cycle]) => cycle >= 0)).toBe(true);
        expect(caught).toContainEqual(['a', 0, 0.51]);
      });

      it('should only catch up the beat the start landed on', async () => {
        // 16ths at 0.5 cps are 0.125s apart, so 0.13s late puts two of them behind
        const source = waiting(0.2);
        const pattern = sequence(...'abcdefghijklmnop');
        const { env, triggers } = await setup({ pattern, source });
        env.advanceTo(0.4);
        const internal = triggers.length;
        press(source, 0.5, 0.13);
        env.advanceTo(0.5);
        expect(fired(triggers).slice(internal, internal + 2)).toEqual([
          ['a', 0, 0.51],
          ['c', 0.125, 0.62],
        ]);
      });

      it('should not catch up without a jump', async () => {
        const source = waiting(0.1);
        const { env, triggers } = await setup({ source });
        env.advanceTo(0.4);
        const internal = triggers.length;
        press(source, 0.5, 0.03, false);
        env.advanceTo(0.5);
        expect(triggers.length).toBe(internal);
      });

      it('should not catch up without catchup', async () => {
        const source = waiting(undefined);
        const { env, triggers } = await setup({ source });
        env.advanceTo(0.4);
        const internal = triggers.length;
        press(source, 0.5, 0.03);
        env.advanceTo(0.5);
        expect(triggers.length).toBe(internal);
      });

      it('should change nothing for a running leader', async () => {
        const source = { ...linearSource({ t0: 0.2, cps: 0.5 }), catchup: 0.1 };
        const { env, triggers } = await setup({ source });
        env.advanceTo(2.5);
        expect(fired(triggers)).toEqual([
          ['a', 0, 0.2],
          ['b', 0.5, 1.2],
          ['a', 1, 2.2],
        ]);
      });

      describe('wake', () => {
        it('should schedule the beat right away', async () => {
          const source = waiting(0.1);
          const { env, cyclist, triggers } = await setup({ source });
          env.advanceTo(0.4);
          env.moveTo(0.43); // the clock locks between two ticks
          press(source, 0.43, 0.02);
          cyclist.wake();
          expect(fired(triggers).slice(1)).toEqual([['a', 0, 0.44]]);
          env.advanceTo(1.5);
          expect(fired(triggers).slice(1)).toEqual([
            ['a', 0, 0.44],
            ['b', 0.5, 1.41],
          ]);
        });

        it('should play the beat on time when it is still ahead', async () => {
          // a leader that keeps clocking while stopped: its start comes before its downbeat
          const source = waiting(0.1);
          const { env, cyclist, triggers } = await setup({ source });
          env.advanceTo(0.4);
          env.moveTo(0.43);
          press(source, 0.43, -0.01);
          cyclist.wake();
          expect(fired(triggers).slice(1)).toEqual([['a', 0, 0.44]]);
        });

        it('should play the first beat on time with a nudge', async () => {
          const source = waiting(0.1, 0.03);
          const { env, cyclist, triggers } = await setup({ source });
          env.advanceTo(0.4);
          env.moveTo(0.43);
          press(source, 0.43, 0.02);
          cyclist.wake();
          expect(fired(triggers).slice(1)).toEqual([['a', 0, 0.44]]);
        });

        it('should catch up from when the beat is triggered, not when the tick began', async () => {
          const source = waiting(0.1);
          const { env, cyclist, triggers } = await setup({ source });
          env.advanceTo(0.4);
          env.moveTo(0.43);
          press(source, 0.43, 0.02);
          const query = cyclist.pattern.queryArc;
          cyclist.pattern = {
            queryArc: (...args) => {
              env.moveTo(0.45); // a slow first query
              return query(...args);
            },
          };
          cyclist.wake();
          expect(fired(triggers).slice(1)).toEqual([['a', 0, 0.46]]);
        });

        it('should do nothing while the source is not running', async () => {
          const source = waiting(0.1);
          const { env, cyclist, triggers } = await setup({ source });
          env.advanceTo(0.4);
          const internal = triggers.length;
          cyclist.wake();
          expect(triggers.length).toBe(internal);
          expect(cyclist.clockInCharge).toBe(false);
        });
      });
    });

    it('should ignore setcps, and go back to the internal clock when released', async () => {
      const source = linearSource({ t0: 0.3, cps: 0.5 });
      const { env, cyclist, triggers } = await setup({ source });
      env.advanceTo(1.2);
      cyclist.setCps(1);
      expect(cyclist.cps).toBe(0.5);
      cyclist.setClockSource(null);
      expect(cyclist.clockSource).toBe(null);
      env.advanceTo(3.5);
      expect(fired(triggers)).toEqual([
        // on the leader's timeline
        ['a', 0, 0.3],
        ['b', 0.5, 1.3],
        // then the internal one, with its own latency
        ['a', 1, 2.4],
        ['b', 1.5, 3.4],
      ]);
      expect(cyclist.cps).toBe(0.5);
    });
  });
});
