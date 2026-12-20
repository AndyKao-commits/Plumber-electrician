export type LocationCheckinDeletePreview = {
  id: string
  userId: string
  attendanceId: string | null
  siteId: string | null
  recordedAt: string
  source: string
  revision: string
}

export type ConstructionReportDeletePreview = {
  id: string
  siteId: string
  photoUploadId: string | null
  photoPreserved: boolean
  revision: string
}
