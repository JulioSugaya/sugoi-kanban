import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import TaskAddDialog from '../src/components/TaskAddDialog.vue'
import type { TaskDraft } from '../src/components/TaskFields.vue'

const accounts = [
  { id: 'a1', email: 'ann@x.com', name: 'Ann Lee', color: '#ff0000' },
  { id: 'a2', email: 'bob@x.com', name: 'Bob Ray', color: '#00ff00' },
]
const names = { a1: 'Ann Lee', a2: 'Bob Ray' }
const blank = (over: Partial<TaskDraft> = {}): TaskDraft => ({
  title: '', description: '', due: '', column: 'todo', assignee: 'a1', repeat: '', repeatEvery: 1, ...over,
})

function setup(opts: { create?: ReturnType<typeof vi.fn>; draft?: TaskDraft } = {}) {
  const create = opts.create ?? vi.fn().mockResolvedValue({ results: [{ accountId: 'a1', ok: true }] })
  // A screen owns the draft, as the board and the calendar do.
  const Host = defineComponent(() => {
    const draft = ref(opts.draft ?? blank())
    return () => h(TaskAddDialog, { modelValue: draft.value, 'onUpdate:modelValue': (v: TaskDraft) => (draft.value = v), names, accounts, create })
  })
  const w = mount(Host).findComponent(TaskAddDialog)
  return { w, create }
}
const submit = async (w: ReturnType<typeof setup>['w']) => {
  await w.get('form').trigger('submit')
  await flushPromises()
}

describe('TaskAddDialog', () => {
  it('sends only the fields that are filled in', async () => {
    const { w, create } = setup()
    await w.get('[data-testid="new-title"]').setValue(' Milk ')
    await submit(w)
    expect(create).toHaveBeenCalledWith({ title: 'Milk', column: 'todo', assignee: 'a1' })
    expect(w.emitted('added')).toHaveLength(1)
  })

  it('sends the description, due date and repeat when given', async () => {
    const { w, create } = setup({ draft: blank({ title: 'Pills', description: 'Blue', due: '2026-12-24', repeat: 'day' }) })
    await submit(w)
    expect(create).toHaveBeenCalledWith({
      title: 'Pills', description: 'Blue', due: '2026-12-24', column: 'todo', assignee: 'a1', repeat: 'day', repeatEvery: 1,
    })
  })

  it('picks the first account when the draft has none', async () => {
    const { w } = setup({ draft: blank({ assignee: '' }) })
    await flushPromises()
    expect((w.get('[data-testid="new-assignee"]').element as HTMLSelectElement).value).toBe('a1')
  })

  it('stays open and names the account when every account rejected it', async () => {
    const { w } = setup({
      draft: blank({ title: 'Milk' }),
      create: vi.fn().mockResolvedValue({ results: [{ accountId: 'a1', ok: false, error: 'boom' }] }),
    })
    await submit(w)
    expect(w.text()).toContain('Account ann@x.com could not be updated.')
    expect(w.emitted('added')).toBeUndefined()
  })

  it('shows a fixed message when the request fails and emits error', async () => {
    const { w } = setup({ draft: blank({ title: 'Milk' }), create: vi.fn().mockRejectedValue(new Error('SECRET raw')) })
    await submit(w)
    expect(w.text()).toContain('That change could not be saved.')
    expect(w.text()).not.toContain('SECRET')
    expect(w.emitted('error')).toEqual([['That change could not be saved.']])
  })

  it('ignores a second submit while the first is saving', async () => {
    const create = vi.fn().mockReturnValue(new Promise(() => undefined))
    const { w } = setup({ draft: blank({ title: 'Milk' }), create })
    await w.get('form').trigger('submit')
    await w.get('form').trigger('submit')
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('emits start before each write', async () => {
    const { w } = setup({ draft: blank({ title: 'Milk' }) })
    await submit(w)
    expect(w.emitted('start')).toHaveLength(1)
  })

  it('refuses a repeat number outside 1 to 99', async () => {
    for (const repeatEvery of ['', 0, 100, 2.5] as const) {
      const { w, create } = setup({ draft: blank({ title: 'Pills', due: '2026-12-24', repeat: 'day', repeatEvery: repeatEvery as number }) })
      await flushPromises()
      expect(w.text()).not.toContain('Repeat every needs a number from 1 to 99.')
      await submit(w)
      expect(w.text()).toContain('Repeat every needs a number from 1 to 99.')
      expect(create).not.toHaveBeenCalled()
    }
  })

  it('sends the repeat number with the repeat', async () => {
    const { w, create } = setup({ draft: blank({ title: 'Plants', due: '2026-12-24', repeat: 'day', repeatEvery: 3 }) })
    await submit(w)
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ repeat: 'day', repeatEvery: 3 }))
  })

  it('requires a title', async () => {
    const { w, create } = setup()
    await submit(w)
    expect(w.text()).toContain('Title is required.')
    expect(create).not.toHaveBeenCalled()
  })
})
