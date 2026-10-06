/*
clockfollower.mjs - estimates tempo and position from an incoming MIDI clock (no WebMIDI in here), as a clock source for the scheduler
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/midi/clockfollower.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

export const MIDI_SONG_POSITION = 0xf2;
export const MIDI_CLOCK = 0xf8;
export const MIDI_START = 0xfa;
export const MIDI_CONTINUE = 0xfb;
export const MIDI_STOP = 0xfc;

export const CLOCKS_PER_QUARTER = 24; // MIDI timing clock runs at 24 ppq
export const CLOCKS_PER_MIDI_BEAT = 6; // song position pointer counts 16th notes

// true for the bytes the follower cares about
export function isClockMessage(status) {
  return (
    status === MIDI_CLOCK ||
    status === MIDI_START ||
    status === MIDI_CONTINUE ||
    status === MIDI_STOP ||
    status === MIDI_SONG_POSITION
  );
}

/**
 * least squares line through (time, index) samples: index(t) = a + b * (t - t0).
 * the slope b is the clock rate in ticks per second.
 */
export function fitLine(samples) {
  const n = samples.length;
  const t0 = samples[0].t;
  let sx = 0;
  let sy = 0;
  for (const { t, n: y } of samples) {
    sx += t - t0;
    sy += y;
  }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0;
  let sxy = 0;
  for (const { t, n: y } of samples) {
    const dx = t - t0 - mx;
    sxx += dx * dx;
    sxy += dx * (y - my);
  }
  if (sxx === 0) {
    return null;
  }
  const b = sxy / sxx;
  const a = my - b * mx;
  return { t0, a, b };
}

export class MidiClockFollower {
  /**
   * @param {object} options
   * @param {number} options.beatsPerCycle how many quarter notes make one cycle, 4 = one 4/4 bar per cycle
   * @param {number} options.window how many of the latest clocks the tempo and phase are fitted on:
   *   longer smooths jitter, shorter follows tempo ramps with less lag (the fit lags a ramp by half a window)
   * @param {number} options.stallSeconds a clock gap longer than this (and than 8 clocks) means the leader went away
   * @param {function} options.onChange called with ('start' | 'stop' | 'continue' | 'position' | 'lock' | 'stall' | 'tempo', follower)
   * @param {number} options.tempoResolution report a 'tempo' change once it moved by this many bpm
   */
  constructor({
    beatsPerCycle = 4,
    window = 24,
    stallSeconds = 1,
    onChange,
    tempoResolution = 1,
    nudge = 0,
    shift = 0,
  } = {}) {
    this.beatsPerCycle = beatsPerCycle;
    this.nudge = nudge; // seconds added to every trigger time, read by the scheduler
    this._shift = shift; // quarter notes added to the position, for lining up by ear
    this.window = Math.max(2, Math.floor(window));
    this.stallSeconds = stallSeconds;
    this.onChange = onChange;
    this.tempoResolution = tempoResolution;
    this.generation = 0;
    this.reset();
  }

  reset() {
    this.samples = []; // the latest { t, n } clocks, n = running count of all clocks received
    this.fit = null; // see fitLine
    this.nNext = 0; // count of clocks received so far
    this.kNext = 0; // position (in clocks since start) the next clock will have
    this.armed = false; // a start / song position has set kNext and no clock has confirmed it yet
    this.stopped = false; // transport stopped by the leader
    this.running = false; // last result of isRunning
    this.lastTime = undefined; // time of the last clock
    this.reportedBpm = undefined;
  }

  // a clock stream says nothing about which beat or bar it is on, so joining one already running
  // needs an offset found by ear. moving it is a relocation like a song position jump, hence the
  // generation bump: without it the scheduler would keep its old window and burst or go quiet
  get shift() {
    return this._shift;
  }
  set shift(beats) {
    if (beats === this._shift) {
      return;
    }
    this._shift = beats;
    this.generation++;
  }
  get shiftClocks() {
    return this.shift * CLOCKS_PER_QUARTER;
  }
  get ticksPerCycle() {
    return CLOCKS_PER_QUARTER * this.beatsPerCycle;
  }
  // clocks per second from the fit
  get rate() {
    return this.fit ? this.fit.b : 0;
  }
  get cps() {
    return this.rate / this.ticksPerCycle;
  }
  get bpm() {
    return (this.rate / CLOCKS_PER_QUARTER) * 60;
  }
  // position in cycles of the clock the leader is at (held while stopped)
  get position() {
    const clocks = this.armed ? this.kNext : Math.max(0, this.kNext - 1);
    return (clocks + this.shiftClocks) / this.ticksPerCycle;
  }
  // clocks of silence after which the leader counts as gone
  get stallThreshold() {
    return Math.max(this.stallSeconds, 8 / (this.rate || CLOCKS_PER_QUARTER * 2));
  }

  /**
   * feed one complete MIDI message with the time it arrived, in the scheduler's seconds.
   * returns true when the message was one the follower uses.
   */
  feed(bytes, time) {
    const status = bytes[0];
    switch (status) {
      case MIDI_CLOCK:
        return this.clock(time);
      case MIDI_START:
        this.jump(0);
        this.stopped = false;
        this.emit('start');
        return true;
      case MIDI_CONTINUE:
        this.stopped = false;
        this.emit('continue');
        return true;
      case MIDI_STOP:
        this.stopped = true;
        this.emit('stop');
        return true;
      case MIDI_SONG_POSITION: {
        const midiBeats = (bytes[1] & 0x7f) | ((bytes[2] & 0x7f) << 7);
        this.jump(midiBeats * CLOCKS_PER_MIDI_BEAT);
        this.emit('position');
        return true;
      }
      default:
        return false;
    }
  }

  // the next clock will be at this position
  jump(clocks) {
    this.kNext = clocks;
    this.armed = true;
    this.generation++;
  }

  clock(time) {
    if (!Number.isFinite(time)) {
      return false;
    }
    if (this.lastTime !== undefined) {
      if (time <= this.lastTime) {
        return false; // out of order or duplicate timestamp
      }
      if (time - this.lastTime > this.stallThreshold) {
        // the leader was away: the old clocks say nothing about the tempo now. position is kept
        this.samples = [];
        this.fit = null;
      }
    }
    this.samples.push({ t: time, n: this.nNext });
    if (this.samples.length > this.window) {
      this.samples.shift();
    }
    this.lastTime = time;
    this.nNext++;
    if (!this.stopped) {
      // position only advances while the transport runs; a stopped leader may keep sending clocks
      this.kNext++;
      this.armed = false;
    }
    this.fit = this.samples.length >= 2 ? fitLine(this.samples) : null;
    if (this.fit) {
      if (this.reportedBpm === undefined) {
        this.reportedBpm = this.bpm;
      } else if (Math.abs(this.bpm - this.reportedBpm) >= this.tempoResolution) {
        this.reportedBpm = this.bpm;
        this.emit('tempo');
      }
    }
    return true;
  }

  // position offset between the running clock count and the musical position, in clocks
  get offset() {
    return this.kNext - this.nNext;
  }

  // the device went away, so whatever it last said about the transport no longer holds. without
  // this a stop followed by an unplug would leave the scheduler holding for a leader that is gone
  leaderGone() {
    this.stopped = false;
  }
  // has the leader stopped the transport? tells a stop apart from the clock simply going away
  isStopped() {
    return this.stopped;
  }
  // is the leader running at this time? false before a lock, while stopped, and once the clock stalls
  isRunning(now) {
    const stalled = this.fit && now - this.lastTime > this.stallThreshold;
    const running = !!this.fit && !this.stopped && !stalled;
    if (running !== this.running) {
      this.running = running;
      if (running) {
        this.reportedBpm = this.bpm;
        this.emit('lock');
      } else if (stalled) {
        this.emit('stall');
      }
    }
    return running;
  }

  // cycles at the given time, extrapolating the fitted line (held while stopped / unlocked)
  cycleAt(time) {
    if (!this.fit || this.stopped) {
      return this.position;
    }
    const index = this.fit.a + this.fit.b * (time - this.fit.t0);
    return (index + this.offset + this.shiftClocks) / this.ticksPerCycle;
  }

  // time at which the given cycle happens, inverse of cycleAt
  timeAt(cycle) {
    if (!this.fit) {
      return NaN;
    }
    const index = Number(cycle) * this.ticksPerCycle - this.offset - this.shiftClocks;
    return this.fit.t0 + (index - this.fit.a) / this.fit.b;
  }

  emit(type) {
    this.onChange?.(type, this);
  }
}
