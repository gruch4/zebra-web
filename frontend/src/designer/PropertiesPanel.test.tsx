import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'

import { server } from '../test/server'
import { GS1_EXAMPLE, createElement, emptyDesign } from './elements'
import { PropertiesPanel } from './PropertiesPanel'
import { useDesigner, type DesignerState } from './store'
import type { BarcodeElement, DesignElement, TextElement } from './types'

function setup(patch: Partial<TextElement> = {}, dpi = 203) {
  return setupElement({ ...(createElement('text', 203) as TextElement), ...patch }, dpi)
}

function setupElement(element: DesignElement, dpi = 203) {
  const store = {} as { state: DesignerState; dispatch: ReturnType<typeof useDesigner>[1] }
  function Harness() {
    const [state, dispatch] = useDesigner(emptyDesign(dpi))
    Object.assign(store, { state, dispatch })
    const element = state.design.elements.find((el) => el.id === state.selectedId)
    return element ? <PropertiesPanel element={element} dpi={dpi} dispatch={dispatch} /> : null
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider env="test">
        <Harness />
      </MantineProvider>
    </QueryClientProvider>,
  )
  act(() => store.dispatch({ type: 'add', element }))
  return { store, user: userEvent.setup() }
}

const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name })
const list = (name: string) => screen.getByRole<HTMLInputElement>('combobox', { name })
const heights = () => ['mm', 'pt', 'dots'].map((unit) => field(`Height (${unit})`).value)

function servePreview(warnings: string[] = []) {
  server.use(
    http.post('/api/designer/element-preview', () =>
      HttpResponse.json({
        image: null,
        width: 0,
        height: 0,
        offset_x: 0,
        offset_y: 0,
        field_width: 0,
        field_height: 0,
        warnings,
      }),
    ),
  )
}

describe('PropertiesPanel for bar codes', () => {
  const barcode = (patch: Partial<BarcodeElement> = {}) => ({
    ...(createElement('barcode', 203) as BarcodeElement),
    ...patch,
  })
  const element = (store: { state: DesignerState }) =>
    store.state.design.elements[0] as BarcodeElement

  it('starts a GS1-128 with example data and explains its format', async () => {
    servePreview()
    const { store, user } = setupElement(barcode())
    expect(screen.queryByText(/Application identifiers/)).not.toBeInTheDocument()
    await user.click(list('Symbology'))
    await user.click(await screen.findByRole('option', { name: 'GS1-128' }))
    expect(element(store)).toMatchObject({ symbology: 'gs1_128', data: GS1_EXAMPLE })
    expect(screen.getByText(/Application identifiers in parentheses/)).toBeInTheDocument()
    // Neither the wide-to-narrow ratio nor a check digit can be chosen for it.
    expect(screen.queryByRole('textbox', { name: 'Ratio' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /check digit/ })).not.toBeInTheDocument()
  })

  it('keeps data that was typed, and shows what is wrong with it', async () => {
    servePreview(['(01) needs 14 digits'])
    const { store, user } = setupElement(barcode({ data: '(01){{gtin}}' }))
    await user.click(list('Symbology'))
    await user.click(await screen.findByRole('option', { name: 'GS1-128' }))
    expect(element(store).data).toBe('(01){{gtin}}')
    expect(await screen.findByText('(01) needs 14 digits')).toBeInTheDocument()
  })
})

describe('PropertiesPanel for text', () => {
  let element: (store: { state: DesignerState }) => TextElement
  beforeEach(() => {
    element = (store) => store.state.design.elements[0] as TextElement
    servePreview()
  })

  it('shows ZebraDesigner font names and stores the ZPL font name', async () => {
    const { store, user } = setup()
    expect(list('Font')).toHaveValue('ZEBRA CG Triumvirate BC (0)')
    await user.click(list('Font'))
    await user.click(await screen.findByRole('option', { name: 'ZEBRA OCR-B (E)' }))
    expect(element(store).font).toBe('E')
    await user.click(list('Font'))
    await user.click(await screen.findByRole('option', { name: 'ZEBRA V' }))
    expect(element(store).font).toBe('V')
  })

  it('changes the other units when one of them changes', async () => {
    const { store, user } = setup()
    expect(heights()).toEqual(['3.75', '10.6', '30'])
    await user.clear(field('Height (mm)'))
    await user.type(field('Height (mm)'), '7.5')
    expect(element(store).font_height).toBe(60)
    expect(heights()).toEqual(['7.5', '21.3', '60'])
    await user.clear(field('Height (pt)'))
    await user.type(field('Height (pt)'), '42.5')
    expect(heights()).toEqual(['15', '42.5', '120'])
    await user.clear(field('Height (dots)'))
    await user.type(field('Height (dots)'), '40')
    expect(heights()).toEqual(['5', '14.2', '40'])
  })

  it('keeps what is typed until the field is left', async () => {
    const { store, user } = setup({ font_height: 60 })
    const mm = field('Height (mm)')
    await user.clear(mm)
    expect(mm).toHaveValue('')
    expect(element(store).font_height).toBe(60)
    await user.type(mm, '3.7')
    expect(mm).toHaveValue('3.7')
    expect(field('Height (dots)')).toHaveValue('30')
    await user.tab()
    expect(mm).toHaveValue('3.75')
    // Below 10 dots font 0 prints at 10.
    await user.clear(mm)
    await user.type(mm, '0.5')
    await user.tab()
    expect(heights()).toEqual(['1.25', '3.5', '10'])
  })

  it.each([203, 600])('steps by one dot in every unit at %i dpi', async (dpi) => {
    const { store, user } = setup({ font_height: 101 }, dpi)
    let dots = 101
    for (const unit of ['mm', 'pt', 'dots']) {
      await user.click(field(`Height (${unit})`))
      await user.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}')
      expect(element(store).font_height).toBe((dots += 3))
      await user.keyboard('{ArrowDown}')
      expect(element(store).font_height).toBe((dots -= 1))
      await user.keyboard('{PageUp}')
      expect(element(store).font_height).toBe((dots += 10))
    }
  })

  it('keeps width 0 as automatic', async () => {
    const { store, user } = setup()
    const mm = field('Width (mm)')
    await user.click(mm)
    await user.keyboard('{ArrowDown}')
    expect(element(store).font_width).toBe(0)
    await user.keyboard('{ArrowUp}')
    expect(element(store).font_width).toBe(10) // the smallest width of font 0
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(element(store).font_width).toBe(0)
    await user.clear(mm)
    await user.type(mm, '5')
    expect(element(store).font_width).toBe(40)
    await user.clear(mm)
    await user.type(mm, '0')
    await user.tab()
    expect(element(store).font_width).toBe(0)
    expect(field('Width (dots)')).toHaveValue('0')
  })

  it.each(['Height', 'Width'])('ignores a lone decimal point in %s', async (name) => {
    const { store, user } = setup({ font_width: 40 })
    const before = element(store)
    for (const point of ['.', ',']) {
      await user.clear(field(`${name} (mm)`))
      await user.type(field(`${name} (mm)`), point)
      await user.tab()
      expect(element(store)).toEqual(before)
      expect(field(`${name} (mm)`)).toHaveValue(name === 'Height' ? '3.75' : '5')
    }
  })

  it('follows undo while a field has the focus', async () => {
    const { store, user } = setup()
    await user.clear(field('Height (mm)'))
    await user.type(field('Height (mm)'), '7.5')
    act(() => store.dispatch({ type: 'undo' }))
    expect(heights()).toEqual(['3.75', '10.6', '30'])
  })

  it('offers only the heights a bitmap font prints at', async () => {
    const { store, user } = setup({ font: 'G', font_height: 70 })
    // The stored height is kept until another one is picked.
    expect(element(store).font_height).toBe(70)
    expect(list('Height (mm)')).toHaveValue('7.5')
    expect(list('Height (pt)')).toHaveValue('21.3')
    expect(list('Height (dots)')).toHaveValue('60')
    await user.click(list('Height (pt)'))
    await user.click(await screen.findByRole('option', { name: '63.8' }))
    expect(element(store).font_height).toBe(180)
    expect(list('Height (mm)')).toHaveValue('22.5')
    expect(list('Height (dots)')).toHaveValue('180')
  })

  it('offers only automatic and the widths a bitmap font prints at', async () => {
    const { store, user } = setup({ font: 'G', font_width: 50 })
    expect(list('Width (mm)')).toHaveValue('5')
    expect(list('Width (dots)')).toHaveValue('40')
    await user.click(list('Width (mm)'))
    await user.click(await screen.findByRole('option', { name: '10' }))
    expect(element(store).font_width).toBe(80)
    await user.click(list('Width (dots)'))
    await user.click(await screen.findByRole('option', { name: 'auto' }))
    expect(element(store).font_width).toBe(0)
    expect(list('Width (pt)')).toHaveValue('auto')
  })
})
