/*
clockfollower.mjs - tempo and position from an incoming MIDI clock, as a clock source for the scheduler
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
   * @param {number} options.beatsPerCycle quarter notes per cycle
   * @param {number} options.window how many of the latest clocks the tempo is fitted on
   * @param {number} options.stallSeconds a gap in the clock longer than this means the leader went away
   * @param {number} options.nudge seconds added to every trigger time
   * @param {number} options.shift quarter notes added to the position
   * @param {number} options.catchup seconds the beat a start landed on may be late and still play
   * @param {boolean} options.waitForClock stay silent until the leader's first clock, instead of
   *   playing on the internal clock while it is not there yet
   * @param {function} options.onChange called with ('start' | 'stop' | 'continue' | 'position' | 'lock' | 'tempo', follower)
   * @param {number} options.tempoResolution bpm the tempo has to move by to report a 'tempo' change
   */
  constructor({
    beatsPerCycle = 4,
    window = 24,
    stallSeconds = 1,
    onChange,
    tempoResolution = 1,
    nudge = 0,
    shift = 0,
    catchup = 0.2,
    waitForClock = false,
  } = {}) {
    this.waitForClock = waitForClock;
    this.heard = false; // a leader has run at least once
    this.beatsPerCycle = beatsPerCycle;
    this.nudge = nudge;
    this.catchup = catchup;
    this._shift = shift;
    this.window = Math.max(2, Math.floor(window));
    this.stallSeconds = stallSeconds;
    this.onChange = onChange;
    this.tempoResolution = tempoResolution;
    this.generation = 0;
    this.reset();
  }

  reset() {
    this.samples = []; // the latest { t, n } clocks, n counts every clock received
    this.fit = null; // see fitLine
    this.lastRate = 0; // clocks per second of the last fit
    this.nNext = 0; // clocks received so far
    this.kNext = 0; // position of the next clock, in clocks
    this.armed = false; // a start / song position set kNext and no clock has followed yet
    this.stopped = false; // transport stopped by the leader
    this.resync = false; // started after the clock went quiet: wait for the next clock
    this.jumpCycle = undefined; // where the last start / song position put the leader
    this.lastTime = undefined; // time of the last clock
    this.reportedBpm = undefined;
  }

  // moving the position is a jump, so the scheduler re-anchors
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

  /**
   * feed one complete MIDI message with the time it arrived, in the scheduler's seconds.
   * returns true when the message was one the follower uses.
   */
  feed(bytes, time) {
    const running = this.isRunning(time);
    const used = this.handle(bytes, time);
    if (used && !running && this.isRunning(time)) {
      this.heard = true;
      this.reportedBpm = this.bpm;
      this.emit('lock');
    }
    return used;
  }

  handle(bytes, time) {
    const status = bytes[0];
    switch (status) {
      case MIDI_CLOCK:
        return this.clock(time);
      case MIDI_START:
        this.jump(0);
        this.resume(time);
        this.emit('start');
        return true;
      case MIDI_CONTINUE:
        this.resume(time);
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
    this.jumpCycle = this.position;
    this.generation++;
  }

  resume(time) {
    this.stopped = false;
    // a leader that went quiet while stopped: its old clocks say nothing about when the next one comes
    if (this.lastTime !== undefined && time - this.lastTime > 2 / this.rate) {
      this.resync = true;
    }
  }

  clock(time) {
    if (!Number.isFinite(time)) {
      return false;
    }
    if (this.lastTime !== undefined) {
      if (time <= this.lastTime) {
        return false; // out of order or duplicate timestamp
      }
      if (this.resync || time - this.lastTime > this.stallSeconds) {
        // the clock went quiet: start a new fit, the position is kept
        this.samples = [];
        this.resync = false;
      }
    }
    this.samples.push({ t: time, n: this.nNext });
    if (this.samples.length > this.window) {
      this.samples.shift();
    }
    this.lastTime = time;
    this.nNext++;
    if (!this.stopped) {
      // a stopped leader may keep sending clocks, the position only moves while it runs
      this.kNext++;
      this.armed = false;
    }
    if (this.samples.length >= 2) {
      this.fit = fitLine(this.samples);
      this.lastRate = this.fit.b;
    } else {
      // one clock has no tempo of its own: keep the last one until the next clock
      this.fit = this.lastRate ? { t0: time, a: this.samples[0].n, b: this.lastRate } : null;
    }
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

  // the device went away: forget its transport and tempo, so nothing holds for it
  leaderGone() {
    this.stopped = false;
    this.resync = false;
    this.fit = null;
    this.samples = [];
  }
  // armed with waitForClock and no leader heard yet: hold rather than play locally
  get waiting() {
    return this.waitForClock && !this.heard;
  }
  // stopped by the leader, or started and waiting for its first clock: hold
  isStopped() {
    return this.stopped || this.resync;
  }
  // is the leader running at this time? not before it has a tempo, while stopped, or once the clock stalls
  isRunning(now) {
    return !!this.fit && !this.isStopped() && now - this.lastTime <= this.stallSeconds;
  }

  // cycles at the given time, extrapolating the fitted line (held while stopped / unlocked)
  cycleAt(time) {
    if (!this.fit || this.isStopped()) {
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
