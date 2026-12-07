import { PrismaClient } from '@prisma/client'
import { getConfig, getDatabaseUrl } from '../config/env'

const config = getConfig()

export const prisma = new PrismaClient({
  datasources: { db: { url: getDatabaseUrl() } },
  log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
})

export async function checkDatabaseHealth(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`
}
