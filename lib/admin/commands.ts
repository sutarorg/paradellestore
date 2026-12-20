// biome-ignore-all lint/correctness/noUnusedImports lint/correctness/noUnusedVariables: command schemas keep slot for future variants
import { z } from 'zod';
import {
  draftSchema,
  manualSchema,
  refSchema,
  key,
  settings,
  settingsSections,
  type Scope,
} from './models';
import { draftIssues, manualIssues, meeshoUrl } from './rules';
const ref = { ref: refSchema },
  refs = z
    .array(refSchema)
    .min(1)
    .max(50)
    .refine((v) => new Set(v.map((x) => x.id)).size === v.length),
  slot = z.int().min(0).max(4);
const op = <K extends string, S extends z.ZodRawShape>(k: K, s: S) => z.object({ op: z.literal(k), ...s });
export const command = z.discriminatedUnion('op', [
  op('product.save', {
    ref: refSchema.nullable(),
    draft: draftSchema,
    intent: z.enum(['draft', 'publish', 'update']),
  }),
  op('product.transition', { refs, to: z.enum(['draft', 'published', 'archived']) }),
  op('product.delete', ref),
  op('product.duplicate', ref),
  op('stock.adjust', {
    ...ref,
    delta: z
      .int()
      .min(-1000000)
      .max(1000000)
      .refine((n) => n !== 0),
    reason: z.string().trim().min(3).max(500),
  }),
  op('order.fulfil', { ...ref, manual: manualSchema }),
  op('order.refund', { ...ref, amountPaise: z.int().positive(), reason: z.string().trim().min(3).max(500) }),
  op('order.check-refund', ref),
  op('review.moderate', { ...ref, to: z.enum(['published', 'unpublished', 'rejected']) }),
  op('settings.save', {
    revision: z.int().nonnegative(),
    section: z.enum(settingsSections),
    value: z.unknown(),
  }),
]);
export type Command = z.infer<typeof command>;
export const scopes: Record<string, Scope> = {
  product: 'catalogue',
  stock: 'inventory',
  order: 'orders',
  review: 'reviews',
  settings: 'settings',
};
export function checkCommand(c: Command) {
  switch (c.op) {
    case 'product.save':
      return draftIssues(c.draft, c.intent !== 'draft');
    case 'order.fulfil':
      return manualIssues(c.manual);
    case 'settings.save': {
      const result = settings.shape[c.section].safeParse(c.value);
      if (!result.success) return ['Check the fields in this settings section.'];
      if (
        c.section === 'social' &&
        Object.values(result.data).some(
          (v) => v && !(typeof v === 'string' && URL.canParse(v) && new URL(v).protocol === 'https:'),
        )
      )
        return ['Use full HTTPS social links.'];
      return [];
    }
    default:
      return [];
  }
}
export const receipt = z.object({
  id: key,
  revision: z.int().nonnegative(),
  eventId: key,
  productId: key.optional(),
  outcome: z.enum(['applied', 'queued']),
});
export type Receipt = z.infer<typeof receipt>;
export type Result<T> = { ok: true; value: T } | { ok: false; message: string };

/** A queue acknowledgement is not a commit. */
export function queued(c: Command) {
  return ['order.refund', 'order.check-refund'].includes(c.op);
}
