import { getConfig } from './config/env'
import { createApp } from './http/app'
import { attachmentRepository } from './repositories/attachment-repository'
import { checkDatabaseHealth } from './repositories/prisma'
import { replyRepository } from './repositories/reply-repository'
import { ticketRepository } from './repositories/ticket-repository'
import { userRepository } from './repositories/user-repository'
import { AttachmentService } from './services/attachment-service'
import { AuthService } from './services/auth-service'
import { HealthService } from './services/health-service'
import { StatsService } from './services/stats-service'
import { TicketService } from './services/ticket-service'

const config = getConfig()
const healthService = new HealthService(checkDatabaseHealth)
const authService = new AuthService(userRepository)
const ticketService = new TicketService(ticketRepository, replyRepository, userRepository)
const attachmentService = new AttachmentService(attachmentRepository, ticketService)
const statsService = new StatsService(ticketRepository)

const app = createApp({
  corsOrigin: config.CORS_ORIGIN,
  healthService,
  authService,
  ticketService,
  attachmentService,
  statsService,
})

app.listen(config.PORT, () => {
  console.log(`API rodando em http://localhost:${config.PORT}`)
})
