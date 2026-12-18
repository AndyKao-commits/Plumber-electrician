import { describe, expect, it } from 'vitest'
import { attendanceStateLabel, clockInAddressLabel, clockResultMessage } from './attendanceDisplay'
import type { AttendanceRecord } from './types'

const record: AttendanceRecord = {id:'shift',organizationId:'team',userId:'member',status:'clocked_in',clockInAt:'2026-12-19T00:00:00Z',locationAddress:'台北市中山區錦州街'}
describe('出勤介面狀態與地址', () => {
  it('讀取與錯誤不冒充未上班', () => {
    expect(attendanceStateLabel({loading:true,error:null,openShift:null})).toBe('讀取中…')
    expect(attendanceStateLabel({loading:false,error:new Error('讀取失敗'),openShift:record})).toBe('無法讀取')
    expect(attendanceStateLabel({loading:false,error:null,openShift:record})).toBe('上班中')
    expect(attendanceStateLabel({loading:false,error:null,openShift:null})).toBe('未上班')
  })
  it('以已儲存地址顯示，缺少時不以座標或假的地址冒充', () => {
    expect(clockInAddressLabel(record,false,null)).toBe('台北市中山區錦州街')
    expect(clockInAddressLabel({...record,locationAddress:null,latitude:25,longitude:121},false,null)).toBe('此筆紀錄未提供地址')
    expect(clockInAddressLabel(record,true,null)).toBe('地址讀取中…')
    expect(clockInAddressLabel(record,false,new Error())).toBe('地址無法讀取')
  })
  it('操作結果使用實際回傳的地址', () => {
    expect(clockResultMessage('上班',record)).toBe('已上班，地址：台北市中山區錦州街')
    expect(clockResultMessage('下班',{...record,locationAddress:null})).toContain('未取得回傳地址')
  })
})
