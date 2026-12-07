import { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import {
  Ticket,
  TicketCategory,
  TicketPriority,
  TicketStats,
  TicketStatus,
  TicketWithDetails,
} from '../domain/ticket'

export type TicketFilter = {
  customerId?: string
  status?: TicketStatus
}

export type TicketUpdate = Partial<Pick<Ticket, 'status' | 'assigneeId' | 'category' | 'priority' | 'triageStatus'>>

export interface TicketRepository {
  create(data: { title: string; description: string; customerId: string }): Promise<Ticket>
  findById(id: string): Promise<Ticket | null>
  findByIdWithDetails(id: string): Promise<TicketWithDetails | null>
  list(filter: TicketFilter, page: number, pageSize: number): Promise<{ items: Ticket[]; total: number }>
  update(id: string, data: TicketUpdate): Promise<Ticket>
  findPendingForTriage(limit: number): Promise<Ticket[]>
  getStats(): Promise<TicketStats>
}

class PrismaTicketRepository implements TicketRepository {
  create(data: { title: string; description: string; customerId: string }) {
    return prisma.ticket.create({ data })
  }

  findById(id: string) {
    return prisma.ticket.findUnique({ where: { id } })
  }

  findByIdWithDetails(id: string) {
    return prisma.ticket.findUnique({
      where: { id },
      include: {
        replies: {
          orderBy: { createdAt: 'asc' },
          include: { author: { select: { id: true, name: true, role: true } } },
        },
        attachments: { orderBy: { createdAt: 'asc' } },
      },
    })
  }

  async list(filter: TicketFilter, page: number, pageSize: number) {
    const where: Prisma.TicketWhereInput = {}
    if (filter.customerId) where.customerId = filter.customerId
    if (filter.status) where.status = filter.status
    const [items, total] = await Promise.all([
      prisma.ticket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.ticket.count({ where }),
    ])
    return { items, total }
  }

  update(id: string, data: TicketUpdate) {
    return prisma.ticket.update({ where: { id }, data })
  }

  findPendingForTriage(limit: number) {
    return prisma.ticket.findMany({
      where: { triageStatus: 'pending' },
      orderBy: { createdAt: 'asc' },
      take: limit,
    })
  }

  async getStats(): Promise<TicketStats> {
    const [statusRows, categoryRows, priorityRows] = await Promise.all([
      prisma.ticket.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.ticket.groupBy({ by: ['category'], _count: { _all: true } }),
      prisma.ticket.groupBy({ by: ['priority'], _count: { _all: true } }),
    ])

    const byStatus: Record<TicketStatus, number> = { open: 0, in_progress: 0, resolved: 0 }
    for (const row of statusRows) {
      byStatus[row.status] = row._count._all
    }

    const byCategory: Record<TicketCategory | 'untriaged', number> = {
      billing: 0,
      technical: 0,
      account: 0,
      other: 0,
      untriaged: 0,
    }
    for (const row of categoryRows) {
      byCategory[row.category || 'untriaged'] = row._count._all
    }

    const byPriority: Record<TicketPriority | 'untriaged', number> = {
      low: 0,
      medium: 0,
      high: 0,
      urgent: 0,
      untriaged: 0,
    }
    for (const row of priorityRows) {
      byPriority[row.priority || 'untriaged'] = row._count._all
    }

    return { byStatus, byCategory, byPriority }
  }
}

export const ticketRepository: TicketRepository = new PrismaTicketRepository()
