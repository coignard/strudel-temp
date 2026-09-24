import { useEffect, useRef, useState } from 'react';

// strudel names for the standard gamepad button layout, see buttonMap in
// @strudel/gamepad/gamepad.mjs (index 16 = home, not mapped by strudel)
const buttonNames = [
  'a',
  'b',
  'x',
  'y',
  'lb',
  'rb',
  'lt',
  'rt',
  'back',
  'start',
  'l3',
  'r3',
  'up',
  'down',
  'left',
  'right',
  'home',
];
const axisNames = ['x1', 'y1', 'x2', 'y2'];
// the names btnSequence() logs for each button index (first alias in buttonMap)
const sequenceNames = [
  'a',
  'b',
  'x',
  'y',
  'lb',
  'rb',
  'lt',
  'rt',
  'back',
  'start',
  'l3',
  'r3',
  'u',
  'd',
  'l',
  'r',
  'home',
];
const MAX_PRESSES = 12;

export function GamepadDisplay() {
  const [pads, setPads] = useState([]);
  const [presses, setPresses] = useState([]);
  const [lastEvent, setLastEvent] = useState(null);
  const [polling, setPolling] = useState(false);
  const lastSignature = useRef('');
  const prevButtonValues = useRef({});
  const pressesRef = useRef([]);
  const lastPressTime = useRef(0);

  useEffect(() => {
    let raf;
    setPolling(true);
    const poll = () => {
      const gamepads = Array.from(navigator.getGamepads?.() || []).filter(Boolean);
      // record button presses (rising edges), like ButtonSequenceDetector does
      let pressesChanged = false;
      gamepads.forEach((gp) => {
        gp.buttons.forEach((b, i) => {
          const key = `${gp.index}:${i}`;
          const prev = prevButtonValues.current[key] || 0;
          if (b.value === 1 && prev !== 1) {
            const now = performance.now();
            const gap = lastPressTime.current ? (now - lastPressTime.current) / 1000 : null;
            lastPressTime.current = now;
            pressesRef.current = [...pressesRef.current, { pad: gp.index, name: sequenceNames[i] ?? i, gap }].slice(
              -MAX_PRESSES,
            );
            pressesChanged = true;
          }
          prevButtonValues.current[key] = b.value;
        });
      });
      // only re-render when something actually changed
      const signature = gamepads
        .map(
          (gp) =>
            `${gp.index}:${gp.buttons.map((b) => (b.pressed ? 1 : Math.round(b.value * 100) / 100)).join(',')}|${gp.axes
              .map((a) => Math.round(a * 100) / 100)
              .join(',')}`,
        )
        .join(';');
      if (signature !== lastSignature.current || pressesChanged) {
        lastSignature.current = signature;
        if (pressesChanged) {
          setPresses(pressesRef.current);
        }
        setPads(
          gamepads.map((gp) => ({
            index: gp.index,
            id: gp.id,
            mapping: gp.mapping,
            buttons: gp.buttons.map((b) => ({ pressed: b.pressed, value: b.value })),
            axes: [...gp.axes],
          })),
        );
      }
      raf = requestAnimationFrame(poll);
    };
    const onConnected = (e) => setLastEvent(`connected: #${e.gamepad.index} ${e.gamepad.id}`);
    const onDisconnected = (e) => setLastEvent(`disconnected: #${e.gamepad.index} ${e.gamepad.id}`);
    window.addEventListener('gamepadconnected', onConnected);
    window.addEventListener('gamepaddisconnected', onDisconnected);
    raf = requestAnimationFrame(poll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('gamepadconnected', onConnected);
      window.removeEventListener('gamepaddisconnected', onDisconnected);
    };
  }, []);

  const supported = typeof navigator !== 'undefined' && 'getGamepads' in navigator;

  return (
    <div className="rounded-md border border-lineHighlight bg-background p-2 font-mono text-sm text-foreground">
      {!supported && <div>Gamepad API not supported in this browser.</div>}
      {supported && pads.length === 0 && (
        <div className="opacity-60">
          {polling ? 'listening for gamepads' : 'not listening'} — connect a controller and press a button on it.
          Browsers only expose gamepads to the page after a button press.
        </div>
      )}
      {pads.map((pad) => (
        <div key={pad.index} className="mb-2 last:mb-0">
          <div className="mb-1 text-xs opacity-60">
            #{pad.index} {pad.id}
            {pad.mapping ? ` (${pad.mapping})` : ''}
          </div>
          <div className="mb-2 grid grid-cols-4 gap-1 sm:grid-cols-9">
            {pad.buttons.map((button, i) => (
              <div
                key={i}
                className={cx(
                  'rounded border px-1 py-0.5 text-center',
                  button.pressed ? 'border-foreground bg-lineHighlight' : 'border-lineHighlight opacity-60',
                )}
              >
                <div className="text-xs">{buttonNames[i] ?? i}</div>
                <div className="text-xs">{button.value.toFixed(2)}</div>
              </div>
            ))}
          </div>
          <div className="grid gap-1 sm:grid-cols-2">
            {pad.axes.map((value, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="w-6 text-xs">{axisNames[i] ?? `a${i}`}</span>
                <div className="relative h-2 grow overflow-hidden rounded bg-lineHighlight">
                  <div className="absolute inset-y-0 left-1/2 w-px bg-foreground opacity-40" />
                  <div
                    className="absolute inset-y-0 bg-foreground"
                    style={{
                      left: value < 0 ? `${(1 + Math.max(-1, value)) * 50}%` : '50%',
                      width: `${Math.min(1, Math.abs(value)) * 50}%`,
                    }}
                  />
                </div>
                <span className="w-14 text-right text-xs">{value.toFixed(2)}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
      {presses.length > 0 && (
        <div className="mt-1 text-xs">
          <span className="opacity-60">recent presses (as seen by btnSequence):</span>{' '}
          {presses.map((press, i) => (
            <span key={i}>
              <span className="rounded border border-lineHighlight px-1">{press.name}</span>
              {press.gap !== null && <span className="opacity-40"> +{press.gap.toFixed(1)}s </span>}
            </span>
          ))}
        </div>
      )}
      {lastEvent && <div className="mt-1 text-xs opacity-60">last event: {lastEvent}</div>}
    </div>
  );
}

function cx(...classes) {
  return classes.filter(Boolean).join(' ');
}
