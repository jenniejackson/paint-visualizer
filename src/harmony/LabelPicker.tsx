export const ELEMENT_LABELS = ['Floor', 'Rug', 'Sofa', 'Chair', 'Cabinets', 'Countertop', 'Tile', 'Backsplash', 'Curtains', 'Bedding', 'Pillows', 'Table', 'Artwork']

/** Quick choices for what a fixed element is. */
export function LabelPicker({ value, onChange }: { value: string; onChange: (l: string) => void }) {
  return (
    <fieldset className="label-picker">
      <legend>What is it?</legend>
      <div className="label-chips">
        {ELEMENT_LABELS.map((l) => (
          <button key={l} type="button" aria-pressed={value === l} onClick={() => onChange(l)}>{l}</button>
        ))}
      </div>
    </fieldset>
  )
}

