import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ModalDialog from '../src/components/ModalDialog.vue'

const setup = () => mount(ModalDialog, { props: { title: 'New task' }, slots: { default: '<p class="inside">Hi</p>' } })

describe('ModalDialog', () => {
  it('is labelled by its title', () => {
    const w = setup()
    expect(w.get(`#${w.get('dialog').attributes('aria-labelledby')}`).text()).toBe('New task')
  })

  it('asks to close on Escape, on the close button and on a press on the backdrop', async () => {
    const w = setup()
    await w.get('dialog').trigger('cancel')
    await w.get('[data-testid="dialog-close"]').trigger('click')
    await w.get('dialog').trigger('mousedown')
    expect(w.emitted('close')).toHaveLength(3)
  })

  it('stays open on a press inside', async () => {
    const w = setup()
    await w.get('.inside').trigger('mousedown')
    expect(w.emitted('close')).toBeUndefined()
  })
})
