import { BadRequestException, Body, PipeTransform, Query } from '@nestjs/common';
import { z, ZodType } from 'zod';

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

/**
 * Like schema.partial(), but fields left out stay out. (Zod 4's .partial() still fills
 * .default() values, so a PATCH of one field would reset every defaulted field.)
 */
export function patchOf<S extends z.ZodRawShape>(schema: z.ZodObject<S>): ReturnType<z.ZodObject<S>['partial']> {
  const shape: Record<string, z.ZodType> = {};
  for (const [k, v] of Object.entries(schema.shape)) {
    const inner = v instanceof z.ZodDefault ? (v.removeDefault() as z.ZodType) : (v as z.ZodType);
    shape[k] = inner.optional();
  }
  return z.object(shape) as unknown as ReturnType<z.ZodObject<S>['partial']>;
}
