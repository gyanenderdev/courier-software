import { BadRequestException, Body, PipeTransform, Query } from '@nestjs/common';
import { ZodType } from 'zod';

export class ZodPipe<T> implements PipeTransform {
  constructor(private readonly schema: ZodType<T>) {}
  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return result.data;
  }
}

export const ZodBody = <T>(schema: ZodType<T>) => Body(new ZodPipe(schema));
export const ZodQuery = <T>(schema: ZodType<T>) => Query(new ZodPipe(schema));
