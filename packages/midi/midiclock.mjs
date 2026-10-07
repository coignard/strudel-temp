/*
midiclock.mjs - follow an incoming MIDI clock
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/midi/midiclock.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { WebMidi } from 'webmidi';
import { getClockSource, isPattern, logger, setClockSource, silence, wakeScheduler } from '@strudel/core';
import { getAudioContext, getClockBridge } from '@strudel/webaudio';
import { enableWebMidi } from './midi.mjs';
import { getDevice, getMidiDeviceNamesString } from './util.mjs';
import { MidiClockFollower, isClockMessage } from './clockfollower.mjs';

// the clock being followed: { input, options, follower, device, detach }
let active = null;

const sameOptions = (a, b) =>
  a.beatsPerCycle === b.beatsPerCycle && a.window === b.window && a.stallSeconds === b.stallSeconds;

// what the audio path adds on top of the scheduled time, for lining up with nudge
function outputLatency() {
  const ctx = getAudioContext();
  const seconds = ctx.outputLatency || ctx.baseLatency;
  return seconds ? `, output latency ${Math.round(seconds * 1000)}ms` : '';
}

/**
 * Follows the MIDI clock on a MIDI input, so another device's tempo, bar position, start and stop drive
 * the scheduler. Until the clock arrives, and if it goes away, the internal clock keeps playing —
 * `waitForClock` instead stays silent until the leader's first clock, for joining a leader rather
 * than starting on your own. Pass `false` to go back to the internal clock at the last tempo.
 *
 * @name midiclock
 * @tags external_io, midi
 * @param {string | number | false} input MIDI device name or index (defaulting to 0), or false to stop following
 * @param {object} options `beatsPerCycle`, `window`, `stallSeconds`, `nudge`, `shift`, `catchup` and `waitForClock`, see the MIDI page
 * @example
 * await midiclock('IAC Driver Bus 1')
 * $: s("bd sd").bank("tr909")
 * @example
 * // two beats to the cycle
 * await midiclock('IAC Driver Bus 1', { beatsPerCycle: 2 })
 * $: note("c e g b").s("sawtooth")
 */
export async function midiclock(input, options = {}) {
  if (input === false || input === null) {
    stopFollowing();
    return silence;
  }
  if (isPattern(input)) {
    throw new Error(
      `[midi] midiclock: the input cannot be a pattern. Pass the device name with single quotes, e.g. midiclock('${
        WebMidi.inputs?.[0]?.name || 'IAC Driver Bus 1'
      }')`,
    );
  }
  await enableWebMidi();
  const {
    beatsPerCycle = 4,
    window = 24,
    stallSeconds = 1,
    nudge = 0,
    shift = 0,
    catchup = 0.2,
    waitForClock = false,
  } = options;
  const settings = { beatsPerCycle, window, stallSeconds, nudge, shift, catchup, waitForClock };
  if (active && active.input === input && sameOptions(active.options, settings)) {
    // same clock: keep the lock, nudge, shift and catchup apply as they are
    active.follower.nudge = nudge;
    active.follower.shift = shift;
    active.follower.catchup = catchup;
    active.follower.waitForClock = waitForClock;
    active.options = settings;
    if (getClockSource() !== active.follower) {
      setClockSource(active.follower);
    }
    return silence;
  }
  active?.detach();

  const state = { input, options: settings, follower: null, device: null, detach: () => {} };
  const name = () => state.device?.name ?? `${input}`;
  let lastTempoLog = 0;
  const follower = new MidiClockFollower({
    ...settings,
    onChange: (type, f) => {
      switch (type) {
        case 'lock':
          lastTempoLog = performance.now();
          logger(`[midi] clock locked: ${f.bpm.toFixed(1)} bpm from "${name()}"${outputLatency()}`);
          break;
        case 'tempo':
          if (performance.now() - lastTempoLog > 2000) {
            lastTempoLog = performance.now();
            logger(`[midi] clock: ${f.bpm.toFixed(1)} bpm`);
          }
          break;
        case 'start':
          logger('[midi] clock: start');
          break;
        case 'stop':
          logger('[midi] clock: stop');
          break;
        case 'continue':
          logger('[midi] clock: continue');
          break;
        case 'position':
          logger(`[midi] clock: song position -> cycle ${f.position.toFixed(2)}`);
          break;
      }
    },
  });
  state.follower = follower;

  let warnedClock = false;
  const listener = (e) => {
    const bytes = e.message?.rawData ?? e.data;
    if (!bytes || !isClockMessage(bytes[0])) {
      return;
    }
    // WebMIDI stamps messages in performance.now() ms, the scheduler runs on the audio clock
    const time = getClockBridge().getAudioContextTime(e.timestamp);
    if (!Number.isFinite(time)) {
      if (!warnedClock) {
        warnedClock = true;
        logger('[midi] clock message dropped: the audio clock is not running yet', 'warning');
      }
      return;
    }
    const { generation } = follower;
    const running = follower.isRunning(time);
    follower.feed(bytes, time);
    // a start, song position or lock: schedule now instead of on the next tick
    if (follower.isRunning(time) && (!running || follower.generation !== generation)) {
      wakeScheduler();
    }
  };
  const attach = (device) => {
    state.device = device;
    device.addListener('midimessage', listener);
    logger(`[midi] following the clock from "${device.name}", waiting for clock...`);
  };
  const onConnected = () => {
    if (state.device) {
      return;
    }
    const device = getDevice(input, WebMidi.inputs);
    device && attach(device);
  };
  const onDisconnected = (e) => {
    if (state.device && e.port.name === state.device.name) {
      state.device.removeListener('midimessage', listener);
      state.device = null;
      follower.leaderGone();
      logger(`[midi] clock device disconnected: ${e.port.name}, playing on the internal clock`, 'warning');
    }
  };
  WebMidi.addListener('connected', onConnected);
  WebMidi.addListener('disconnected', onDisconnected);
  state.detach = () => {
    WebMidi.removeListener('connected', onConnected);
    WebMidi.removeListener('disconnected', onDisconnected);
    state.device?.removeListener('midimessage', listener);
    state.device = null;
  };

  const device = getDevice(input, WebMidi.inputs);
  if (device) {
    attach(device);
  } else {
    logger(
      `[midi] midiclock: waiting for device "${input}", playing on the internal clock until it shows up. ` +
        `connected: ${getMidiDeviceNamesString(WebMidi.inputs) || 'none'}`,
    );
  }
  active = state;
  setClockSource(follower);
  return silence;
}

// back to the internal clock, at the leader's last tempo
function stopFollowing() {
  if (active) {
    const { follower } = active;
    active.detach();
    active = null;
    if (getClockSource() === follower) {
      setClockSource(null);
    }
  }
}
