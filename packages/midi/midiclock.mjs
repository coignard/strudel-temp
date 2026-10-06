/*
midiclock.mjs - follow an incoming MIDI clock: wires a WebMIDI input to the scheduler through a MidiClockFollower
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/midi/midiclock.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { WebMidi } from 'webmidi';
import { getClockSource, isPattern, logger, setClockSource, silence } from '@strudel/core';
import { getClockBridge } from '@strudel/webaudio';
import { enableWebMidi } from './midi.mjs';
import { getDevice, getMidiDeviceNamesString } from './util.mjs';
import { MidiClockFollower, isClockMessage } from './clockfollower.mjs';

// the one clock being followed: { input, options, follower, device, detach }
let active = null;

// the MIDI clock being followed right now, or null: { input, options, follower, device }
export function getMidiClock() {
  return active;
}

const sameOptions = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * MIDI clock in: follows the MIDI clock on a MIDI input, so another device's tempo and bar position
 * drive the scheduler. 24 clocks make a quarter note and 4 quarter notes a cycle, unless
 * `beatsPerCycle` says otherwise. Until that clock actually arrives you keep playing on the
 * internal clock at whatever `setcps` says, so hitting play always makes sound; the first clocks
 * relocate you to the sender's position. From then on start, stop, continue and song position are
 * followed and `setcps` is ignored. If the clock then goes away, playback carries on locally at its
 * last tempo rather than falling silent, and re-anchors if it comes back; only a stop from a sender
 * that is still there holds. Pass `false` to go back to the internal clock at the last tempo.
 * A tempo change is heard after about 0.3s, which is how far ahead events are scheduled.
 *
 * @name midiclock
 * @tags external_io, midi
 * @param {string | number | false} input MIDI device name or index (defaulting to 0), or false to stop following
 * @param {object} options `beatsPerCycle` (4), `window` (24, how many of the latest clocks the tempo is measured over: longer smooths jitter, shorter follows tempo ramps closer), `stallSeconds` (1, a longer gap in the clock holds playback), `nudge` (0, seconds to shift playback later or earlier against the sender, to trim the audio path), `shift` (0, quarter notes to move the position by: a clock stream carries no bar or beat, so joining one already running needs lining up by ear)
 * @example
 * await midiclock('IAC Driver Bus 1')
 * $: s("bd sd").bank("tr909")
 * @example
 * // one cycle per quarter note pair
 * await midiclock('IAC Driver Bus 1', { beatsPerCycle: 2 })
 * $: note("c e g b").s("sawtooth")
 */
export async function midiclock(input, options = {}) {
  if (input === false || input === null || input === 'off') {
    return midiclockOff();
  }
  if (isPattern(input)) {
    throw new Error(
      `[midi] midiclock: the input cannot be a pattern. Pass the device name with single quotes, e.g. midiclock('${
        WebMidi.inputs?.[0]?.name || 'IAC Driver Bus 1'
      }')`,
    );
  }
  await enableWebMidi();
  const { beatsPerCycle = 4, window = 24, stallSeconds = 1, nudge = 0, shift = 0 } = options;
  const settings = { beatsPerCycle, window, stallSeconds, nudge, shift };
  if (active && active.input === input && sameOptions({ ...active.options, nudge, shift }, settings)) {
    // nudge and shift are for lining up by ear, so they take effect without dropping the lock
    active.follower.nudge = nudge;
    active.follower.shift = shift;
    active.options = settings;
    // re-evaluating the same code keeps the lock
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
          logger(`[midi] clock locked: ${f.bpm.toFixed(1)} bpm from "${name()}"`);
          break;
        case 'tempo':
          if (performance.now() - lastTempoLog > 2000) {
            lastTempoLog = performance.now();
            logger(`[midi] clock: ${f.bpm.toFixed(1)} bpm`);
          }
          break;
        case 'stall':
          logger(`[midi] clock from "${name()}" stopped arriving, playing on the internal clock`, 'warning');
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
    // WebMIDI stamps messages in performance.now() ms; the scheduler runs on the audio context clock
    const time = getClockBridge().getAudioContextTime(e.timestamp);
    if (!Number.isFinite(time)) {
      if (!warnedClock) {
        warnedClock = true;
        logger('[midi] clock message dropped: the audio clock is not running yet', 'warning');
      }
      return;
    }
    follower.feed(bytes, time);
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
      logger(
        `[midi] clock device disconnected: ${e.port.name}, playing on the internal clock until it comes back`,
        'warning',
      );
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

// back to the internal clock, at the leader's last tempo. Same as midiclock(false)
export function midiclockOff() {
  if (active) {
    const { follower } = active;
    active.detach();
    active = null;
    if (getClockSource() === follower) {
      setClockSource(null);
    }
  }
  return silence;
}
