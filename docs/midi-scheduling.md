# Developing and checking MIDI scheduling

## Local setup

Run these commands from the repository root. `.nvmrc` selects Node 22; this
investigation used Node 24.15.0, which satisfies the package's Node requirement.
Use the repository's pinned pnpm version rather than a different global version:

```sh
npx --yes pnpm@10.15.0 install --frozen-lockfile
npm run dev
```

The development server prints its address, normally `http://localhost:4321/`.
Open it in Chrome and click the page before starting playback to initialize audio.
Stop the server with Ctrl+C.

To build and serve the production website:

```sh
npm run build
npm run preview
```

The preview normally runs at `http://localhost:3009/`. A locally built website is
separate from the installed strudel.cc PWA; edits here do not update that PWA.

## Tests

Generate the documentation data, then invoke Vitest directly:

```sh
npm run jsdoc-json
./node_modules/.bin/vitest run test/clockbridge.test.mjs test/midi-stop.test.mjs
./node_modules/.bin/vitest run
```

The current root `test` script passes `--version` to Vitest, so `pnpm test` does
not execute the suite. Some example tests need internet access to fetch sample
metadata. The focused clock and stop tests do not require a MIDI device.
If remote sample fetches exceed Vitest's default five-second timeout, run the
full suite with `./node_modules/.bin/vitest run --testTimeout=30000`.

## Issue #2173

The report is at <https://codeberg.org/uzu/strudel/issues/2173>.
In Chrome automation with a recording MIDI output, combining audio and MIDI
produced note-on timestamps approximately 11–12 seconds into the future.
One captured clock sample was:

| Value | Reading |
| --- | ---: |
| AudioContext.currentTime | 39.925333 s |
| Output timestamp contextTime | 27.551442 s |
| Output timestamp performanceTime | 76840.605 ms |
| performance.now() | 76841.185 ms |

The output timestamp's audio position lagged the scheduling clock by over twelve
seconds. ClockBridge carried that discrepancy into MIDI timestamps. A regression
test replays these readings through the actual clock conversion.

The fallback estimates the clock offset from `performance.now()`, `currentTime`,
and reported base/output latency when the two offset estimates disagree by more
than one second. That threshold is a conservative guard, not a measured hardware
latency. Normal output timestamps retain their existing smoothing and precision.
The [Web Audio specification](https://www.w3.org/TR/webaudio/#dom-audiocontext-getoutputtimestamp)
describes the timestamp relationship and cautions against interpreting the gap
between `currentTime` and the output position as a reliable latency measurement.

Stopping the REPL also needs to notify the existing MIDI stop listener. The
listener clears queued messages, sends All Notes Off (because clearing removes
scheduled note-offs too), and sends Stop. Page exit performs the same cleanup via
`pagehide`; forced browser termination cannot guarantee delivery of that event.

Validation of this change:

- All 1,103 tests passed, including ten new clock/stop regression checks. The
  final full run used the longer timeout above after two remote-sample tests
  timed out at five seconds in an earlier run.
- The production build, formatting, and lint checks for changed code passed.
- Chrome 156 automation against the production preview recorded maximum
  note-on lead times of 222 ms (audio first) and 184 ms (MIDI first), despite
  output timestamps still lagging the audio clock by about ten seconds.
- Both browser scenarios confirmed that stopping the REPL clears the MIDI queue.

## Hardware check

Use the local site with the intended MIDI device connected:

```javascript
// $: note("c2").midi('Elektron Analog Rytm MKII').midichan(3);
$: s("blip");
```

1. Start audio, uncomment the MIDI line, and evaluate again. MIDI should enter on
   the next scheduled event without a many-second delay.
2. Stop, start with only the MIDI line, then add the audio line and evaluate.
   MIDI should remain synchronized.
3. Stop playback. New MIDI notes should stop and sounding notes should release.
4. Repeat and close the page. Check that queued notes do not continue afterward.

Automated MIDI capture verifies scheduling and cleanup calls, not the sound or
behavior of the physical Elektron device. Complete this hardware check before
considering the device-specific report fully verified.
