import { TicketStats } from '../domain/ticket'
import { TicketRepository } from '../repositories/ticket-repository'

export class StatsService {
  constructor(private tickets: TicketRepository) {}

  getStats(): Promise<TicketStats> {
    return this.tickets.getStats()
  }
}
