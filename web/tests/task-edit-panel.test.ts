import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import TaskEditPanel from '../src/components/TaskEditPanel.vue'

const accounts = [
  { id: 'a1', email: 'ann@x.com', name: 'Ann Lee', color: '#ff0000' },
  { id: 'a2', email: 'bob@x.com', name: 'Bob Ray', color: '#00ff00' },
]
const names = { a1: 'Ann Lee', a2: 'Bob Ray' }
const card = {
  id: 'L1', accountId: 'a1', title: 'Rent', description: 'Transfer', due: '2026-12-18T00:00:00.000Z',
  column: 'doing' as const, color: '#ff0000', tracked: true, repeat: 'month' as const, repeatEvery: 3,
}

function setup(over: { update?: ReturnType<typeof vi.fn>; remove?: ReturnType<typeof vi.fn> } = {}) {
  const update = over.update ?? vi.fn().mockResolvedValue({ results: [{ accountId: 'a1', ok: true }] })
  const remove = over.remove ?? vi.fn().mockResolvedValue({ results: [{ accountId: 'a1', ok: true }] })
  const w = mount(TaskEditPanel, { props: { card, names, accounts, update, remove } })
  return { w, update, remove }
}
const value = (w: ReturnType<typeof setup>['w'], id: string) => (w.get(`[data-testid="${id}"]`).element as HTMLInputElement).value

describe('TaskEditPanel', () => {
  it('is prefilled from the card', () => {
    const { w } = setup()
    expect(value(w, 'edit-title')).toBe('Rent')
    expect(value(w, 'edit-description')).toBe('Transfer')
    expect(value(w, 'edit-due')).toBe('2026-12-18')
    expect(value(w, 'edit-column')).toBe('doing')
    expect(value(w, 'edit-assignee')).toBe('a1')
    expect(value(w, 'edit-repeat')).toBe('month')
    expect(value(w, 'edit-repeat-every')).toBe('3')
  })

  it('saves the whole task and closes when an account accepted it', async () => {
    const { w, update } = setup()
    await w.get('[data-testid="edit-title"]').setValue(' Rent Jan ')
    await w.get('[data-testid="edit-form"]').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledWith('L1', {
      title: 'Rent Jan', description: 'Transfer', due: '2026-12-18', column: 'doing', assignee: 'a1', repeat: 'month', repeatEvery: 3,
    })
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('stays open and names the account when every account rejected the save', async () => {
    const { w } = setup({ update: vi.fn().mockResolvedValue({ results: [{ accountId: 'a1', ok: false, error: 'boom' }] }) })
    await w.get('[data-testid="edit-form"]').trigger('submit')
    await flushPromises()
    expect(w.text()).toContain('Account ann@x.com could not be updated.')
    expect(w.emitted('close')).toBeUndefined()
  })

  it('shows a fixed message when the save fails, never the raw error', async () => {
    const { w } = setup({ update: vi.fn().mockRejectedValue(new Error('SECRET raw')) })
    await w.get('[data-testid="edit-form"]').trigger('submit')
    await flushPromises()
    expect(w.text()).toContain('That change could not be saved.')
    expect(w.text()).not.toContain('SECRET')
    expect(w.emitted('close')).toBeUndefined()
    expect(w.emitted('error')).toEqual([['That change could not be saved.']])
  })

  it('deletes only after the confirmation, then closes', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const { w, remove } = setup()
    await w.get('[data-testid="edit-delete"]').trigger('click')
    expect(remove).not.toHaveBeenCalled()
    await w.get('[data-testid="edit-delete"]').trigger('click')
    await flushPromises()
    expect(confirm).toHaveBeenLastCalledWith('Delete "Rent"? It is also deleted from Google Tasks.')
    expect(remove).toHaveBeenCalledWith('L1')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('stays open and names the account when every account rejected the delete', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { w } = setup({ remove: vi.fn().mockResolvedValue({ results: [{ accountId: 'a1', ok: false, error: 'boom' }] }) })
    await w.get('[data-testid="edit-delete"]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Account ann@x.com could not be updated.')
    expect(w.emitted('close')).toBeUndefined()
  })

  it('refuses a repeat number outside 1 to 99, saying so only after Save, on the field', async () => {
    const { w, update } = setup()
    const field = w.get('[data-testid="edit-repeat-every"]')
    await field.setValue('')
    expect(w.text()).not.toContain('Repeat every needs a number from 1 to 99.')
    expect(field.attributes('aria-invalid')).toBeUndefined()
    await field.setValue('0')
    await w.get('[data-testid="edit-form"]').trigger('submit')
    expect(w.text()).toContain('Repeat every needs a number from 1 to 99.')
    expect(update).not.toHaveBeenCalled()
    expect(field.attributes('aria-invalid')).toBe('true')
    const message = w.get(`#${field.attributes('aria-describedby')}`)
    expect(message.text()).toBe('Repeat every needs a number from 1 to 99.')
  })

  it('requires a title', async () => {
    const { w, update } = setup()
    await w.get('[data-testid="edit-title"]').setValue('  ')
    await w.get('[data-testid="edit-form"]').trigger('submit')
    expect(w.text()).toContain('Title is required.')
    expect(update).not.toHaveBeenCalled()
  })
})
