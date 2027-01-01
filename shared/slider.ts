export interface Slider {
  row: HTMLElement;
  value: number;
}

/** A labeled slider. `onInput` runs while dragging, `onDone` once the value is settled. */
export function createSlider(
  label: string,
  [min, max, step]: [number, number, number],
  onInput: (value: number) => void,
  onDone: (value: number) => void,
): Slider {
  const row = document.createElement('label');
  row.className = 'slider';
  const track = document.createElement('span');
  track.className = 'track';
  const input = document.createElement('input');
  Object.assign(input, { type: 'range', min: String(min), max: String(max), step: String(step) });
  const paint = () => track.style.setProperty('--part', String((input.valueAsNumber - min) / (max - min)));
  input.addEventListener('input', () => {
    paint();
    onInput(input.valueAsNumber);
  });
  input.addEventListener('change', () => onDone(input.valueAsNumber));
  track.append(input);
  row.append(label, track);
  paint();
  return {
    row,
    get value() {
      return input.valueAsNumber;
    },
    set value(value) {
      input.valueAsNumber = value;
      paint();
    },
  };
}
