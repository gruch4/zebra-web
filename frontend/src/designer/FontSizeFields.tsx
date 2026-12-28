import { NumberInput, Select, SimpleGrid, Text } from '@mantine/core'
import { useState } from 'react'

import { dotsPerUnit, dotsToUnit, unitToDots, type FontUnit } from '../utils/units'

const UNITS: FontUnit[] = ['mm', 'pt', 'dots']
// ^A takes up to 32000 dots (p.12).
const MAX_DOTS = 32000

interface FontSizeFieldsProps {
  label: string
  dots: number
  dpi: number
  onChange: (dots: number) => void
  /** Smallest size in dots; smaller entries are raised to it when the field is left. */
  min?: number
  /** Whether 0 is allowed and means automatic. */
  auto?: boolean
  /** The only sizes the font prints at, in dots (bitmap fonts). */
  sizes?: number[] | null
}

// The panel is narrow: leave the room to the value.
const COMPACT = {
  size: 'xs',
  rightSectionWidth: 20,
  styles: { input: { paddingInlineStart: 6 } },
} as const

/** One font dimension in mm, points and dots: changing any of them changes the others. */
export function FontSizeFields({ sizes, ...props }: FontSizeFieldsProps) {
  const { label, dots, dpi, onChange, auto } = props
  return (
    <div>
      <Text size="xs" fw={500}>
        {label}
        {auto && !sizes && ' (0 = automatic)'}
      </Text>
      <SimpleGrid type="container" cols={{ base: 2, '200px': 3 }} spacing={6} verticalSpacing={4}>
        {UNITS.map((unit) =>
          sizes ? (
            <Select
              key={unit}
              label={unit}
              aria-label={`${label} (${unit})`}
              {...COMPACT}
              allowDeselect={false}
              data={(auto ? [0, ...sizes] : sizes).map((size) => ({
                value: String(size),
                label: size ? String(dotsToUnit(size, unit, dpi)) : 'auto',
              }))}
              value={String(dots)}
              onChange={(v) => v && onChange(Number(v))}
            />
          ) : (
            <UnitInput key={unit} unit={unit} {...props} />
          ),
        )}
      </SimpleGrid>
    </div>
  )
}

function UnitInput({
  label,
  unit,
  dots,
  dpi,
  onChange,
  min = 1,
  auto = false,
}: Omit<FontSizeFieldsProps, 'sizes'> & { unit: FontUnit }) {
  // Sizes are whole dots, so 3.7 mm becomes 3.75 mm. What is typed stays in the field until it
  // is left, or until the size changes in another way (undo, another field).
  const [draft, setDraft] = useState<{ text: string; dots: number } | null>(null)
  const shown = draft?.dots === dots ? draft.text : dotsToUnit(dots, unit, dpi)
  const lowest = auto ? 0 : 1

  function step(change: number) {
    setDraft(null)
    if (change === 0) return // already at 0
    let next = dots + change
    // Between automatic (0) and the smallest size there is nothing to stop at.
    if (next < min) next = auto && change < 0 ? 0 : min
    onChange(Math.min(MAX_DOTS, next))
  }

  return (
    <NumberInput
      label={unit}
      aria-label={`${label} (${unit})`}
      {...COMPACT}
      allowNegative={false}
      allowDecimal={unit !== 'dots'}
      step={Number((1 / dotsPerUnit(unit, dpi)).toFixed(6))}
      clampBehavior="none"
      value={shown}
      onValueChange={({ value, floatValue }, event) => {
        // Mantine adds 'increment' and 'decrement' to the sources react-number-format declares.
        const source: string = event.source
        // Leaving a field with only a decimal point in it reports NaN.
        if (floatValue === undefined || Number.isNaN(floatValue)) {
          if (source === 'event') setDraft({ text: value, dots })
        } else if (source === 'event') {
          const typed = Math.min(MAX_DOTS, Math.max(lowest, unitToDots(floatValue, unit, dpi)))
          setDraft({ text: value, dots: typed })
          if (typed !== dots) onChange(typed)
        } else if (source === 'increment' || source === 'decrement') {
          // Steps are whole dots, whatever the rounding of the value they start from.
          step(unitToDots(floatValue - Number(shown), unit, dpi))
        }
      }}
      onBlur={() => {
        setDraft(null)
        if (dots < min && !(auto && dots === 0)) onChange(min)
      }}
    />
  )
}
