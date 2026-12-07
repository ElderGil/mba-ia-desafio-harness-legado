import path from 'node:path'
import { z } from 'zod'

const configSchema = z.object({
  DATABASE_URL: z.string().min(1).optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  JWT_SECRET: z.string().min(1).default('dev-secret'),
  AI_MODE: z.enum(['fake', 'openai']).default('fake'),
  OPENAI_API_KEY: z.string().optional(),
  UPLOAD_DIR: z.string().min(1).default('/tmp/balcao/uploads'),
  TRIAGE_INTERVAL_MS: z.coerce.number().int().positive().default(2000),
})

export function getConfig() {
  return configSchema.parse(process.env)
}

export function getDatabaseUrl(): string {
  const url = getConfig().DATABASE_URL
  if (!url) {
    throw new Error('DATABASE_URL não configurada')
  }
  return url
}

export function getUploadDir(): string {
  return path.resolve(getConfig().UPLOAD_DIR)
}
