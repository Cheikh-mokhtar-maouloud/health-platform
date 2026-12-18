import { Buffer } from 'buffer';
import m1 from '../../server/migrations/001_core.sql';
import m2 from '../../server/migrations/002_records.sql';
import m3 from '../../server/migrations/003_clinic_lab_export.sql';
import { AccessController } from '../../server/dist/src/access';
import { AppointmentsController } from '../../server/dist/src/appointments';
import { AuthController } from '../../server/dist/src/auth';
import { DemoController, DemoService } from '../../server/dist/src/demo';
import { ExportsController } from '../../server/dist/src/exports';
import { AccessGuard } from '../../server/dist/src/guard';
import { LabsController } from '../../server/dist/src/labs';
import { AdminController, MembersController } from '../../server/dist/src/members';
import { PatientsController } from '../../server/dist/src/patients';
import { PrescriptionsController } from '../../server/dist/src/prescriptions';
import { RecordsController } from '../../server/dist/src/records';
import { StockController } from '../../server/dist/src/stock';
import { setTransport } from '../src/api';
import { start } from '../src/app';
import { openDb } from './db';
import { createServer } from './nest';

(globalThis as any).Buffer = Buffer;
const bar = document.getElementById('bar')!, boot = document.getElementById('boot')!;
const sizes: Record<string, number> = JSON.parse(boot.dataset.sizes!);
const total = Object.values(sizes).reduce((a, b) => a + b, 0);
let got = 0;
async function load(name: string) {
  const res = await fetch(name);
  if (!res.ok || !res.body) throw new Error(`${name}: ${res.status}`);
  const parts: Uint8Array[] = [], reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    bar.style.width = `${Math.min(100, (got / total) * 100)}%`;
  }
  return new Blob(parts as BlobPart[]).arrayBuffer();
}
(async () => {
  const [wasm, data] = await Promise.all(Object.keys(sizes).map(load));
  const b64: string = JSON.parse(new TextDecoder().decode(data));
  await openDb({ wasm, data: new Uint8Array(Buffer.from(b64, 'base64')).buffer }, [m1, m2, m3]);
  const server = createServer([AuthController, PatientsController, MembersController, AdminController, AccessController, RecordsController,
    PrescriptionsController, AppointmentsController, LabsController, ExportsController, StockController, DemoController], AccessGuard);
  await server.get(DemoService).seed();
  setTransport(server.handle);
  await server.handle('POST', '/demo/login', { who: 'patient' });
  boot.remove();
  start(true);
})().catch((e) => {
  console.error(e);
  document.getElementById('say')!.textContent = 'تعذر التشغيل على هذا المتصفح. جرّب متصفح Chrome أو Safari حديثًا، أو أعد التحميل. (Chargement impossible)';
});
