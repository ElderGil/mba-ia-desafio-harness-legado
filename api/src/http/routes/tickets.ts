import { Router } from 'express'
import multer from 'multer'
import { Ticket, TicketReply } from '../../domain/ticket'
import { AttachmentService } from '../../services/attachment-service'
import { TicketService } from '../../services/ticket-service'
import { asyncHandler } from '../errors'
import { AuthenticatedRequest, requireAuth } from '../middlewares/auth'

const upload = multer({ storage: multer.memoryStorage() })

function toTicketJson(t: Ticket) {
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    status: t.status,
    category: t.category,
    priority: t.priority,
    triageStatus: t.triageStatus,
    customerId: t.customerId,
    assigneeId: t.assigneeId,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  }
}

function toReplyJson(r: TicketReply) {
  return {
    id: r.id,
    ticketId: r.ticketId,
    authorId: r.authorId,
    body: r.body,
    createdAt: r.createdAt.toISOString(),
    author: r.author,
  }
}

export function createTicketsRouter(ticketService: TicketService, attachmentService: AttachmentService) {
  const router = Router()

  router.use(requireAuth)

  router.get(
    '/',
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      const status = typeof req.query.status === 'string' ? req.query.status : undefined
      const page = typeof req.query.page === 'string' ? req.query.page : undefined
      const result = await ticketService.list(req.user, { status, page })
      res.json({ ...result, items: result.items.map(toTicketJson) })
    }),
  )

  router.post(
    '/',
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      const ticket = await ticketService.create(req.user, req.body)
      res.status(201).json(toTicketJson(ticket))
    }),
  )

  router.get(
    '/:id',
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      const ticket = await ticketService.getDetails(req.user, String(req.params.id))
      res.json({
        ...toTicketJson(ticket),
        replies: ticket.replies.map(toReplyJson),
        attachments: ticket.attachments,
      })
    }),
  )

  router.post(
    '/:id/assign',
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      const ticket = await ticketService.assign(req.user, String(req.params.id))
      res.json(toTicketJson(ticket))
    }),
  )

  router.post(
    '/:id/resolve',
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      const ticket = await ticketService.resolve(req.user, String(req.params.id))
      res.json(toTicketJson(ticket))
    }),
  )

  router.post(
    '/:id/replies',
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      const reply = await ticketService.addReply(req.user, String(req.params.id), req.body)
      res.status(201).json(toReplyJson(reply))
    }),
  )

  router.post(
    '/:id/attachments',
    upload.single('file'),
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      const file = req.file
        ? {
            originalname: req.file.originalname,
            mimetype: req.file.mimetype,
            size: req.file.size,
            buffer: req.file.buffer,
          }
        : undefined
      const attachment = await attachmentService.upload(req.user, String(req.params.id), file)
      res.status(201).json(attachment)
    }),
  )

  router.post(
    '/:id/suggest-reply',
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      const suggestion = await ticketService.suggestReply(req.user, String(req.params.id))
      res.json({ suggestion })
    }),
  )

  return router
}
