import { useEffect, useState } from 'react';
import { api, ApiError, post } from './api';
import { PatientForm } from './auth';
import { ageOf, day, sep, stamp, t, weekdayName } from './i18n';
import { boxes, Facts, LabCard, RX_STATUS, RxPaper, Shares, Visits } from './record';
import { Btn, Card, Check, Chips, Err, Field, Head, Loaded, None, Num, Select, Shell, Sure, Tag, useAct, useLoad, useStack, useToast } from './ui';

const today = () => new Date().toISOString().slice(0, 10);
const plus = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const STATUS: Record<string, () => string> = { pending: () => t('بانتظار التأكيد', 'À confirmer'), confirmed: () => t('مؤكد', 'Confirmé'), arrived: () => t('في الانتظار', 'En attente'), done: () => t('انتهت', 'Terminé'), no_show: () => t('لم يأت', 'Absent') };

// ---------- مشترك بين الطبيب والسكرتيرة ----------
function Day({ openFile, walkIn }: { openFile?: (p: any) => void; walkIn: () => void }) {
  const doctors = useLoad('/clinic/doctors'), [doc, setDoc] = useState(''), [date, setDate] = useState(today());
  const id = doc || doctors.data?.[0]?.id;
  const r = useLoad(id ? `/clinic/appointments?doctorId=${id}&date=${date}` : null), act = useAct();
  useEffect(() => { const x = setInterval(r.reload, 20_000); return () => clearInterval(x); }, [r.reload]);
  const set = (a: any, status: string) => act.run(async () => { await post(`/clinic/appointments/${a.id}/status`, { status }); r.reload(); });
  return <>
    <Head title={day(date)} side={<Btn s onClick={walkIn}>{t('مريض بلا موعد', 'Sans rendez-vous')}</Btn>} />
    {(doctors.data?.length ?? 0) > 1 && <Chips value={id} set={setDoc} options={doctors.data!.map((d: any) => [d.id, d.name])} />}
    <div className="row"><Chips value={date} set={setDate} options={[0, 1, 2, 3, 4].map((n) => [plus(n), n === 0 ? t('اليوم', 'Aujourd’hui') : day(plus(n))])} /><Field label={t('تاريخ آخر', 'Autre date')} type="date" value={date} set={(v) => v && setDate(v)} /></div>
    <Err e={act.error ?? doctors.error} />
    <Loaded r={r}>{(list) => list.length ? <div className="list">{list.map((a: any) => <div className="item" key={a.id} style={{ flexWrap: 'wrap' }}>
      <span className="when">{a.queueNo ? t(`دور ${a.queueNo}`, `N° ${a.queueNo}`) : a.time}</span>
      <span className="grow" style={{ minWidth: 150 }}><h3>{a.patientName}</h3><small>{a.age} {t('سنة', 'ans')}{sep()}<Num>{openFile ? a.healthNo : a.phone}</Num></small></span>
      <Tag hot={a.status === 'pending' || a.status === 'arrived'}>{STATUS[a.status]()}</Tag>
      <span className="row">
        {a.status === 'pending' && <Btn s disabled={act.busy} onClick={() => set(a, 'confirmed')}>{t('تأكيد', 'Confirmer')}</Btn>}
        {a.status === 'confirmed' && date === today() && <Btn s k="o" disabled={act.busy} onClick={() => set(a, 'arrived')}>{t('وصل', 'Arrivé')}</Btn>}
        {a.status === 'confirmed' && date <= today() && <Btn s k="o" disabled={act.busy} onClick={() => set(a, 'no_show')}>{t('لم يأت', 'Absent')}</Btn>}
        {openFile && a.status !== 'pending' && <Btn s onClick={() => openFile(a)}>{t('الملف', 'Dossier')}</Btn>}
        {['pending', 'confirmed', 'arrived'].includes(a.status) && <Sure disabled={act.busy} onClick={() => set(a, 'cancelled')}>{t('إلغاء', 'Annuler')}</Sure>}
      </span></div>)}</div> : <None>{t('لا توجد مواعيد في هذا اليوم.', 'Aucun rendez-vous ce jour.')}</None>}</Loaded>
  </>;
}
function WalkIn({ back }: { back: () => void }) {
  const doctors = useLoad('/clinic/doctors'), [doc, setDoc] = useState(''), [text, setText] = useState(''), [found, setFound] = useState<any[] | null>(null), [fresh, setFresh] = useState(false), [no, setNo] = useState<number | null>(null), act = useAct();
  const id = doc || doctors.data?.[0]?.id;
  const give = async (body: object) => setNo((await post('/clinic/walk-in', { doctorId: id, ...body })).queueNo);
  if (no) return <><Head title={t('رقم الدور', 'Numéro')} back={back} /><Card k="band"><p className="big" style={{ fontSize: 110, textAlign: 'center' }}>{no}</p></Card><Btn onClick={back}>{t('رجوع إلى المواعيد', 'Retour aux rendez-vous')}</Btn></>;
  return <><Head title={t('مريض بلا موعد', 'Sans rendez-vous')} back={back} />
    {(doctors.data?.length ?? 0) > 1 && <Chips value={id} set={setDoc} options={doctors.data!.map((d: any) => [d.id, d.name])} />}
    <div className="narrow col" style={{ margin: 0 }}>
      <form className="col" onSubmit={(e) => { e.preventDefault(); act.run(async () => { setFound(await post('/clinic/find', { text })); setFresh(false); }); }}>
        <Field label={t('رقم الهاتف أو الرقم الصحي كاملًا', 'Téléphone ou n° de santé complet')} value={text} set={setText} ltr required /><Btn submit disabled={act.busy}>{t('بحث', 'Rechercher')}</Btn></form>
      <Err e={act.error} />
      {found?.map((p) => <Card key={p.id}><div className="bet"><div><h3>{p.fullName}</h3><small>{p.age} {t('سنة', 'ans')}{sep()}<Num>{p.healthNo}</Num></small></div><Btn s disabled={act.busy} onClick={() => act.run(() => give({ patientId: p.id }))}>{t('إعطاء دور', 'Numéro')}</Btn></div></Card>)}
      {found && !found.length && <None>{t('غير مسجل.', 'Non inscrit.')}</None>}
      {found && !fresh && <Btn k="o" onClick={() => setFresh(true)}>{t('إضافة مريض جديد', 'Nouveau patient')}</Btn>}
      {fresh && <PatientForm withPhone done={() => {}} submit={(p) => give({ newPatient: { ...p, relation: 'self' } })} />}
    </div></>;
}

export function DeskSpace() {
  const [walk, setWalk] = useState(false);
  return <Shell items={[{ id: 'day', icon: 'cal', label: t('المواعيد', 'Rendez-vous') }, { id: 'walk', icon: 'team', label: t('مريض بلا موعد', 'Sans RDV') }]} at={walk ? 'walk' : 'day'} go={(x) => setWalk(x === 'walk')}>
    {walk ? <WalkIn back={() => setWalk(false)} /> : <Day walkIn={() => setWalk(true)} />}<p className="m">{t('السكرتيرة لا ترى الملف الطبي ولا التشخيص.', 'La secrétaire ne voit ni dossier ni diagnostic.')}</p></Shell>;
}

// ---------- الموظفون: لصاحب أي منشأة ----------
export function Staff({ type }: { type: 'clinic' | 'pharmacy' | 'lab' }) {
  const r = useLoad('/staff'), act = useAct(), toast = useToast();
  const roles: [string, string][] = type === 'clinic' ? [['secretary', t('سكرتيرة', 'Secrétaire')], ['doctor', t('طبيب', 'Médecin')]] : type === 'pharmacy' ? [['pharmacist', t('صيدلي', 'Pharmacien')]] : [['lab_tech', t('تقني مختبر', 'Technicien')]];
  const [f, setF] = useState({ role: roles[0][0], displayName: '', phone: '', licenseNo: '', specialty: '' });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const S: Record<string, string> = { active: t('مفعّل', 'Actif'), pending: t('قيد المراجعة', 'En attente'), suspended: t('موقوف', 'Suspendu'), rejected: t('مرفوض', 'Refusé') };
  return <><h1>{t('الموظفون', 'Équipe')}</h1><div className="grid"><Loaded r={r}>{(list) => <div className="list">{list.map((m: any) => <div className="item" key={m.id}><span className="grow"><h3>{m.displayName}</h3><small>{S[m.status]}{m.isOwner && `${sep()}${t('صاحب المنشأة', 'propriétaire')}`}</small></span>
    {!m.isOwner && ['active', 'pending'].includes(m.status) && <Sure disabled={act.busy} onClick={() => act.run(async () => { await api('DELETE', `/staff/${m.id}`); r.reload(); })}>{t('إيقاف', 'Suspendre')}</Sure>}</div>)}</div>}</Loaded>
    <form className="col" onSubmit={(e) => { e.preventDefault(); act.run(async () => { const { licenseNo, specialty, ...b } = f; const m = await post('/staff', { ...b, ...(f.role !== 'secretary' && { licenseNo }), ...(specialty && { specialty }) }); toast(m.status === 'active' ? t('أُضيف. يدخل برقم هاتفه.', 'Ajouté. Connexion par téléphone.') : t('أُضيف، وتراجع الإدارة ترخيصه.', 'Ajouté, licence à vérifier.')); setF({ ...f, displayName: '', phone: '', licenseNo: '' }); r.reload(); }); }}>
      <h2>{t('إضافة موظف', 'Ajouter')}</h2>{roles.length > 1 && <Chips value={f.role} set={set('role')} options={roles} />}
      <Field label={t('الاسم', 'Nom')} value={f.displayName} set={set('displayName')} required /><Field label={t('رقم الهاتف', 'Téléphone')} value={f.phone} set={set('phone')} mode="tel" ltr required />
      {f.role !== 'secretary' && <Field label={t('رقم الترخيص', 'N° de licence')} value={f.licenseNo} set={set('licenseNo')} ltr required />}{f.role === 'doctor' && <Field label={t('التخصص', 'Spécialité')} value={f.specialty} set={set('specialty')} required />}
      <Err e={act.error} /><Btn submit disabled={act.busy}>{t('إضافة', 'Ajouter')}</Btn></form></div></>;
}

// ---------- الطبيب ----------
type View = { tab: 'day' | 'patients' | 'results' | 'hours' | 'staff'; page?: 'file' | 'walk'; healthNo?: string; patientId?: string };
export function DoctorSpace({ m }: { m: any }) {
  const { view, push, back, reset } = useStack<View>({ tab: 'day' });
  const labs = useLoad('/lab-orders'), asks = useLoad('/doctor-requests');
  const count = (labs.data ?? []).filter((l: any) => l.status === 'sent' && !l.seenAt).length + (asks.data?.length ?? 0);
  return <Shell at={view.tab} go={(id) => { reset({ tab: id as View['tab'] }); labs.reload(); asks.reload(); }} items={[
    { id: 'day', icon: 'cal', label: t('اليوم', 'Jour') }, { id: 'patients', icon: 'search', label: t('المرضى', 'Patients') }, { id: 'results', icon: 'mail', label: t('الوارد', 'Reçus'), count },
    { id: 'hours', icon: 'clock', label: t('أوقاتي', 'Horaires') }, ...(m.isOwner ? [{ id: 'staff', icon: 'team' as const, label: t('الموظفون', 'Équipe') }] : [])]}>
    {view.page === 'file' ? <Gate key={view.healthNo} view={view} m={m} back={back} /> : view.page === 'walk' ? <WalkIn back={back} />
      : view.tab === 'day' ? <Day walkIn={() => push({ tab: 'day', page: 'walk' })} openFile={(a) => push({ tab: 'day', page: 'file', healthNo: a.healthNo, patientId: a.patientId })} />
      : view.tab === 'patients' ? <Patients push={push} /> : view.tab === 'results' ? <Inbox labs={labs} asks={asks} push={push} /> : view.tab === 'hours' ? <Hours /> : <Staff type="clinic" />}
  </Shell>;
}

function Patients({ push }: { push: (v: View) => void }) {
  const open = useLoad('/access/open'), [no, setNo] = useState('');
  return <><h1>{t('المرضى', 'Patients')}</h1><div className="grid">
    <form className="col" onSubmit={(e) => { e.preventDefault(); push({ tab: 'patients', page: 'file', healthNo: no.trim().toUpperCase() }); }}><Field label={t('الرقم الصحي', 'N° de santé')} value={no} set={setNo} ltr required placeholder="MR-00000000" hint={t('يجده المريض في صفحة «ملفي».', 'Visible dans « Dossier » chez le patient.')} /><Btn submit>{t('فتح', 'Ouvrir')}</Btn></form>
    <div className="col"><h2>{t('ملفات مفتوحة لك', 'Dossiers ouverts')}</h2><Loaded r={open}>{(l) => l.length ? <div className="list">{l.map((g: any) => <button type="button" className="item" key={g.id} onClick={() => push({ tab: 'patients', page: 'file', patientId: g.patientId })}><span className="grow"><h3>{g.fullName}</h3><small>{t('حتى', 'jusqu’au')} {stamp(g.expiresAt)}</small></span>{g.kind === 'emergency' && <Tag hot>{t('طارئ', 'Urgence')}</Tag>}</button>)}</div> : <None>{t('لا يوجد ملف مفتوح.', 'Aucun dossier ouvert.')}</None>}</Loaded></div></div></>;
}

/** الملف مغلق حتى يوافق المريض */
function Gate({ view, m, back }: { view: View; m: any; back: () => void }) {
  const [pid, setPid] = useState(view.patientId), [record, setRecord] = useState<any>(null), [closed, setClosed] = useState(!view.patientId), [req, setReq] = useState<any>(null), [code, setCode] = useState(''), [why, setWhy] = useState(''), act = useAct();
  const load = async (id: string) => { try { setRecord(await api('GET', `/records/${id}`)); setPid(id); setClosed(false); } catch (e) { if ((e as ApiError).status === 403) { setRecord(null); setClosed(true); } else throw e; } };
  useEffect(() => { if (view.patientId) act.run(() => load(view.patientId!)); }, []);
  if (record) return <FileView record={record} m={m} back={back} reload={() => act.run(() => load(pid!))} />;
  if (!closed) return <><Head title={t('الملف', 'Dossier')} back={back} /><Err e={act.error} /></>;
  if (!view.healthNo) return <><Head title={t('الملف مغلق', 'Dossier fermé')} back={back} /><p>{t('انتهت مدة الموافقة أو أغلقه المريض.', 'L’accord a expiré ou a été retiré.')}</p></>;
  return <><Head title={t('الملف مغلق', 'Dossier fermé')} sub={<Num>{view.healthNo}</Num>} back={back} /><Err e={act.error} /><div className="grid">
    <Card><h2>{t('موافقة المريض', 'Accord du patient')}</h2>
      {!req ? <><p>{t('يصل رمز إلى هاتف المريض. اطلبه منه.', 'Un code arrive sur le téléphone du patient.')}</p><Btn disabled={act.busy} onClick={() => act.run(async () => setReq(await post('/access/requests', { healthNo: view.healthNo })))}>{t('إرسال الرمز', 'Envoyer le code')}</Btn></>
        : <form className="col" onSubmit={(e) => { e.preventDefault(); act.run(async () => load((await post(`/access/requests/${req.requestId}/unlock`, { code })).patientId)); }}>
          {!req.smsSent && <p className="hot-t">{t('لم تصل الرسالة. يجد المريض الرمز في تطبيقه.', 'SMS non envoyé : le code est visible dans l’application du patient.')}</p>}
          <Field label={t('رمز المريض (4 أرقام)', 'Code du patient (4 chiffres)')} value={code} set={setCode} mode="numeric" max={4} ltr required /><Btn submit disabled={act.busy}>{t('فتح الملف 24 ساعة', 'Ouvrir 24 h')}</Btn>
          <button type="button" className="link" onClick={() => { setReq(null); setCode(''); }}>{t('طلب رمز جديد', 'Nouveau code')}</button></form>}</Card>
    <Card k="hot"><h2>{t('حالة طارئة', 'Urgence')}</h2><p>{t('إذا كان المريض لا يستطيع الموافقة: يُفتح الملف ساعة، يُبلَّغ المريض، وتراجع الإدارة السبب.', 'Si le patient ne peut pas consentir : accès d’une heure, patient prévenu, motif contrôlé.')}</p>
      <form className="col" onSubmit={(e) => { e.preventDefault(); act.run(async () => load((await post('/access/emergency', { healthNo: view.healthNo, reason: why })).patientId)); }}><Field label={t('السبب', 'Motif')} value={why} set={setWhy} required /><Btn submit k="d" disabled={act.busy}>{t('فتح طارئ', 'Ouvrir en urgence')}</Btn></form></Card></div></>;
}

function FileView({ record, m, back, reload }: { record: any; m: any; back: () => void; reload: () => void }) {
  const [write, setWrite] = useState(false), [kind, setKind] = useState('allergy'), [label, setLabel] = useState(''), [paper, setPaper] = useState<any>(null), act = useAct(), toast = useToast();
  const p = record.patient;
  if (write) return <Visit record={record} back={() => setWrite(false)} done={(rx) => { setWrite(false); reload(); if (rx) setPaper(rx); }} />;
  return <><Head title={p.fullName} sub={<>{ageOf(p.birthDate)} {t('سنة', 'ans')}{sep()}<Num>{p.healthNo}</Num></>} back={back} side={<Btn s onClick={() => setWrite(true)}>{t('زيارة جديدة', 'Nouvelle visite')}</Btn>} />
    <Facts record={record} end={(id) => act.run(async () => { await api('DELETE', `/records/${p.id}/facts/${id}`); reload(); })} />
    <form className="row" style={{ alignItems: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); act.run(async () => { await post(`/records/${p.id}/facts`, { kind, label }); setLabel(''); reload(); }); }}>
      <Select label={t('إضافة', 'Ajouter')} value={kind} set={setKind} options={[['allergy', t('حساسية', 'Allergie')], ['condition', t('مرض مزمن', 'Maladie chronique')]]} /><div className="grow"><Field label={t('الاسم', 'Nom')} value={label} set={setLabel} required /></div><Btn submit k="o" disabled={act.busy}>{t('إضافة', 'Ajouter')}</Btn></form>
    <Err e={act.error} />
    <div className="grid"><div className="col"><h2>{t('الزيارات السابقة', 'Visites')}</h2><Visits visits={record.visits} mine={m.displayName} patientId={p.id} reload={reload} /></div>
      <div className="col"><h2>{t('الوصفات', 'Ordonnances')}</h2>{record.prescriptions.length ? record.prescriptions.map((r: any) => <RxCard key={r.id} r={r} reload={reload} print={(x) => setPaper(x)} toast={toast} />) : <None>{t('لا توجد.', 'Aucune.')}</None>}
        <h2>{t('الفحوص', 'Analyses')}</h2>{record.labs.length ? record.labs.map((l: any) => <LabCard key={l.id} lab={l} file={`/lab-orders/${l.id}/file`} />) : <None>{t('لا توجد.', 'Aucune.')}</None>}</div></div>
    {paper && <RxPaper rx={paper} patient={p} close={() => { setPaper(null); reload(); }} />}</>;
}

function RxCard({ r, reload, print, toast }: { r: any; reload: () => void; print: (x: any) => void; toast: (m: string) => void }) {
  const [ask, setAsk] = useState<'' | 'stop' | 'release'>(''), [why, setWhy] = useState(''), [more, setMore] = useState(false), act = useAct();
  const live = r.status === 'open' || r.status === 'waiting';
  return <Card><div className="bet"><h3>{r.items.map((i: any) => i.drug).join(sep())}</h3>{r.longTerm && <Tag>{t('دائم', 'Long cours')}</Tag>}</div>
    <small>{r.doctor.name}{sep()}{day(r.createdAt, false)}. {RX_STATUS[r.status]()}{r.channel === 'paper' && `${sep()}${t('على الورق', 'sur papier')}`}</small>
    {r.items.map((i: any) => <p key={i.id}>{i.dose}. {boxes(i.quantity)}</p>)}
    {r.longTerm && <div><button type="button" className="link" onClick={() => setMore(!more)}>{more ? t('إخفاء الحصص', 'Masquer') : t('عرض الحصص', 'Voir les parts')}</button>{more && <Shares rx={r} />}</div>}
    {live && !ask && <div className="row"><Btn s k="o" disabled={act.busy} onClick={() => act.run(async () => print(await post(`/prescriptions/${r.id}/reissue`, { channel: 'paper' })))}>{t('طباعة ورقة', 'Imprimer')}</Btn>
      {r.channel === 'paper' && <Btn s k="o" disabled={act.busy} onClick={() => act.run(async () => { await post(`/prescriptions/${r.id}/reissue`, { channel: 'app' }); toast(t('عادت إلى التطبيق، وأُلغيت الورقة.', 'De retour dans l’application, papier annulé.')); reload(); })}>{t('إعادة إلى التطبيق', 'Remettre dans l’app')}</Btn>}
      {r.status === 'waiting' && <Btn s k="o" onClick={() => { setAsk('release'); setWhy(''); }}>{t('فتح حصة مبكرة', 'Avancer une part')}</Btn>}<Btn s k="d" onClick={() => { setAsk('stop'); setWhy(''); }}>{t('إيقاف', 'Arrêter')}</Btn></div>}
    {ask && <form className="col" onSubmit={(e) => { e.preventDefault(); act.run(async () => { await post(`/prescriptions/${r.id}/${ask}`, { reason: why }); setAsk(''); reload(); }); }}><Field label={ask === 'stop' ? t('سبب الإيقاف (يراه المريض)', 'Motif (visible par le patient)') : t('سبب فتح الحصة', 'Motif')} value={why} set={setWhy} required /><div className="row"><Btn submit s k={ask === 'stop' ? 'd' : ''} disabled={act.busy}>{t('تأكيد', 'Confirmer')}</Btn><Btn s k="o" onClick={() => setAsk('')}>{t('إلغاء', 'Annuler')}</Btn></div></form>}
    <Err e={act.error} /></Card>;
}

const TESTS: [string, string, string][] = [['تعداد الدم الكامل', 'Numération sanguine', ''], ['سكر الدم الصائم', 'Glycémie à jeun', 'غ/ل'], ['الكرياتينين', 'Créatinine', 'مغ/ل'], ['تحليل البول', 'Analyse d’urine', '']];
const DRUGS = ['باراسيتامول 500 مغ', 'أموكسيسيلين 500 مغ', 'أملوديبين 5 مغ', 'ميتفورمين 500 مغ'];
function Visit({ record, back, done }: { record: any; back: () => void; done: (paper?: any) => void }) {
  const p = record.patient, act = useAct(), toast = useToast();
  const [dx, setDx] = useState(''), [notes, setNotes] = useState(''), [items, setItems] = useState<any[]>([]), [i, setI] = useState({ drug: '', dose: '', quantity: '1' });
  const [long, setLong] = useState(false), [shares, setShares] = useState('6'), [gap, setGap] = useState('1'), [early, setEarly] = useState('7'), [review, setReview] = useState(''), [channel, setChannel] = useState('app');
  const [tests, setTests] = useState<string[]>([]), [other, setOther] = useState(''), [warn, setWarn] = useState<any[]>([]), [why, setWhy] = useState('');
  // ما حُفظ لا يُحفظ مرتين إذا فشلت الخطوة التالية
  const [saved, setSaved] = useState<{ visitId?: string; rx?: any; lab?: boolean }>({});
  const add = () => { if (!i.drug.trim() || !i.dose.trim() || !(Number(i.quantity) >= 1)) return act.setError(t('أكمل اسم الدواء والجرعة وعدد العلب.', 'Complétez médicament, dose et boîtes.')); act.setError(null); setItems([...items, { drug: i.drug.trim(), dose: i.dose.trim(), quantity: Number(i.quantity) }]); setI({ drug: '', dose: '', quantity: '1' }); setWarn([]); };
  const save = () => act.run(async () => {
    if (!dx.trim()) throw new Error(t('اكتب التشخيص أولًا.', 'Saisissez le diagnostic.'));
    if (i.drug.trim()) throw new Error(t('لديك دواء لم يُضف. اضغط «إضافة الدواء» أو امسح اسمه.', 'Un médicament n’est pas ajouté.'));
    const now = { ...saved };
    if (!now.visitId) { now.visitId = (await post(`/records/${p.id}/visits`, { diagnosis: dx, notes })).id; setSaved({ ...now }); }
    if (items.length && !now.rx) {
      try {
        now.rx = await post(`/records/${p.id}/prescriptions`, { items, visitId: now.visitId, channel, ...(long && { shares: Number(shares), intervalMonths: Number(gap), earlyDays: Number(early), reviewBefore: review || undefined }), ...(warn.length && why.trim() && { overrideReason: why }) });
        setSaved({ ...now });
      } catch (e) { if ((e as ApiError).data?.code === 'prescription_warnings') setWarn((e as ApiError).data.warnings); throw e; }
    }
    const list = [...TESTS.filter((x) => tests.includes(x[0])).map(([name, , unit]) => ({ name, unit })), ...other.split(/[،,\n]/).map((x) => x.trim()).filter(Boolean).map((name) => ({ name }))];
    if (list.length && !now.lab) { await post(`/records/${p.id}/lab-orders`, { tests: list }); now.lab = true; setSaved({ ...now }); }
    toast(t('حُفظت الزيارة، ووصلت إلى تطبيق المريض.', 'Visite enregistrée et envoyée au patient.'));
    done(now.rx && channel === 'paper' ? { ...now.rx, ...(await api('GET', `/records/${p.id}`)).prescriptions.find((r: any) => r.id === now.rx.id), qr: now.rx.qr } : undefined);
  });
  return <><Head title={t('زيارة جديدة', 'Nouvelle visite')} sub={p.fullName} back={back} />
    {!!record.allergies.length && <Card k="hot"><h3>{t('حساسية:', 'Allergies :')} {record.allergies.map((f: any) => f.label).join(sep())}</h3></Card>}
    <div className="grid"><div className="col"><Field label={t('التشخيص', 'Diagnostic')} value={dx} set={setDx} max={300} required /><Field label={t('ملاحظات (يراها المريض)', 'Notes (visibles par le patient)')} value={notes} set={setNotes} area max={5000} />
      <h2>{t('طلب فحوص', 'Analyses')}</h2><div>{TESTS.map(([a, f]) => <Check key={a} on={tests.includes(a)} set={(v) => setTests(v ? [...tests, a] : tests.filter((x) => x !== a))}>{t(a, f)}</Check>)}</div><Field label={t('فحوص أخرى، بينها فاصلة', 'Autres, séparées par une virgule')} value={other} set={setOther} /></div>
      <div className="col"><h2>{t('الوصفة', 'Ordonnance')}</h2>{items.map((x, n) => <Card key={n}><div className="bet"><div><h3>{x.drug}</h3><small>{x.dose}. {boxes(x.quantity)}</small></div><Btn s k="d" onClick={() => { setItems(items.filter((_, k) => k !== n)); setWarn([]); }}>{t('حذف', 'Retirer')}</Btn></div></Card>)}
        <Field label={t('الدواء والتركيز', 'Médicament et dosage')} value={i.drug} set={(v) => setI({ ...i, drug: v })} list={DRUGS} /><Field label={t('الجرعة والأوقات والمدة', 'Posologie et durée')} value={i.dose} set={(v) => setI({ ...i, dose: v })} /><Field label={long ? t('علب في كل حصة', 'Boîtes par part') : t('عدد العلب', 'Nombre de boîtes')} type="number" min="1" value={i.quantity} set={(v) => setI({ ...i, quantity: v })} /><Btn k="o" onClick={add}>{t('إضافة الدواء', 'Ajouter')}</Btn>
        <Check on={long} set={setLong}>{t('دواء دائم، يُصرف على حصص', 'Traitement au long cours, en plusieurs parts')}</Check>
        {long && <Card k="line"><div className="f">{t('كل حصة تكفي', 'Chaque part couvre')}<Chips value={gap} set={setGap} options={[['1', t('شهرًا', '1 mois')], ['2', t('شهرين', '2 mois')], ['3', t('3 أشهر', '3 mois')]]} /></div><div className="f">{t('عدد الحصص', 'Nombre de parts')}<Chips value={shares} set={setShares} options={[['3', '3'], ['6', '6'], ['12', '12']]} /></div><div className="f">{t('تُفتح الحصة قبل موعدها', 'Ouverture anticipée')}<Chips value={early} set={setEarly} options={[['3', t('3 أيام', '3 j')], ['7', t('7 أيام', '7 j')], ['10', t('10 أيام', '10 j')]]} /></div><Field label={t('مراجعة الطبيب قبل', 'Revoir le patient avant le')} type="date" min={plus(1)} value={review} set={setReview} /></Card>}
        {!!items.length && <div className="f">{t('تسليم الوصفة', 'Remise')}<Chips value={channel} set={setChannel} options={[['app', t('على التطبيق', 'Application')], ['paper', t('على الورق', 'Papier')]]} /><small style={{ fontWeight: 400 }}>{channel === 'paper' ? t('تصبح الورقة وحدها صالحة، ويُغلق رمز التطبيق.', 'Seul le papier sera valable.') : t('يظهر الرمز على هاتف المريض.', 'Le code apparaît sur le téléphone du patient.')}</small></div>}</div></div>
    {!!warn.length && <Card k="hot"><h2>{t('راجع قبل الحفظ', 'À vérifier')}</h2>{warn.map((w, n) => <p key={n}><b>{w.drug}</b>: {w.type === 'allergy' ? `${t('المريض لديه حساسية من', 'allergie connue à')} ${w.allergy}` : `${t('وصفة مفتوحة للدواء نفسه من', 'déjà prescrit par')} ${w.doctor}`}</p>)}<Field label={t('احذف الدواء، أو اكتب سبب المتابعة', 'Retirez le médicament ou justifiez')} value={why} set={setWhy} /></Card>}
    <Err e={act.error} />{saved.visitId && act.error && <p className="m">{t('حُفظ التشخيص. بقيت الخطوة التي ظهر فيها الخطأ.', 'Le diagnostic est enregistré ; reste l’étape en erreur.')}</p>}
    <Btn disabled={act.busy} onClick={save}>{t('حفظ وإرسال إلى المريض', 'Enregistrer et envoyer')}</Btn></>;
}

function Inbox({ labs, asks, push }: { labs: any; asks: any; push: (v: View) => void }) {
  const [note, setNote] = useState<Record<string, string>>({}), act = useAct();
  return <><h1>{t('الوارد', 'Reçus')}</h1><Err e={act.error} /><div className="grid"><div className="col"><h2>{t('نتائج الفحوص', 'Résultats')}</h2><Loaded r={labs}>{(l: any) => { const s = l.filter((x: any) => x.status === 'sent' && !x.seenAt); return s.length ? s.map((x: any) => <div key={x.id} className="col"><h3>{x.patientName}{sep()}{x.age} {t('سنة', 'ans')}</h3><LabCard lab={x} file={`/lab-orders/${x.id}/file`}><Field label={t('رسالة للمريض (اختياري)', 'Message au patient (facultatif)')} value={note[x.id] ?? ''} set={(v) => setNote({ ...note, [x.id]: v })} /><Btn disabled={act.busy} onClick={() => act.run(async () => { await post(`/lab-orders/${x.id}/seen`, { note: note[x.id] ?? '' }); labs.reload(); })}>{t('اطلعتُ عليها', 'Vu')}</Btn></LabCard></div>) : <None>{t('لا توجد نتائج جديدة.', 'Aucun nouveau résultat.')}</None>; }}</Loaded></div>
    <div className="col"><h2>{t('رسائل عن الأدوية', 'Demandes sur les traitements')}</h2><Loaded r={asks}>{(l: any) => l.length ? l.map((x: any) => <Card key={x.id}><div className="bet"><h3>{x.patientName}</h3><Tag hot>{x.kind === 'early' ? t('حصة مبكرة', 'Part anticipée') : t('لم يجد الدواء', 'Introuvable')}</Tag></div><p>{x.drugs}</p>{x.note && <p>{x.note}</p>}<small>{stamp(x.createdAt)}</small><div className="row"><Btn s onClick={() => push({ tab: 'results', page: 'file', healthNo: x.healthNo })}>{t('الملف', 'Dossier')}</Btn><Btn s k="o" disabled={act.busy} onClick={() => act.run(async () => { await post(`/doctor-requests/${x.id}/handled`); asks.reload(); })}>{t('تم', 'Traité')}</Btn></div></Card>) : <None>{t('لا توجد رسائل.', 'Aucun message.')}</None>}</Loaded></div></div></>;
}

function Hours() {
  const r = useLoad('/hours');
  return <><h1>{t('أوقات الاستقبال', 'Horaires')}</h1><Loaded r={r}>{(h) => <HoursForm key={JSON.stringify(h)} h={h} reload={r.reload} />}</Loaded></>;
}
function HoursForm({ h, reload }: { h: any; reload: () => void }) {
  const [days, setDays] = useState<any[]>(h.days), [slot, setSlot] = useState(String(h.slotMinutes)), [from, setFrom] = useState(''), [to, setTo] = useState(''), act = useAct(), toast = useToast();
  const put = (n: number, v: any) => setDays(v ? [...days.filter((d) => d.weekday !== n), v] : days.filter((d) => d.weekday !== n));
  return <div className="grid"><div className="col">{[1, 2, 3, 4, 5, 6, 0].map((n) => { const d = days.find((x) => x.weekday === n); return <div key={n} className="col" style={{ gap: 4, borderBottom: '1px solid var(--line)', paddingBottom: 8 }}><Check on={!!d} set={(v) => put(n, v && { weekday: n, opens: '09:00', closes: '13:00' })}>{weekdayName(n)}</Check>{d && <div className="two"><Field label={t('من', 'De')} type="time" value={d.opens} set={(v) => v && put(n, { ...d, opens: v })} /><Field label={t('إلى', 'À')} type="time" value={d.closes} set={(v) => v && put(n, { ...d, closes: v })} /></div>}</div>; })}
    <div className="f">{t('مدة الموعد', 'Durée')}<Chips value={slot} set={setSlot} options={['15', '20', '30', '45', '60'].map((x) => [x, `${x} ${t('د', 'min')}`])} /></div><Err e={act.error} /><Btn disabled={act.busy} onClick={() => act.run(async () => { await api('PUT', '/hours', { slotMinutes: Number(slot), days }); toast(t('حُفظت الأوقات وظهرت للمرضى.', 'Horaires enregistrés.')); reload(); })}>{t('حفظ الأوقات', 'Enregistrer')}</Btn><p className="m">{t('المواعيد المحجوزة لا تتغير.', 'Les rendez-vous déjà pris ne changent pas.')}</p></div>
    <div className="col"><h2>{t('الإجازات', 'Congés')}</h2>{h.leaves.map((l: any) => <div key={l.id} className="item"><span className="grow">{day(l.from, false)} – {day(l.to, false)}</span><Sure onClick={() => act.run(async () => { await api('DELETE', `/hours/leaves/${l.id}`); reload(); })}>{t('حذف', 'Supprimer')}</Sure></div>)}
      <form className="col" onSubmit={(e) => { e.preventDefault(); act.run(async () => { const x = await post('/hours/leaves', { from, to }); toast(x.affected ? t(`أُضيفت. لديك ${x.affected} مواعيد محجوزة في هذه الفترة، اتصل بأصحابها.`, `Ajouté. ${x.affected} rendez-vous à déplacer.`) : t('أُضيفت الإجازة.', 'Congé ajouté.')); reload(); }); }}><div className="two"><Field label={t('من', 'Du')} type="date" min={today()} value={from} set={setFrom} required /><Field label={t('إلى', 'Au')} type="date" min={from || today()} value={to} set={setTo} required /></div><Btn submit k="o" disabled={act.busy}>{t('إضافة إجازة', 'Ajouter')}</Btn></form></div></div>;
}
