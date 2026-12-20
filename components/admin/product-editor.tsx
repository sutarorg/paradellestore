'use client';
import type { ProductRecord, Costs } from '@/lib/admin/models';
import { ProductWizard } from './product-wizard';

// Wizard replaces tab-based editor for new product creation; edit also uses wizard for consistency
export function ProductEditor({
  record,
  defaults,
  preview = false,
}: {
  preview?: boolean;
  record?: ProductRecord;
  defaults?: Costs;
}) {
  return <ProductWizard record={record} defaults={defaults} preview={preview} />;
}
