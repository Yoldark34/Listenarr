/*
 * Listenarr - Audiobook Management System
 * Copyright (C) 2024-2026 Listenarr Contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published
 * by the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import DisabledReason from '@/components/ui/DisabledReason.vue'

function mountWith(reason: string | null | undefined, title = 'Cancel') {
  return mount(DisabledReason, {
    props: { reason, title },
    attrs: { 'data-testid': 'wrap', class: 'job-dismiss-wrap' },
    slots: {
      default: `<template #default="{ describedby }"><button :disabled="true" :aria-describedby="describedby">Cancel</button></template>`,
    },
  })
}

describe('DisabledReason: a disabled button that says why to the keyboard and screen readers', () => {
  it('keeps the tooltip on the wrapper, as the page had it, and the wrapper keeps its attributes', () => {
    const wrapper = mountWith('The cancel is on its way')

    expect(wrapper.get('[data-testid="wrap"]').attributes('title')).toBe('The cancel is on its way')
    expect(wrapper.classes()).toContain('job-dismiss-wrap')
  })

  it('reaches the keyboard: the wrapper is a tab stop named by the reason', () => {
    const wrapper = mountWith('The cancel is on its way')

    const reason = wrapper.get('.visually-hidden')
    expect(reason.text()).toBe('The cancel is on its way')
    expect(wrapper.attributes('tabindex')).toBe('0')
    expect(wrapper.attributes('role')).toBe('group')
    expect(wrapper.attributes('aria-labelledby')).toBe(reason.attributes('id'))
  })

  it('reaches screen readers: the button is described by the same text', () => {
    const wrapper = mountWith('The cancel is on its way')

    expect(wrapper.get('button').attributes('aria-describedby')).toBe(
      wrapper.get('.visually-hidden').attributes('id'),
    )
  })

  it('is plain when the button waits for nothing: no tab stop, no text, the tooltip is the title', () => {
    for (const reason of [undefined, null, '']) {
      const wrapper = mountWith(reason, 'Cancel')

      expect(wrapper.attributes('tabindex')).toBeUndefined()
      expect(wrapper.attributes('role')).toBeUndefined()
      expect(wrapper.find('.visually-hidden').exists()).toBe(false)
      expect(wrapper.get('button').attributes('aria-describedby')).toBeUndefined()
      expect(wrapper.attributes('title')).toBe('Cancel')
    }
  })

  it('gives each wrapper its own id', () => {
    const wrapper = mount({
      components: { DisabledReason },
      template: '<div><DisabledReason reason="One" /><DisabledReason reason="Another" /></div>',
    })

    const [first, second] = wrapper.findAll('.visually-hidden').map((text) => text.attributes('id'))
    expect(first).toBeTruthy()
    expect(first).not.toBe(second)
  })
})
