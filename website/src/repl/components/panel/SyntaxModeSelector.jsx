import React from 'react';
import { syntaxModes } from '../../../settings.mjs';
import { SelectInputDuplicate } from '@src/repl/components/panel/SettingsTab';

// Allows the user to switch between Strudel's own JS syntax and real
// Tidal-Haskell syntax (see @strudel/tidal + hs2js).
export function SyntaxModeSelector({ target, onChange, isDisabled }) {
  const onTargetChange = (target) => {
    onChange(target);
  };
  const options = new Map([
    [syntaxModes.strudel, syntaxModes.strudel],
    [syntaxModes.tidal, syntaxModes.tidal],
  ]);
  return (
    <div className="flex flex-col gap-1">
      <SelectInputDuplicate isDisabled={isDisabled} options={options} value={target} onChange={onTargetChange} />
      {target === syntaxModes.tidal && (
        <div>
          <p className="text-sm italic">
            ⚠ Experimental: real Tidal-Haskell syntax. <code>slider(...)</code> widgets aren't
            rendered in this mode yet, and mini-notation locations aren't highlighted while
            playing.
          </p>
        </div>
      )}
    </div>
  );
}
