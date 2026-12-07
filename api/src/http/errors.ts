import { NextFunction, Request, Response } from 'express'
import { AppError } from '../domain/errors'

export class HttpError extends AppError {}

export function asyncHandler<Req extends Request = Request>(
  fn: (req: Req, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req as Req, res, next).catch(next)
  }
}

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: 'not_found', message: 'Rota não encontrada' })
}

function isNamedError(err: unknown): err is { name: string; message?: string } {
  return typeof err === 'object' && err !== null && 'name' in err && typeof (err as { name: unknown }).name === 'string'
}

function isParseError(err: unknown): err is { type: string } {
  return typeof err === 'object' && err !== null && 'type' in err && (err as { type: unknown }).type === 'entity.parse.failed'
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: err.code, message: err.message })
  }
  if (isNamedError(err) && err.name === 'MulterError') {
    return res.status(422).json({ error: 'validation_error', message: err.message || 'Erro no envio do arquivo' })
  }
  if (isParseError(err)) {
    return res.status(400).json({ error: 'bad_request', message: 'JSON inválido' })
  }
  console.log('erro inesperado', err)
  res.status(500).json({ error: 'internal_error', message: 'Erro interno' })
}
