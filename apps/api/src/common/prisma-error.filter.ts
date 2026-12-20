import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';

/** Turns common database errors into clear 4xx responses. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaErrorFilter implements ExceptionFilter {
  catch(e: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const map: Record<string, [number, string]> = {
      P2002: [HttpStatus.CONFLICT, `Already exists (${(e.meta?.target as string[] | undefined)?.join(', ') ?? 'unique value'})`],
      P2025: [HttpStatus.NOT_FOUND, 'Record not found'],
      P2003: [HttpStatus.BAD_REQUEST, 'Linked record not found or still in use'],
    };
    const hit = map[e.code];
    if (!hit) {
      Logger.error(e.message, 'Prisma');
      return res.status(500).json({ statusCode: 500, message: 'Database error' });
    }
    res.status(hit[0]).json({ statusCode: hit[0], message: hit[1] });
  }
}
