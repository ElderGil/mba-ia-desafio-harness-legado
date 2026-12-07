import { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { getConfig } from '../../config/env'
import { CurrentUser, Role } from '../../domain/ticket'

export interface AuthenticatedRequest extends Request {
  user: CurrentUser
}

const VALID_ROLES = new Set<Role>(['customer', 'agent', 'admin'])

function parseTokenPayload(payload: unknown): CurrentUser | null {
  if (typeof payload !== 'object' || payload === null) return null
  const record = payload as Record<string, unknown>
  if (typeof record.sub !== 'string' || typeof record.role !== 'string') return null
  if (!VALID_ROLES.has(record.role as Role)) return null
  return { id: record.sub, role: record.role as Role }
}

export function signToken(user: { id: string; role: Role }) {
  return jwt.sign({ sub: user.id, role: user.role }, getConfig().JWT_SECRET, { expiresIn: '8h' })
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'unauthorized', message: 'Token ausente' })
  }
  try {
    const raw = jwt.verify(header.slice(7), getConfig().JWT_SECRET)
    const user = parseTokenPayload(raw)
    if (!user) {
      return res.status(401).json({ error: 'unauthorized', message: 'Token inválido' })
    }
    ;(req as AuthenticatedRequest).user = user
    next()
  } catch {
    return res.status(401).json({ error: 'unauthorized', message: 'Token inválido' })
  }
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = (req as Partial<AuthenticatedRequest>).user
    if (!user || !roles.includes(user.role)) {
      return res.status(403).json({ error: 'forbidden', message: 'Sem permissão' })
    }
    next()
  }
}
