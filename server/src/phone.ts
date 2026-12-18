import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength, Matches } from 'class-validator';

/** رقم من 8 خانات يُعد موريتانيًا (+222)؛ وغيره يُكتب بالصيغة الدولية. */
export function normalizePhone(raw: string): string {
  const s = raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\s().-]/g, '')
    .replace(/^00/, '+');
  return /^\d{8}$/.test(s) ? `+222${s}` : s;
}

export const IsPhone = () =>
  applyDecorators(
    Transform(({ value }) => (typeof value === 'string' ? normalizePhone(value) : value)),
    Matches(/^\+(222\d{8}|(?!222)\d{8,15})$/, { message: 'رقم الهاتف غير صحيح' }),
  );

/** نص مطلوب، بلا فراغات في طرفيه */
export const Text = (max: number) =>
  applyDecorators(
    Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)),
    IsString(),
    MinLength(1),
    MaxLength(max),
  );
