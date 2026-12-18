import { audit } from '../audit';
import { Db } from '../db';
import { normalizePhone } from '../phone';

/** ينشئ حساب إدارة. يُشغَّل من الخادم نفسه فقط، ولا يوجد طريق آخر لذلك. */
export async function createAdmin(db: Db, rawPhone: string, name: string) {
  const phone = normalizePhone(rawPhone);
  await db.tx(async (c) => {
    await c.query('INSERT INTO users (phone) VALUES ($1) ON CONFLICT (phone) DO NOTHING', [phone]);
    const { rows: [u] } = await c.query('SELECT id FROM users WHERE phone = $1', [phone]);
    const { rows: [m] } = await c.query(
      `INSERT INTO memberships (user_id, role, display_name, status) VALUES ($1,'admin',$2,'active')
       ON CONFLICT (user_id, facility_id, role) DO UPDATE SET status = 'active' RETURNING id`, [u.id, name]);
    await audit(c, null, { action: 'admin.create', targetType: 'membership', targetId: m.id });
  });
  return phone;
}

if (require.main === module) {
  const [phone, name] = process.argv.slice(2);
  if (!phone || !name) {
    console.error('Usage: npm run admin:create -- <phone> "<name>"');
    process.exit(1);
  }
  const db = new Db();
  createAdmin(db, phone, name)
    .then((p) => console.log(`admin ready: ${p}`))
    .catch((e) => { console.error(e.message); process.exitCode = 1; })
    .finally(() => db.pool.end());
}
