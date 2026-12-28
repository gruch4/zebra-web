import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import type { ElementPreview } from '../api/types'
import { AlignButtons } from './AlignButtons'
import { createElement, emptyDesign } from './elements'
import { designerReducer, useDesigner, type DesignerState } from './store'
import type { DesignElement, TextElement } from './types'

const LABELS = [
  'Align left',
  'Center horizontally',
  'Align right',
  'Align top',
  'Center vertically',
  'Align bottom',
]
const VALUES = {}

const preview: ElementPreview = {
  image: 'data:image/png;base64,',
  width: 90,
  height: 20,
  offset_x: 0,
  offset_y: 0,
  field_width: 100,
  field_height: 30,
  warnings: [],
}

/** Store a preview like the canvas does when its request finishes. */
function cachePreview(client: QueryClient, element: DesignElement, data: ElementPreview) {
  const { x: _x, y: _y, id: _id, name: _name, ...content } = element
  act(() => {
    client.setQueryData(['element-preview', 203, content, VALUES], data)
  })
}

function setup(element?: DesignElement) {
  const client = new QueryClient()
  const store = {} as { state: DesignerState; dispatch: ReturnType<typeof useDesigner>[1] }
  function Harness() {
    const [state, dispatch] = useDesigner(emptyDesign())
    Object.assign(store, { state, dispatch })
    return (
      <AlignButtons
        design={state.design}
        element={state.design.elements.find((el) => el.id === state.selectedId)}
        values={VALUES}
        dispatch={dispatch}
      />
    )
  }
  render(
    <QueryClientProvider client={client}>
      <MantineProvider env="test">
        <Harness />
      </MantineProvider>
    </QueryClientProvider>,
  )
  if (element) act(() => store.dispatch({ type: 'add', element }))
  return { client, store, user: userEvent.setup() }
}

const button = (name: string) => screen.getByRole('button', { name })

describe('AlignButtons', () => {
  it('is disabled when nothing is selected', () => {
    setup()
    for (const label of LABELS) expect(button(label)).toBeDisabled()
  })

  it('aligns a shape with one undo step per click and none if it is already there', async () => {
    const box = { ...createElement('box', 203), width: 200, height: 100 } as DesignElement
    const { store, user } = setup(box)
    const steps = store.state.past.length
    await user.click(button('Align right'))
    expect(store.state.design.elements[0]).toMatchObject({ x: 600, y: 20 })
    expect(store.state.past).toHaveLength(steps + 1)
    await user.click(button('Align right'))
    expect(store.state.past).toHaveLength(steps + 1)
    await user.click(button('Align bottom'))
    expect(store.state.design.elements[0]).toMatchObject({ x: 600, y: 300 })
    const undone = designerReducer(store.state, { type: 'undo' })
    expect(undone.design.elements[0]).toMatchObject({ x: 600, y: 20 })
  })

  it('waits for the size of text and centers it both ways with two clicks', async () => {
    const element = createElement('text', 203)
    const { client, store, user } = setup(element)
    for (const label of LABELS) expect(button(label)).toBeDisabled()
    cachePreview(client, element, preview)
    await waitFor(() => expect(button('Center horizontally')).toBeEnabled())
    await user.click(button('Center horizontally'))
    // Moving does not change the size, so the second click needs no new preview.
    expect(button('Center vertically')).toBeEnabled()
    await user.click(button('Center vertically'))
    expect(store.state.design.elements[0]).toMatchObject({ x: 350, y: 185 })
  })

  it('does not use the size of the previous content', async () => {
    const element = createElement('text', 203) as TextElement
    const { client, store, user } = setup(element)
    cachePreview(client, element, preview)
    await waitFor(() => expect(button('Align right')).toBeEnabled())
    act(() => store.dispatch({ type: 'update', id: element.id, patch: { text: 'Longer text' } }))
    expect(button('Align right')).toBeDisabled()
    cachePreview(client, { ...element, text: 'Longer text' }, { ...preview, field_width: 300 })
    await waitFor(() => expect(button('Align right')).toBeEnabled())
    await user.click(button('Align right'))
    expect(store.state.design.elements[0]).toMatchObject({ x: 500 })
  })

  it('stays disabled when nothing can be drawn', () => {
    const element = createElement('text', 203)
    const { client } = setup(element)
    cachePreview(client, element, { ...preview, image: null })
    expect(button('Align left')).toBeDisabled()
  })
})
