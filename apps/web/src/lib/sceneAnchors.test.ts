import { describe, expect, it } from 'vitest'
import { SCENE_ANCHORS, SECTION_VIEWS } from './sceneAnchors'

const OTHER_HOME_IDS = ['top', 'main', 'mobile-nav']

describe('scene anchors', () => {
  const ids = Object.values(SCENE_ANCHORS)

  it('gives every example its own id, since the browser scrolls a shared link to the first match', () => {
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('never reuses an id the rest of the home already takes, or the link lands on the wrong block', () => {
    expect(ids.filter((id) => OTHER_HOME_IDS.includes(id))).toEqual([])
  })

  it('uses ids that survive being typed or pasted into a URL fragment unescaped', () => {
    expect(ids.filter((id) => !/^[a-z0-9-]+$/.test(id))).toEqual([])
  })
})

describe('player anchor', () => {
  it('has its own id and view, so a shared link and the analytics both find the player section', () => {
    expect(SCENE_ANCHORS.player).toBe('reproductor')
    expect(SECTION_VIEWS.player).toBe('home-player')
  })
})

describe('section views', () => {
  it('measures every section of the home, so a new one cannot ship without telling us who reaches it', () => {
    expect(Object.keys(SECTION_VIEWS).sort()).toEqual(Object.keys(SCENE_ANCHORS).sort())
  })

  it('reports each section under its own name, or two sections would add up as one', () => {
    const names = Object.values(SECTION_VIEWS)
    expect(new Set(names).size).toBe(names.length)
  })
})
