// Notification preferences that live beside the push and email switches (2026-12-02): each person's quiet hours and whether 18+
// series may appear in their push and email, with the last email failure, for Profile -> Notifications; and the server-wide
// quiet hours of the notification targets, for the admin. The holding and the catch-up are lib/notify/held.ts and catchUp.ts.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, requireAdmin, userIdOf } from '../lib/auth';
import { one, q } from '../lib/db';
import { inQuiet, quietOf, quietNow } from '../lib/notify/held';

const hour = z.number().int().min(0).max(23);
const quietBody = z.object({ on: z.boolean(), from: hour, to: hour });
/** The server's time zone, the one the hours are read in: the person sees it beside the hours. */
const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export default async function notifyPrefsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);

  /** This person's quiet hours, 18+ choice and last email failure. */
  app.get('/api/me/notify-prefs', async (req) => {
    const u = await one<{ on: boolean; from: number; to: number; adult: boolean; err: string | null; err_at: string | null }>(
      `SELECT quiet_hours_on AS on, quiet_from AS from, quiet_to AS to, notify_adult AS adult,
              notify_email_error AS err, notify_email_error_at AS err_at FROM users WHERE id = $1`, [userIdOf(req)]);
    const quiet = quietOf(u);
    return {
      quietHours: { ...quiet, now: inQuiet(quiet, quietNow()) },
      adult: u?.adult === true,
      timezone: timezone(),
      emailError: u?.err ? { message: u.err, at: u.err_at } : null,
    };
  });

  /** Change any of them; what is left out stays. */
  app.put('/api/me/notify-prefs', async (req, reply) => {
    const b = z.object({ quietHours: quietBody.optional(), adult: z.boolean().optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request', message: 'Quiet hours need on/off and two hours from 0 to 23.' });
    const uid = userIdOf(req);
    if (b.data.quietHours) {
      const { on, from, to } = b.data.quietHours;
      await q('UPDATE users SET quiet_hours_on = $2, quiet_from = $3, quiet_to = $4 WHERE id = $1', [uid, on, from, to]);
    }
    if (b.data.adult !== undefined) await q('UPDATE users SET notify_adult = $2 WHERE id = $1', [uid, b.data.adult]);
    return { ok: true };
  });

  /** Admin: the notification targets' quiet hours (webhook, ntfy, Discord, Home Assistant, email targets). */
  app.get('/api/admin/notify-quiet', { preHandler: requireAdmin }, async () => {
    const s = await one<{ on: boolean; from: number; to: number }>(
      'SELECT targets_quiet_on AS on, targets_quiet_from AS from, targets_quiet_to AS to FROM server_settings WHERE id = 1');
    const quiet = quietOf(s);
    return { ...quiet, now: inQuiet(quiet, quietNow()), timezone: timezone() };
  });
  app.put('/api/admin/notify-quiet', { preHandler: requireAdmin }, async (req, reply) => {
    const b = quietBody.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'bad_request', message: 'Quiet hours need on/off and two hours from 0 to 23.' });
    await q('UPDATE server_settings SET targets_quiet_on = $1, targets_quiet_from = $2, targets_quiet_to = $3 WHERE id = 1', [b.data.on, b.data.from, b.data.to]);
    return { ok: true };
  });
}
