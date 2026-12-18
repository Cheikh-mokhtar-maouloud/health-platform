import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { actAs, api, ApiError, get, post } from './api';
import { Login, logout, Totp, Welcome } from './auth';
import { DeskSpace, DoctorSpace } from './clinic';
import { AdminSpace, LabSpace, PharmacySpace } from './counter';
import { getLang, sep, setLang, stamp, t } from './i18n';
import { Logo } from './logo';
import { PatientSpace, Shared } from './patient';
import { Btn, Card, Err, Num, Toasts } from './ui';
import './style.css';
import './splash.css';

const WHO: [string, () => string][] = [
  ['patient', () => t('المريضة مريم', 'Patiente')], ['aicha', () => t('د. عائشة', 'Dr Aïcha')], ['mohamed', () => t('د. محمد', 'Dr Mohamed')], ['desk', () => t('السكرتيرة', 'Secrétaire')],
  ['pharmacy', () => t('الصيدلية', 'Pharmacie')], ['lab', () => t('المختبر', 'Laboratoire')], ['admin', () => t('الإدارة', 'Admin')],
];
/** شريط التجربة: تبديل الأدوار، وهاتف وهمي تصل إليه الرسائل */
function DemoBar({ changed, who, setWho }: { changed: () => void; who: string; setWho: (w: string) => void }) {
  const [open, setOpen] = useState(false), [sms, setSms] = useState<any[]>([]), [seen, setSeen] = useState(0);
  useEffect(() => { const f = () => get('/demo/sms').then(setSms, () => {}); f(); const x = setInterval(f, 2500); return () => clearInterval(x); }, []);
  const fresh = sms.filter((m) => +new Date(m.at) > seen).length;
  return <div className="demo"><div className="in">
    <button type="button" aria-expanded={open} aria-pressed={open} onClick={() => { setOpen(!open); setSeen(Date.now()); }}>{t('الرسائل', 'SMS')}{fresh ? ` (${fresh})` : ''}</button>
    {WHO.map(([k, l]) => <button type="button" key={k} aria-pressed={who === k} onClick={async () => { await post('/demo/login', { who: k }); setWho(k); setOpen(false); changed(); }}>{l()}</button>)}</div>
    {open && <div className="sms" role="dialog" aria-label={t('رسائل تجريبية', 'SMS de démonstration')}><div className="bet"><h2>{t('رسائل SMS التجريبية', 'SMS simulés')}</h2><Btn s k="o" onClick={() => setOpen(false)}>{t('إغلاق', 'Fermer')}</Btn></div>{sms.length ? sms.map((m, i) => <Card key={i}><small><Num>{m.phone}</Num>{sep()}{stamp(m.at)}</small><p>{m.text}</p></Card>) : <p className="m">{t('لا توجد رسائل بعد.', 'Aucun message.')}</p>}</div>}</div>;
}

function Pending({ m }: { m: any }) {
  return <div className="pad narrow"><Card k="band"><h1>{m.status === 'pending' ? t('طلبك قيد المراجعة', 'Demande en cours d’examen') : m.status === 'rejected' ? t('لم يُقبل الطلب', 'Demande refusée') : t('هذا الحساب موقوف', 'Compte suspendu')}</h1><p>{m.status === 'pending' ? t('تتأكد الإدارة من ترخيصك قبل أن يعمل الحساب.', 'L’administration vérifie votre licence.') : t('اتصل بالإدارة لمعرفة السبب.', 'Contactez l’administration.')}</p></Card></div>;
}

export function App({ demo }: { demo: boolean }) {
  const [, redraw] = useState(0), [me, setMe] = useState<any>(undefined), [patients, setPatients] = useState<any[]>([]), [space, setSpace] = useState(''), [toast, setToast] = useState(''), [error, setError] = useState(''), [adding, setAdding] = useState(false), [who, setWho] = useState(''), [session, setSession] = useState(0);
  const timer = useRef(0);
  const say = useCallback((m: string) => { setToast(m); clearTimeout(timer.current); timer.current = window.setTimeout(() => setToast(''), 4000); }, []);
  const load = useCallback(async () => {
    setError(''); actAs();
    try { const [a, b] = await Promise.all([api('GET', '/me'), api('GET', '/patients')]); setPatients(b); setMe(a); } catch (e) { if ((e as ApiError).status === 401) setMe(null); else setError((e as Error).message); }
  }, []);
  useEffect(() => { load(); const out = () => setMe(null); addEventListener('signed-out', out); return () => removeEventListener('signed-out', out); }, [load]);
  const enter = () => { setToast(''); setSpace(''); setAdding(false); setSession((x) => x + 1); load(); };
  const lang = () => redraw((x) => x + 1);

  const share = /^#share-([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1];
  if (share) return <Shared token={share} />;

  const spaces: [string, string][] = me ? [...(patients.length ? [['patient', t('حسابي كمريض', 'Espace patient')] as [string, string]] : []), ...me.memberships.map((m: any): [string, string] => [m.id, m.facility ? `${m.displayName}${sep()}${m.facility.name}` : t('الإدارة', 'Administration')])] : [];
  const working = me?.memberships.find((m: any) => m.status === 'active') ?? me?.memberships[0];
  const at = spaces.some(([k]) => k === space) ? space : working?.id ?? spaces[0]?.[0];
  const m = me?.memberships.find((x: any) => x.id === at);
  actAs(m?.status === 'active' ? m.id : undefined);

  let body;
  if (error) body = <div className="pad narrow"><Err e={error} /><Btn onClick={load}>{t('إعادة المحاولة', 'Réessayer')}</Btn></div>;
  else if (me === undefined) body = <p className="pad m" role="status">{t('جارٍ التحميل…', 'Chargement…')}</p>;
  else if (!me) body = <Login done={enter} changed={lang} />;
  else if (adding || !at) body = <Welcome done={enter} back={at ? () => setAdding(false) : undefined} />;
  else if (m && !me.strong) body = <Totp enabled={me.totpEnabled} done={load} />;
  else if (m && m.status !== 'active') body = <Pending m={m} />;
  else body = !m ? <PatientSpace patients={patients} refresh={load} /> : { doctor: <DoctorSpace m={m} />, secretary: <DeskSpace />, pharmacist: <PharmacySpace m={m} />, lab_tech: <LabSpace m={m} />, admin: <AdminSpace /> }[m.role as string];

  return <Toasts.Provider value={say}>
    {demo && <DemoBar who={who} setWho={setWho} changed={enter} />}
    {me && <header className="top"><div className="in"><Logo size={38} /><b className="grow">{t('المنصة الصحية', 'Plateforme santé')}</b>
      {spaces.length > 0 && <select aria-label={t('الحساب', 'Compte')} value={adding ? '' : at ?? ''} onChange={(e) => { if (e.target.value === '+') setAdding(true); else { setAdding(false); setSpace(e.target.value); } }}>{adding && <option value="">…</option>}{spaces.map(([k, l]) => <option key={k} value={k}>{l}</option>)}{!patients.length && <option value="+">{t('+ حساب آخر', '+ Autre compte')}</option>}{patients.length > 0 && <option value="+">{t('+ حساب مهني', '+ Compte professionnel')}</option>}</select>}
      <button type="button" lang={getLang() === 'ar' ? 'fr' : 'ar'} onClick={() => { setLang(getLang() === 'ar' ? 'fr' : 'ar'); lang(); }}>{getLang() === 'ar' ? 'FR' : 'ع'}</button>
      <button type="button" onClick={async () => { await logout().catch(() => {}); setMe(null); setPatients([]); setWho(''); }}>{t('خروج', 'Quitter')}</button></div></header>}
    <div key={`${session}-${at}-${adding}`}>{body}</div>
    {toast && <div className="toast" role="status">{toast}</div>}
  </Toasts.Provider>;
}

const Splash = () => {
  const [on, setOn] = useState(true);
  useEffect(() => { const x = setTimeout(() => setOn(false), 2900); return () => clearTimeout(x); }, []);
  return on ? <div className="splash" aria-hidden="true"><Logo size={190} animated /><h1 className="w1">{t('المنصة الصحية', 'Plateforme santé')}</h1><p className="w2">{t('ملف واحد، أينما تعالجت', 'Un seul dossier, où que vous soyez')}</p></div> : null;
};
export function start(demo: boolean) {
  setLang(getLang());
  createRoot(document.getElementById('root')!).render(<><Splash /><App demo={demo} /></>);
}
