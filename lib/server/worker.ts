import { first, need, tx, audit, Fault, type Tx } from './base';
import { razor, refundUpdate } from './checkout';

export async function runOne() {
  const w = await tx(async (s) => {
    const [w] =
      await s`select * from work_queue where (stage in ('queued','waiting') and run_after<=now() or stage='leased' and lease_until<now()) and kind in ('refund','refund-check') order by created_at for update skip locked limit 1`;
    if (!w) return null;
    const lease = crypto.randomUUID();
    await s`update work_queue set stage='leased',lease=${lease},lease_until=now()+interval '90 seconds',attempts=attempts+1 where id=${w.id}`;
    return { ...w, lease, id: String(w.id) } as typeof w & { lease: string; id: string };
  });
  if (!w) return false;
  const owned = async (s: Tx) => {
    const [r] =
      await s`select id from work_queue where id=${w.id} and lease=${w.lease} and stage='leased' for update`;
    need(r, 409, 'Work claim expired.');
  };
  const done = (s: Tx) => s`update work_queue set stage='done',lease=null,lease_until=null where id=${w.id}`;
  try {
    if (w.refund_id) {
      const f = await tx(async (s) => first(await s`select * from refunds where id=${w.refund_id}`));
      if (!['processed', 'failed'].includes(f.status)) {
        const response = f.provider_id
          ? await razor(`refunds/${f.provider_id}`)
          : await razor(
              `payments/${f.payment_id}/refund`,
              { amount: f.amount, speed: 'normal', receipt: f.id },
              { 'X-Refund-Idempotency': f.id },
            );
        await tx(async (s) => {
          await owned(s);
          await refundUpdate(s, response, f.id);
          await done(s);
        });
      } else
        await tx(async (s) => {
          await owned(s);
          await done(s);
        });
      return true;
    }
    // No other job kinds remain — mark unknown as failed to avoid infinite loop
    await tx(async (s) => {
      await s`update work_queue set stage='failed',error='Unknown job kind',lease=null where id=${w.id}`;
    });
    return true;
  } catch (err) {
    await tx(async (s) => {
      const [a] = await s`select id from work_queue where id=${w.id} and lease=${w.lease} for update`;
      if (!a) return;
      const message =
        err instanceof Fault ? err.message : 'Task was not confirmed. Check provider status before retrying.';
      const retry = !!w.refund_id && w.attempts < 5;
      await s`update work_queue set stage=${retry ? 'waiting' : 'failed'},error=${message},lease=null,run_after=now()+interval '1 minute' where id=${w.id}`;
      await audit(
        s,
        null,
        'Worker attention required',
        'refund',
        w.refund_id ?? w.job_id,
        message,
      );
    });
  }
  return true;
}

export async function maintain() {
  return tx(async (s) => {
    await s`insert into work_queue(kind,refund_id) select 'refund-check',r.id from refunds r where r.status='pending' and r.provider_id is not null and not exists(select 1 from work_queue w where w.refund_id=r.id and (w.stage in ('queued','leased','waiting') or w.created_at>now()-interval '10 minutes')) order by r.updated_at limit 10 on conflict do nothing`;
    await s`delete from checkout_intents where state='expired' and created_at<now()-interval '90 days' and not exists(select 1 from orders where intent_id=checkout_intents.id)`;
    await s`delete from rate_windows where expires_at<now()`;
    await s`delete from staff_sessions where expires_at<=now()`;
    await s`delete from reservations where expires_at<now()`;
    await s`update checkout_intents set state='expired',address=null,email=null where state='quoted' and expires_at<now()`;
    await s`update checkout_intents set address=null,email=null,state='expired' where state='opened' and expires_at<now()-interval '30 days'`;
  });
}
