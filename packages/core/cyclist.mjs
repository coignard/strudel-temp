/*
cyclist.mjs - event scheduler for a single strudel instance. for multi-instance scheduler, see - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/core/neocyclist.mjs>
Copyright (C) 2022 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/core/cyclist.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import createClock from './zyklus.mjs';
import { errorLogger, logger } from './logger.mjs';

// a clock source drives the scheduler instead of its own cps clock, see midiclock in @strudel/midi:
// { isRunning(now), isStopped(), cycleAt(time), timeAt(cycle), cps, generation }. generation bumps on a jump
// (start, song position), so a jump re-anchors instead of reading as a tempo change
export class Cyclist {
  constructor({
    interval,
    onTrigger,
    onToggle,
    onError,
    getTime,
    latency = 0.1,
    setInterval,
    clearInterval,
    beforeStart,
  }) {
    this.started = false;
    this.beforeStart = beforeStart;
    this.cps = 0.5;
    this.num_ticks_since_cps_change = 0;
    this.lastTick = 0; // absolute time when last tick (clock callback) happened
    this.lastBegin = 0; // query begin of last tick
    this.lastEnd = 0; // query end of last tick
    this.getTime = getTime; // get absolute time
    this.num_cycles_at_cps_change = 0;
    this.seconds_at_cps_change; // clock phase when cps was changed
    this.onToggle = onToggle;
    this.latency = latency; // fixed trigger time offset
    this.clockSource = null; // external clock source, see setClockSource
    this.clockGeneration = undefined; // generation of the clock source seen on the last tick
    // is the external clock the one driving time right now? false before its first tick and again
    // once it goes away, which is what lets playback carry on locally instead of falling silent
    this.clockInCharge = false;
    this.clock = createClock(
      getTime,
      // called slightly before each cycle
      (phase, duration, _, t) => {
        try {
          const window = this.clockSource
            ? this.externalWindow(phase, duration, t)
            : this.internalWindow(phase, duration);
          if (!window) {
            return; // external clock not running: hold
          }
          const { begin, end, timeAt, latency: windowLatency = latency } = window;
          this.lastBegin = begin;
          this.lastEnd = end;
          this.lastTick = phase;

          if (phase < t) {
            // avoid querying haps that are in the past anyway
            console.log(`skip query: too late`);
            return;
          }
          if (end <= begin) {
            return; // nothing new in this window
          }

          // query the pattern for events
          const haps = this.pattern.queryArc(begin, end, { _cps: this.cps, cyclist: 'cyclist' });

          haps.forEach((hap) => {
            if (hap.hasOnset()) {
              const targetTime = timeAt(hap.whole.begin) + windowLatency;
              const duration = hap.duration / this.cps;
              // the following line is dumb and only here for backwards compatibility
              // see https://codeberg.org/uzu/strudel/pulls/1004
              const deadline = targetTime - phase;
              // this onTrigger has another signature
              onTrigger?.(hap, deadline, duration, this.cps, targetTime);
              if (!this.clockInCharge && hap.value.cps !== undefined && this.cps != hap.value.cps) {
                this.cps = hap.value.cps;
                this.num_ticks_since_cps_change = 0;
              }
            }
          });
        } catch (e) {
          errorLogger(e);
          onError?.(e);
        }
      },
      interval, // duration of each cycle
      0.1,
      0.1,
      setInterval,
      clearInterval,
    );
  }
  // the scheduler's own clock: linear in cps, anchored at the last cps change
  internalWindow(phase, duration) {
    if (this.num_ticks_since_cps_change === 0) {
      this.num_cycles_at_cps_change = this.lastEnd;
      this.seconds_at_cps_change = phase;
    }
    this.num_ticks_since_cps_change++;
    const seconds_since_cps_change = this.num_ticks_since_cps_change * duration;
    const num_cycles_since_cps_change = seconds_since_cps_change * this.cps;
    const begin = this.lastEnd;
    const end = this.num_cycles_at_cps_change + num_cycles_since_cps_change;
    const timeAt = (cycle) => (cycle - this.num_cycles_at_cps_change) / this.cps + this.seconds_at_cps_change;
    return { begin, end, timeAt };
  }
  // following an external clock source, see setClockSource
  externalWindow(phase, duration, now) {
    const source = this.clockSource;
    if (!source.isRunning(now)) {
      if (this.clockInCharge && source.isStopped?.()) {
        return; // a leader that is still there stopped the transport: hold, it will start again
      }
      if (this.clockInCharge) {
        // the clock went away (cable, crash, disconnect). carry on from where it left off at its
        // last tempo, and re-anchor if it comes back. a lost clock is never worth silence
        this.clockInCharge = false;
        this.clockGeneration = undefined;
        this.num_ticks_since_cps_change = 0;
        logger('[cyclist] external clock lost, back on the internal clock', 'warning');
      }
      // nothing has driven us yet, so play rather than sit silent
      return this.internalWindow(phase, duration);
    }
    this.clockInCharge = true;
    this.cps = source.cps;
    // the leader's timeline is the reference, so its times are used as they are. the scheduler's
    // own output latency would just put every beat that far behind the leader. nudge trims for
    // the audio path on either side, see midiclock
    const nudge = source.nudge ?? 0;
    if (source.generation !== this.clockGeneration) {
      // the leader jumped (start / song position), or it just took over from the internal clock:
      // re-anchor to its position, one latency back so a beat due right now is still scheduled.
      // taking over relocates to wherever the leader is, so a hit already queued can still sound
      this.clockGeneration = source.generation;
      this.lastEnd = source.cycleAt(now - nudge);
    }
    const begin = this.lastEnd;
    // a tempo revision can move the estimate backwards: never re-query what was already scheduled
    const end = Math.max(begin, source.cycleAt(phase + duration));
    const timeAt = (cycle) => source.timeAt(cycle);
    return { begin, end, timeAt, latency: nudge };
  }
  now() {
    if (!this.started) {
      return 0;
    }
    if (this.clockSource) {
      return this.clockSource.cycleAt(this.getTime());
    }
    const secondsSinceLastTick = this.getTime() - this.lastTick - this.clock.duration;
    return this.lastBegin + secondsSinceLastTick * this.cps; // + this.clock.minLatency;
  }
  setStarted(v) {
    this.started = v;
    this.onToggle?.(v);
  }
  async start() {
    await this.beforeStart?.();
    this.num_ticks_since_cps_change = 0;
    this.num_cycles_at_cps_change = 0;
    this.clockGeneration = undefined;
    this.clockInCharge = false;
    if (!this.pattern) {
      throw new Error('Scheduler: no pattern set! call .setPattern first.');
    }
    logger('[cyclist] start');
    this.clock.start();
    this.setStarted(true);
  }
  pause() {
    logger('[cyclist] pause');
    this.clock.pause();
    this.setStarted(false);
  }
  stop() {
    logger('[cyclist] stop');
    this.clock.stop();
    this.lastEnd = 0;
    this.setStarted(false);
  }
  async setPattern(pat, autostart = false) {
    this.pattern = pat;
    if (autostart && !this.started) {
      await this.start();
    }
  }
  setCps(cps = 0.5) {
    if (this.clockInCharge) {
      logger('[cyclist] setcps ignored while following an external clock', 'warning');
      return;
    }
    if (this.cps === cps) {
      return;
    }
    this.cps = cps;
    this.num_ticks_since_cps_change = 0;
  }
  // follow an external clock source (see top of file), or null to go back to the internal clock,
  // which continues from the current position at the external clock's last tempo
  setClockSource(source) {
    source = source ?? null;
    if (source === this.clockSource) {
      return;
    }
    if (source) {
      this.clockSource = source;
      this.clockGeneration = undefined; // re-anchor to the leader's position on the first running tick
      this.clockInCharge = false; // until it ticks, the internal clock keeps playing
      logger('[cyclist] following external clock, internal clock plays until it ticks');
      return;
    }
    const cps = this.clockSource.cps;
    this.clockSource = null;
    this.clockInCharge = false;
    if (Number.isFinite(cps) && cps > 0) {
      this.cps = cps;
    }
    this.num_ticks_since_cps_change = 0;
    logger('[cyclist] back to internal clock');
  }
  log(begin, end, haps) {
    const onsets = haps.filter((h) => h.hasOnset());
    console.log(`${begin.toFixed(4)} - ${end.toFixed(4)} ${Array(onsets.length).fill('I').join('')}`);
  }
}
