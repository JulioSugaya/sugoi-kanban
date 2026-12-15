import { expect, it } from 'vitest'
import { displayNames } from '../src/names'

const acc = (id: string, name: string) => ({ id, name, email: `${id}@x.com`, color: '#111111' })

it('uses the account name, adding the email only when two accounts share it', () => {
  expect(displayNames([acc('a', 'Ana'), acc('b', 'Bob'), acc('c', 'Bob')])).toEqual({
    a: 'Ana',
    b: 'Bob (b@x.com)',
    c: 'Bob (c@x.com)',
  })
})
