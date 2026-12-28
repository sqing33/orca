import { describe, expect, it } from 'vitest'
import { parseMcodeRuntimeSkills } from '../app-server/skill-protocol'
import {
  readMcodeSkills,
  refreshMcodeSkills,
  updateMcodeSkillList
} from './mcode-structured-skills'

describe('parseMcodeRuntimeSkills', () => {
  it('maps enabled backend-safe skills and filters disabled, reserved or invalid names', () => {
    const commands = parseMcodeRuntimeSkills({
      skills: [
        {
          name: 'arena-submit',
          description: 'Submit work',
          enabled: true,
          location_uri: 'files:///tmp/my%20dir/SKILL.md'
        },
        {
          name: 'plugin:check-up',
          display_description: 'Fallback description',
          location_uri: 'file:///tmp/plugins/check.md'
        },
        { name: 'disabled-one', enabled: false, description: 'off' },
        { name: 'model', enabled: true },
        { name: 'Compact', enabled: true },
        { name: 'bad name with spaces', enabled: true },
        { name: 'bad/slash', enabled: true },
        { name: 'x'.repeat(129), enabled: true },
        {
          name: 'two-roots',
          description: 'first path',
          location_uri: 'files:///a/SKILL.md'
        },
        {
          name: 'two-roots',
          description: 'second path',
          location_uri: 'files:///b/SKILL.md'
        }
      ]
    })

    expect(commands).toEqual([
      {
        name: 'arena-submit',
        kind: 'skill',
        description: 'Submit work',
        path: '/tmp/my dir/SKILL.md'
      },
      {
        name: 'plugin:check-up',
        kind: 'skill',
        description: 'Fallback description',
        path: '/tmp/plugins/check.md'
      },
      { name: 'two-roots', kind: 'skill', description: 'first path', path: '/a/SKILL.md' },
      { name: 'two-roots', kind: 'skill', description: 'second path', path: '/b/SKILL.md' }
    ])
    expect(parseMcodeRuntimeSkills({ wrong: true })).toBeUndefined()
  })
})

describe('refreshMcodeSkills cache', () => {
  function ownerWith(handler: (path: string) => unknown) {
    let publishes = 0
    const paths: string[] = []
    const owner = {
      nativeSessionId: 'mvs_test',
      connection: {
        closed: false,
        call: async (input: { method: string; path: string; timeoutMs?: number }) => {
          paths.push(input.path)
          return handler(input.path)
        }
      },
      input: {
        events: {
          publish: () => {
            publishes += 1
          }
        }
      }
    }
    return { owner, paths, countPublishes: () => publishes }
  }

  it('keeps reference identity when unchanged, publishes only on change and survives fetch errors', async () => {
    let payload: unknown = {
      skills: [
        { name: 's1', description: 'v1', enabled: true, location_uri: 'files:///s1/SKILL.md' }
      ]
    }
    let fail = false
    const h = ownerWith(() => {
      if (fail) {
        throw new Error('offline')
      }
      return payload
    })

    await Promise.all([refreshMcodeSkills(h.owner), refreshMcodeSkills(h.owner)])
    expect(h.paths).toHaveLength(1)
    const first = readMcodeSkills(h.owner)
    expect(first).toHaveLength(1)
    expect(h.countPublishes()).toBe(1)

    await refreshMcodeSkills(h.owner)
    expect(readMcodeSkills(h.owner)).toBe(first)
    expect(h.countPublishes()).toBe(1)

    fail = true
    await refreshMcodeSkills(h.owner)
    expect(readMcodeSkills(h.owner)).toBe(first)

    fail = false
    payload = {
      skills: [
        { name: 's2', description: 'v2', enabled: true, location_uri: 'files:///s2/SKILL.md' }
      ]
    }
    await refreshMcodeSkills(h.owner)
    expect(readMcodeSkills(h.owner)).not.toBe(first)
    expect(readMcodeSkills(h.owner)?.[0]?.name).toBe('s2')
    expect(h.countPublishes()).toBe(2)
  })

  it('falls back to /skills when /runtime/skills fails and preserves arrays by value comparison', async () => {
    const h = ownerWith((path) => {
      if (path.startsWith('/runtime/skills')) {
        throw new Error('404')
      }
      return { skills: [{ name: 'from-fallback', enabled: true }] }
    })
    await refreshMcodeSkills(h.owner)
    expect(h.paths.some((path) => path.startsWith('/skills'))).toBe(true)
    expect(readMcodeSkills(h.owner)?.map((c) => c.name)).toEqual(['from-fallback'])
    expect(updateMcodeSkillList(undefined, [{ name: 'a', kind: 'skill' }])).toEqual([
      { name: 'a', kind: 'skill' }
    ])
  })
})
