import { describe, expect, it } from 'vitest'
import { syncProgress, type SyncReport } from './corp-sync-service'
import { compareMembers } from './member-roster'
import { canAccessSettingsTab, canAccessTab } from './roles'
import type { LMeveUser, Member } from './types'

describe('corporation import', () => {
  it('counts the actual jobs shared with the background worker and excludes unrelated history', () => {
    const report = {batchIds: [11,12,13,14], jobs: [
      {id:'11',status:'succeeded'}, {id:'12',status:'failed'},
      {id:'13',status:'running',segment:'assets'}, {id:'14',status:'queued'},
      {id:'10',status:'failed'},
    ]} as unknown as SyncReport
    expect(syncProgress(report)).toMatchObject({done:2,total:4,failed:1,running:{segment:'assets'}})
    expect(syncProgress(report).active).toHaveLength(2)
  })
  it.each(['ceo', 'Director'])('gives a verified %s corporation pages without a global role', role => {
    const pilot = {authMethod:'esi',role:'corp_member',corporationId:25,eveRoles:[role]} as LMeveUser
    for (const tab of ['assets','members','wallet','market','income','manufacturing','planetary','settings','corporations'])
      expect(canAccessTab(pilot,tab)).toBe(true)
    expect(canAccessSettingsTab(pilot,'sync')).toBe(true)
    expect(canAccessSettingsTab(pilot,'database')).toBe(false)
    expect(canAccessSettingsTab({...pilot,eveRoles:[]},'sync')).toBe(false)
  })
})
describe('member roster', () => {
  const members = [{name:'C',securityStatus:-2,isOnline:true}, {name:'A'}, {name:'B',securityStatus:4,isOnline:false}] as unknown as Member[]
  it('keeps unknown status last and sorts numbers as numbers', () => {
    expect([...members].sort((a,b)=>compareMembers(a,b,'Security Status',false)).map(m=>m.name)).toEqual(['C','B','A'])
    expect([...members].sort((a,b)=>compareMembers(a,b,'Security Status',true)).map(m=>m.name)).toEqual(['B','C','A'])
    expect([...members].sort((a,b)=>compareMembers(a,b,'Status',true)).map(m=>m.name)).toEqual(['C','B','A'])
    expect([...members].sort((a,b)=>compareMembers(a,b,'Status',false)).map(m=>m.name)).toEqual(['B','C','A'])
  })
})
