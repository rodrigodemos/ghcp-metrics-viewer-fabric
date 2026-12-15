import { AudienceType, UserDataFunctions, type RayfinContext } from '@microsoft/fabric-user-data-functions';
import { adminAllowed, connect, readControls, requireAdmin, saveControls } from './controls.js';
import type { Controls } from '@metrics/shared';

export type AppSchema = Record<string, never>;
const udf = new UserDataFunctions();

udf.func('readControls', async (ctx: RayfinContext<AppSchema, AudienceType.Sql>): Promise<Controls> => {
  requireAdmin(ctx.user.id, ctx.Secrets.ADMIN_SUBJECT_IDS);
  const pool = await connect({
    server: ctx.Secrets.CONTROL_SQL_SERVER,
    database: ctx.Secrets.CONTROL_SQL_DATABASE,
    token: ctx.Tokens.Sql,
  });
  try { return await readControls(pool); }
  finally { await pool.close(); }
}, []);

udf.func('adminCapability', async (ctx: RayfinContext<AppSchema>): Promise<boolean> => {
  return adminAllowed(ctx.user.id, ctx.Secrets.ADMIN_SUBJECT_IDS);
}, []);

udf.func('saveControls', async (
  ctx: RayfinContext<AppSchema, AudienceType.Sql>,
  requestJson: string,
): Promise<{ revision: string }> => {
  requireAdmin(ctx.user.id, ctx.Secrets.ADMIN_SUBJECT_IDS);
  if (Buffer.byteLength(requestJson, 'utf8') > 512000) throw new Error('Control batch exceeds 512 KB limit');
  const input: unknown = JSON.parse(requestJson);
  const pool = await connect({
    server: ctx.Secrets.CONTROL_SQL_SERVER,
    database: ctx.Secrets.CONTROL_SQL_DATABASE,
    token: ctx.Tokens.Sql,
  });
  try { return await saveControls(pool, ctx.user.id, input); }
  finally { await pool.close(); }
}, []);
