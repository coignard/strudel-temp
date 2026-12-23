import { noteToMidi } from '@strudel/core';
import { midicontrolMap, mapCC } from './midi.mjs';

export async function renderPatternMidi(
  pattern,
  cps,
  begin,
  end,
  ticksPerBeat,
  beatsPerCycle,
  downloadName = undefined,
) {
  let haps = pattern
    .queryArc(begin, end, { _cps: cps })
    .sort((a, b) => a.whole.begin.valueOf() - b.whole.begin.valueOf());

  const events = Tracks();

  const ticksPerCycle = ticksPerBeat * beatsPerCycle;
  const endtick = end * ticksPerCycle;

  const tempo = Math.round(1000000 / (cps * beatsPerCycle));
  events.add(0, 0, [0xff, 0x51, 0x03, tempo >> 16, (tempo >> 8) & 0xff, tempo & 0xff]);

  const utf8enc = new TextEncoder();

  for (const hap of haps) {
    const v = hap.value;
    const b = Math.round(hap.whole.begin.valueOf() * ticksPerCycle) | 0;
    const channel = ((v.midichan ?? 1) - 1) & 15;
    const t = Number.isInteger(v.miditrack) ? v.miditrack : 0;

    // META EVENTS HANDLER
    if (Number.isFinite(v.midimetaNum) && v.midimetaVal !== undefined) {
      const prefix = [0xff, v.midimetaNum];
      switch (v.midimetaNum) {
        case 0x00: // Sequence Number
          if (Number.isFinite(v.midimetaVal))
            events.add(t, b, prefix.concat([2, v.midimetaVal >> 8, v.midimetaVal & 0x7f]));
          break;

        case 0x01: // Text
        case 0x02: // Copyright Notice
        case 0x03: // Sequence / Track Name
        case 0x04: // Instrument Name
        case 0x05: // Lyric
        case 0x06: // Marker
        case 0x07: // Cue Point
        case 0x08: // Program Name
        case 0x09: // Device Name
          if (typeof v.midimetaVal === 'string') {
            const mex = Array.from(utf8enc.encode(v.midimetaVal));
            events.add(t, b, prefix.concat(vlq(mex.length), mex));
          }
          break;

        case 0x20: // Midi Channel Prefix
        case 0x21: // Midi Port
          if (Number.isFinite()) events.add(t, b, prefix.concat([1, v.midimetaVal & 0x7f]));
          break;

        case 0x58: // Time Signature
          if (Array.isArray(v.midimetaVal) && v.midimetaVal.length > 0) {
            const nn = clampnorm(v.midimetaVal[0], 1, 127);
            const dd = clampnorm(v.midimetaVal[1] ?? 2, 1, 127);
            const cc = clampnorm(v.midimetaVal[2] ?? 24, 1, 127);
            const bb = clampnorm(v.midimetaVal[3] ?? 8, 1, 127);
            events.add(t, b, prefix.concat([4, nn, dd, cc, bb]));
          }
          break;

        case 0x59: // Key Signature
          if (Array.isArray(v.midimetaVal) && v.midimetaVal.length > 0) {
            const sf = clampnorm(v.midimetaVal[0], -7, 7);
            const mi = clampnorm(v.midimetaVal[1] ?? 0, 0, 1);
            events.add(t, b, prefix.concat([2, sf < 0 ? 256 - sf : sf, mi]));
          }
          break;

        case 0x7f: // Sequencer-Specific
          if (Array.isArray(v.midimetaVal) && v.midimetaVal.length > 0) {
            const mex = v.midimetaVal;
            events.add(t, b, prefix.concat(vlq(mex.length), mex));
          }
          break;
      }
    }

    const midimap = v.midimap ?? 'default';
    if (midicontrolMap.has(midimap)) {
      const ccs = mapCC(midicontrolMap.get(midimap), v);
      ccs.forEach(({ ccn, ccv }) => events.add(t, b, [0xb0 | channel, ccn & 0x7f, clampnorm(ccv, 0, 1, 127) & 0x7f]));
    }

    if (Number.isFinite(v.ccn) && Number.isFinite(v.ccv)) {
      events.add(t, b, [0xb0 | channel, v.ccn & 0x7f, clampnorm(v.ccv, 0, 1, 127) & 0x7f]); // CONTROL CHANGE
    }

    if (Number.isFinite(v.progNum)) {
      events.add(t, b, [0xc0 | channel, v.progNum & 0x7f]); // PROGRAM CHANGE
    }

    if (Number.isFinite(v.miditouch)) {
      const touch = clampnorm(v.miditouch, 0, 1, 127);
      events.add(t, b, [0xd0 | channel, touch & 0x7f]); // CHANNEL AFTERTOUCH
    }

    if (Number.isFinite(v.midibend)) {
      const bend = clampnorm(v.midibend, -1, 1, 8191) + 8192;
      events.add(t, b, [0xe0 | channel, bend & 0x7f, bend >> 7]); // PITCH BEND
    }

    if (v.sysexid !== undefined && v.sysexdata !== undefined) {
      const mex = (Array.isArray(v.sysexid) ? v.sysexid : [v.sysexid]).concat(
        Array.isArray(v.sysexdata) ? v.sysexdata : [v.sysexdata],
        [0xf7],
      );
      events.add(t, b, [0xf0].concat(vlq(mex.length), mex)); // SYSEX MESSAGE
    }

    if (v.note !== undefined) {
      const velocity = Number(v.gain ?? 1) * Number(v.velocity ?? 1);
      const clip = Number(v.clip ?? 1);
      if (clip > 0 && velocity > 0) {
        const bytevel = clampnorm(velocity, 0, 1, 127) & 0x7f;

        events.add(t, b, [0x90 | channel, noteToMidi(v.note), bytevel]); // NOTE ON

        let e = b + (Math.round((hap.whole.end.valueOf() - hap.whole.begin.valueOf()) * clip * ticksPerCycle) | 0);

        if (e > endtick) e = endtick; // Don't let notes ring outside the export range

        events.add(t, e, [0x80 | channel, noteToMidi(v.note), bytevel]); // NOTE OFF
      }
    }
  }

  events.addAll(endtick, [0xff, 0x2f, 0x00]); // END OF TRACK

  const result = events.iterate();
  let buffersize = 14 + 8 * result.length;
  result.forEach((track) => {
    buffersize += track.length;
  });

  const midBuffer = new ArrayBuffer(buffersize);
  const view = CursorDataView(midBuffer);

  view.setUint32(0x4d546864); // MThd
  view.setUint32(6); // length = 6
  view.setUint16(1); // midi type = 1
  view.setUint16(result.length); // number of tracks
  view.setUint16(ticksPerBeat); // number of ticks per beat

  result.forEach((track) => {
    view.setUint32(0x4d54726b); // MTrk
    view.setUint32(track.length); // track length
    track.forEach((v) => view.setUint8(v)); // track data
  });

  const blob = new Blob([midBuffer], { type: 'audio/midi' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  downloadName = downloadName ? `${downloadName}.mid` : `${new Date().toISOString()}.mid`;
  a.download = `${downloadName}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function clampnorm(val, min, max, norm = 1) {
  return Math.round(Math.min(Math.max(val, min), max) * norm);
}

function vlq(v) {
  let b = [v & 0x7f];
  while (v > 0x7f) {
    v = v >> 7;
    b.push(0x80 | (v & 0x7f));
  }
  return b.reverse();
}

function Tracks() {
  const tracks = [];
  const zerodelta = [0 | 0];

  return {
    add: (track, time, bytearray) => {
      if (tracks[track] === undefined) tracks[track] = [];
      const sparse = tracks[track];

      if (sparse[time] === undefined) sparse[time] = [];
      sparse[time].push(bytearray);
    },
    addAll: (time, bytearray) => {
      tracks.forEach((sparse) => {
        if (sparse[time] === undefined) sparse[time] = [];
        sparse[time].push(bytearray);
      });
    },
    iterate: () => {
      const result = [];
      tracks.forEach((sparse) => {
        const bytes = [];
        let last = 0 | 0;
        sparse.forEach((v, i) => {
          let b = vlq(i - last);

          v.forEach((message) => {
            bytes.push(b);
            bytes.push(...message);
            b = zerodelta;
          });

          last = i;
        });
        result.push(bytes);
      });
      return result;
    },
    tracks: () => tracks,
  };
}

function CursorDataView(buffer) {
  const view = new DataView(buffer);
  let cursor = 0 | 0;

  return {
    setUint32: (number) => {
      view.setUint32(cursor, number);
      cursor += 4;
    },
    setUint16: (number) => {
      view.setUint16(cursor, number);
      cursor += 2;
    },
    setUint8: (number) => {
      view.setUint8(cursor, number);
      cursor += 1;
    },
  };
}
