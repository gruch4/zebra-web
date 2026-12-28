import { ActionIcon, Group, Tooltip } from '@mantine/core'
import {
  IconLayoutAlignBottom,
  IconLayoutAlignCenter,
  IconLayoutAlignLeft,
  IconLayoutAlignMiddle,
  IconLayoutAlignRight,
  IconLayoutAlignTop,
} from '@tabler/icons-react'

import { alignPosition, type Alignment } from './elements'
import type { DesignerAction } from './store'
import type { Design, DesignElement } from './types'
import { usePrintedBounds } from './useElementPreview'

const ALIGNMENTS: { alignment: Alignment; label: string; icon: typeof IconLayoutAlignLeft }[] = [
  { alignment: 'left', label: 'Align left', icon: IconLayoutAlignLeft },
  { alignment: 'center', label: 'Center horizontally', icon: IconLayoutAlignCenter },
  { alignment: 'right', label: 'Align right', icon: IconLayoutAlignRight },
  { alignment: 'top', label: 'Align top', icon: IconLayoutAlignTop },
  { alignment: 'middle', label: 'Center vertically', icon: IconLayoutAlignMiddle },
  { alignment: 'bottom', label: 'Align bottom', icon: IconLayoutAlignBottom },
]

function Buttons({ onAlign }: { onAlign?: (alignment: Alignment) => void }) {
  return (
    <Group gap={4} role="group" aria-label="Align to label">
      {ALIGNMENTS.map(({ alignment, label, icon: Icon }) => (
        <Tooltip key={alignment} label={label}>
          <ActionIcon
            variant="default"
            aria-label={label}
            disabled={!onAlign}
            onClick={() => onAlign?.(alignment)}
          >
            <Icon size={16} />
          </ActionIcon>
        </Tooltip>
      ))}
    </Group>
  )
}

interface AlignButtonsProps {
  design: Design
  /** The selected element. */
  element: DesignElement | undefined
  /** Variable values the canvas previews use. */
  values?: Record<string, string>
  dispatch: (action: DesignerAction) => void
}

function ElementAlignButtons({
  design,
  element,
  values,
  dispatch,
}: AlignButtonsProps & { element: DesignElement }) {
  const bounds = usePrintedBounds(element, design.dpi, values)

  function align(alignment: Alignment) {
    if (!bounds) return
    const patch = alignPosition(bounds, design, alignment)
    // Already there: no empty undo step.
    if ('x' in patch ? patch.x === element.x : patch.y === element.y) return
    dispatch({ type: 'update', id: element.id, patch })
  }

  return <Buttons onAlign={bounds ? align : undefined} />
}

/** Aligns the selected element to the edges or the center of the label. */
export function AlignButtons({ element, ...props }: AlignButtonsProps) {
  return element ? <ElementAlignButtons element={element} {...props} /> : <Buttons />
}
