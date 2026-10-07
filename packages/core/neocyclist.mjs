/*
neocyclist.mjs - event scheduler like cyclist, except recieves clock pulses from clockworker in order to sync across multiple instances.
Copyright (C) 2022 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/core/neocyclist.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { anchorCycle, catchUpTime } from './clocksource.mjs';
import { logger } from './logger.mjs';
import { ClockCollator, cycleToSeconds } from './util.mjs';

// how far ahead of a worker tick the external clock path queries, same as the cyclist's clock
const EXTERNAL_LOOKAHEAD = 0.2;

export class NeoCyclist {
  constructor({ onTrigger, onToggle, getTime }) {
    this.started = false;
    this.cps = 0.5;
    this.getTime = getTime; // get absolute time
    this.time_at_last_tick_message = 0;
    // the clock of the worker and the audio context clock can drift apart over time
    // aditionally, the message time of the worker pinging the callback to process haps can be inconsistent.
    // we need to keep a rolling average of the time difference between the worker clock and audio context clock
    // in order to schedule events consistently.
    this.collator = new ClockCollator({ getTargetClockTime: getTime });
    this.onToggle = onToggle;
    this.latency = 0.1; // fixed trigger time offset
    this.cycle = 0;
    this.lastEnd = 0; // query end of the last tick, only used when following an external clock
    this.clockSource = null; // external clock source, see Cyclist.setClockSource
    this.clockGeneration = undefined; // generation of the clock source on the last tick
    this.clockInCharge = false; // is the external clock driving right now?
    this.id = Math.round(Date.now() * Math.random());
    this.worker = new SharedWorker(new URL('./clockworker.js', import.meta.url));
    this.worker.port.start();
    this.channel = new BroadcastChannel('strudeltick');
    const tickCallback = (payload) => {
      const { cps, begin, end, cycle, time } = payload;
      const currentTime = this.collator.calculateOffset(time) + time;
      if (followingExternal(currentTime)) {
        // the worker is only a metronome here, time and cycles come from the external clock
        this.processExternal(currentTime);
      } else {
        this.cps = cps;
        this.cycle = cycle;
        processHaps(begin, end, currentTime);
      }
      this.time_at_last_tick_message = currentTime;
    };

    // is the external clock in charge this tick?
    const followingExternal = (currentTime) => {
      const source = this.clockSource;
      if (!source) {
        return false;
      }
      if (source.isRunning(currentTime) || source.waiting || (this.clockInCharge && source.isStopped?.())) {
        return true;
      }
      if (this.clockInCharge) {
        // clock gone: hand back to the worker at its last tempo and position
        this.clockInCharge = false;
        this.clockGeneration = undefined;
        if (Number.isFinite(this.cps) && this.cps > 0) {
          this.sendMessage('cpschange', { cps: this.cps });
        }
        this.setCycle(this.lastEnd);
        logger('[cyclist] external clock lost, back on the internal clock', 'warning');
      }
      return false;
    };

    this.processExternal = (currentTime) => {
      const source = this.clockSource;
      if (this.started === false || !source.isRunning(currentTime)) {
        return; // stopped, stalled, or waiting for the leader's first clock: hold
      }
      this.clockInCharge = true;
      this.cps = source.cps;
      this.cycle = source.cycleAt(currentTime);
      const nudge = source.nudge ?? 0;
      if (source.generation !== this.clockGeneration) {
        // jumped, or just took over from the worker
        this.clockGeneration = source.generation;
        this.lastEnd = anchorCycle(source, currentTime - nudge);
      }
      const begin = this.lastEnd;
      const end = Math.max(begin, source.cycleAt(currentTime + EXTERNAL_LOOKAHEAD));
      this.lastEnd = end;
      if (end <= begin) {
        return;
      }
      const haps = this.pattern.queryArc(begin, end, { _cps: this.cps, cyclist: 'neocyclist' });
      haps.forEach((hap) => {
        if (hap.hasOnset()) {
          const time = source.timeAt(hap.whole.begin) + nudge;
          // 0.01 is the cyclist clock's minLatency
          const targetTime = catchUpTime(hap, time, this.getTime(), source.jumpCycle, 0.01);
          if (targetTime === undefined) {
            return;
          }
          const duration = cycleToSeconds(hap.duration, this.cps);
          onTrigger?.(hap, 0, duration, this.cps, targetTime);
        }
      });
    };

    const processHaps = (begin, end, currentTime) => {
      if (this.started === false) {
        return;
      }
      const haps = this.pattern.queryArc(begin, end, { _cps: this.cps, cyclist: 'neocyclist' });
      haps.forEach((hap) => {
        if (hap.hasOnset()) {
          const timeUntilTrigger = cycleToSeconds(hap.whole.begin - this.cycle, this.cps);
          const targetTime = timeUntilTrigger + currentTime + this.latency;
          const duration = cycleToSeconds(hap.duration, this.cps);
          onTrigger?.(hap, 0, duration, this.cps, targetTime);
        }
      });
    };

    // receive messages from worker clock and process them
    this.channel.onmessage = (message) => {
      if (!this.started) {
        return;
      }
      const { payload, type } = message.data;

      switch (type) {
        case 'tick': {
          tickCallback(payload);
        }
      }
    };
  }
  sendMessage(type, payload) {
    this.worker.port.postMessage({ type, payload, id: this.id });
  }

  // see Cyclist.wake
  wake() {
    const now = this.getTime();
    if (this.started && this.clockSource?.isRunning(now)) {
      this.processExternal(now);
    }
  }

  now() {
    if (this.clockInCharge) {
      return this.clockSource.cycleAt(this.getTime());
    }
    const gap = (this.getTime() - this.time_at_last_tick_message) * this.cps;
    return this.cycle + gap;
  }
  setCps(cps = 1) {
    if (this.clockInCharge) {
      if (!this.warnedCps) {
        this.warnedCps = true;
        logger('[cyclist] setcps is ignored while following an external clock', 'warning');
      }
      return;
    }
    this.sendMessage('cpschange', { cps });
  }
  // follow an external clock source, see Cyclist.setClockSource. only this tab follows it, the
  // others keep the worker's clock
  setClockSource(source) {
    source = source ?? null;
    if (source === this.clockSource) {
      return;
    }
    if (source) {
      this.clockSource = source;
      this.clockGeneration = undefined;
      this.clockInCharge = false; // the worker's clock plays until the source runs
      this.warnedCps = false;
      logger('[cyclist] following external clock');
      return;
    }
    // back to the worker's clock, at the external tempo and position
    const { cps } = this.clockSource;
    this.clockInCharge = false;
    this.clockSource = null;
    if (Number.isFinite(cps) && cps > 0) {
      this.setCps(cps);
    }
    this.setCycle(this.lastEnd);
    logger('[cyclist] back to internal clock');
  }
  setCycle(cycle) {
    this.sendMessage('setcycle', { cycle });
  }
  setStarted(started) {
    this.sendMessage('toggle', { started });
    this.started = started;
    this.onToggle?.(started);
  }
  start() {
    logger('[cyclist] start');
    this.clockGeneration = undefined;
    this.setStarted(true);
  }
  stop() {
    logger('[cyclist] stop');
    this.collator.reset();
    this.setStarted(false);
  }
  setPattern(pat, autostart = false) {
    this.pattern = pat;
    if (autostart && !this.started) {
      this.start();
    }
  }

  log(begin, end, haps) {
    const onsets = haps.filter((h) => h.hasOnset());
    console.log(`${begin.toFixed(4)} - ${end.toFixed(4)} ${Array(onsets.length).fill('I').join('')}`);
  }
}
