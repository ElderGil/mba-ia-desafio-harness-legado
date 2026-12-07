import { Router } from 'express'
import { AttachmentService } from '../../services/attachment-service'
import { asyncHandler } from '../errors'
import { AuthenticatedRequest, requireAuth } from '../middlewares/auth'

export function createAttachmentsRouter(attachmentService: AttachmentService) {
  const router = Router()

  router.get(
    '/:id/download',
    requireAuth,
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      const { attachment, filePath } = await attachmentService.getForDownload(req.user, String(req.params.id))
      const asciiName = attachment.originalName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')
      res.setHeader('Content-Type', attachment.mimeType)
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(attachment.originalName)}`,
      )
      res.sendFile(filePath)
    }),
  )

  return router
}
