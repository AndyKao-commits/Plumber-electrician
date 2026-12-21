import * as handler from './handler.ts'
import { acquireEventLease, webhookHandler } from './webhook.ts'
import { handleSemanticText } from './semantic.ts'
import { startFlow } from './flows.ts'
import { completePhotoBatch } from './photos.ts'
import { deletePhotoBatch, refreshPhotoCount, storeLineImage } from './media.ts'
import { submitFieldCash } from './finance.ts'

Deno.test('LINE webhook retains the original handler exports and implementation identities', () => {
  const expected = {
    webhookHandler, acquireEventLease, handleSemanticText, startFlow,
    completePhotoBatch, deletePhotoBatch, refreshPhotoCount, storeLineImage, submitFieldCash,
  }
  if (Object.keys(handler).sort().join(',') !== Object.keys(expected).sort().join(',')) {
    throw new Error('LINE handler public exports changed')
  }
  for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
    if (handler[key] !== expected[key]) throw new Error('Unexpected implementation: ' + key)
  }
})
