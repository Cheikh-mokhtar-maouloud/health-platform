import { useState } from 'react';
import { api, post, uuid } from './api';
import { Staff } from './clinic';
import { day, sep, stamp, t } from './i18n';
import { boxes, LabCard } from './record';
import { Btn, Card, Check, Chips, Err, Field, Head, Loaded, None, Num, Scanner, Shell, Sure, Tag, useAct, useLoad, useToast } from './ui';

// ---------- الصيدلية ----------
export function PharmacySpace({ m }: { m: any }) {
  const [tab, setTab] = useState('check');
  return <Shell at={tab} go={setTab} items={[{ id: 'check', icon: 'scan', label: t('الصرف', 'Délivrer') }, { id: 'stock', icon: 'pill', label: t('التوفر', 'Stock') }, { id: 'history', icon: 'list', label: t('السجل', 'Historique') }, ...(m.isOwner ? [{ id: 'staff', icon: 'team' as const, label: t('الموظفون', 'Équipe') }] : [])]}>
    {tab === 'check' ? <Dispense /> : tab === 'stock' ? <Stock /> : tab === 'history' ? <History /> : <Staff type="pharmacy" />}</Shell>;
}

function Dispense() {
  const [code, setCode] = useState(''), [rx, setRx] = useState<any>(null), [used, setUsed] = useState(''), [give, setGive] = useState<Record<string, string>>({}), [stamped, setStamped] = useState(false), [req, setReq] = useState(uuid()), [why, setWhy] = useState(''), act = useAct(), toast = useToast();
  const check = (c: string) => act.run(async () => { setRx(null); const r = await post('/pharmacy/check', { code: c }); setRx(r); setUsed(c); setStamped(false); setReq(uuid()); setGive(Object.fromEntries((r.current?.items ?? []).map((i: any) => [i.id, String(i.remaining)]))); });
  const clear = () => { setRx(null); setCode(''); act.setError(null); };
  if (!rx) return <><h1>{t('التحقق من وصفة', 'Vérifier une ordonnance')}</h1><div className="narrow col" style={{ margin: 0 }}><Scanner onCode={check} /><form className="col" onSubmit={(e) => { e.preventDefault(); check(code); }}><Field label={t('أو اكتب رقم الوصفة', 'Ou saisissez le numéro')} value={code} set={setCode} ltr required placeholder="RX-00000000" /><Btn submit k="o" disabled={act.busy}>{t('تحقق', 'Vérifier')}</Btn></form>{act.error && <Card k="red"><h2>{act.error}</h2></Card>}</div></>;
  const items = rx.current?.items ?? [];
  return <><Head title={rx.dispensable ? t('وصفة صالحة', 'Ordonnance valable') : t('لا تُصرف الآن', 'Ne pas délivrer')} sub={<Num>{rx.number}</Num>} back={clear} /><div className="grid"><div className="col">
    <Card k={rx.dispensable ? 'band' : 'red'}><h2>{rx.dispensable ? (rx.totalShares > 1 ? t(`الحصة ${rx.current.no} من ${rx.totalShares}`, `Part ${rx.current.no} sur ${rx.totalShares}`) : t('يمكن صرفها', 'À délivrer')) : rx.status === 'stopped' ? t('أوقفها الطبيب', 'Arrêtée par le médecin') : rx.status === 'waiting' ? t('أُخذت حصة هذه الفترة', 'Part déjà délivrée') : t('صُرفت بالكامل أو انتهت', 'Déjà délivrée ou expirée')}</h2>
      <p>{rx.patient.fullName}{sep()}{rx.patient.age} {t('سنة', 'ans')}<br />{rx.doctor.name}</p>{rx.nextOpens && !rx.dispensable && <p><b>{t('الحصة القادمة من', 'Prochaine part dès le')} {day(rx.nextOpens)}</b></p>}</Card>
    {!!rx.patient.allergies.length && <Card k="hot"><h3>{t('حساسية:', 'Allergies :')} {rx.patient.allergies.join(sep())}</h3></Card>}
    {rx.lastGiven && <p className="m">{t('آخر صرف:', 'Dernière délivrance :')} {stamp(rx.lastGiven.at)}{sep()}{rx.lastGiven.pharmacy}{sep()}{boxes(rx.lastGiven.quantity)}</p>}</div>
    {rx.dispensable ? <form className="col" onSubmit={(e) => { e.preventDefault(); act.run(async () => {
      const list = items.map((i: any) => ({ itemId: i.id, quantity: Number(give[i.id] || 0) })).filter((x: any) => x.quantity > 0);
      if (!list.length) throw new Error(t('اكتب علبة واحدة على الأقل.', 'Au moins une boîte.'));
      const r = await post('/pharmacy/dispense', { code: used, shareNo: rx.current.no, requestId: req, items: list, ...(rx.channel === 'paper' && { paperStamped: stamped }) });
      toast(r.status === 'open' ? t('سُجل صرف جزئي. الباقي محفوظ في الوصفة.', 'Délivrance partielle enregistrée.') : t('سُجل الصرف.', 'Délivrance enregistrée.')); clear();
    }); }}>
      {items.map((i: any) => <Card key={i.id} k="line"><h3>{i.drug}</h3><p>{i.dose}</p>{i.remaining ? <Field label={`${t('علب تُصرف الآن، الباقي', 'Boîtes à délivrer, reste')} ${i.remaining}`} type="number" min="0" value={give[i.id] ?? ''} set={(v) => setGive({ ...give, [i.id]: v })} /> : <Tag>{t('صُرف', 'Délivré')}</Tag>}</Card>)}
      {rx.channel === 'paper' && <Check on={stamped} set={setStamped}>{t(`هذه الورقة الأصلية، وختمتُ الخانة ${rx.current.no}`, `Original vérifié, case ${rx.current.no} tamponnée`)}</Check>}
      <Err e={act.error} /><Btn submit disabled={act.busy || (rx.channel === 'paper' && !stamped)}>{t('تم الصرف', 'Délivrer')}</Btn><p className="m">{t('إذا نقص دواء، اكتب العدد المتوفر وسيبقى الباقي في الوصفة.', 'En cas de manque, indiquez le nombre disponible ; le reste est conservé.')}</p></form>
      : rx.status === 'waiting' ? <form className="card line" onSubmit={(e) => { e.preventDefault(); act.run(async () => { await post(`/pharmacy/ask/${rx.number}`, { note: why }); toast(t('وصل الطلب إلى الطبيب.', 'Demande envoyée au médecin.')); clear(); }); }}><h3>{t('ضاع الدواء أو سيسافر المريض؟', 'Perte ou voyage ?')}</h3><Field label={t('السبب', 'Motif')} value={why} set={setWhy} required /><Err e={act.error} /><Btn submit k="o" disabled={act.busy}>{t('طلب حصة مبكرة من الطبيب', 'Demander une part anticipée')}</Btn></form> : <div><Btn onClick={clear}>{t('وصفة أخرى', 'Autre ordonnance')}</Btn></div>}</div>
    <p className="m">{t('التشخيص لا يظهر للصيدلية.', 'Le diagnostic n’est pas visible.')}</p></>;
}

function Stock() {
  const r = useLoad('/pharmacy/stock'), [drug, setDrug] = useState(''), act = useAct();
  const set = (d: string, state: string) => act.run(async () => { await api('PUT', '/pharmacy/stock', { drug: d, state }); r.reload(); });
  const S: [string, string][] = [['available', t('متوفر', 'Disponible')], ['low', t('قليل', 'Faible')], ['out', t('غير متوفر', 'Rupture')]];
  return <><h1>{t('توفر الأدوية', 'Disponibilité')}</h1><p>{t('يرى المرضى هذه القائمة عند البحث عن دوائهم.', 'Les patients consultent cette liste.')}</p><form className="row" style={{ alignItems: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); set(drug, 'available').then(() => setDrug('')); }}><div className="grow"><Field label={t('إضافة دواء', 'Ajouter un médicament')} value={drug} set={setDrug} required /></div><Btn submit disabled={act.busy}>{t('إضافة', 'Ajouter')}</Btn></form><Err e={act.error} />
    <Loaded r={r}>{(l) => l.length ? <div className="list">{l.map((x: any) => <div className="item" key={x.drug} style={{ flexWrap: 'wrap' }}><span className="grow" style={{ minWidth: 160 }}><h3>{x.drug}</h3><small>{t('حُدّث', 'Mis à jour')} {stamp(x.updatedAt)}</small></span><Chips value={x.state} set={(v) => set(x.drug, v)} options={S} /><Sure onClick={() => act.run(async () => { await api('DELETE', `/pharmacy/stock?drug=${encodeURIComponent(x.drug)}`); r.reload(); })}>{t('حذف', 'Retirer')}</Sure></div>)}</div> : <None>{t('لم تضف أي دواء بعد.', 'Aucun médicament.')}</None>}</Loaded></>;
}
function History() {
  const r = useLoad('/pharmacy/history');
  return <><h1>{t('صُرفت هذا الأسبوع', 'Délivré cette semaine')}</h1><Loaded r={r}>{(l) => l.length ? <div className="wrap"><table><thead><tr><th>{t('الوقت', 'Heure')}</th><th>{t('الوصفة', 'Ordonnance')}</th><th>{t('الدواء', 'Médicament')}</th><th>{t('العلب', 'Boîtes')}</th></tr></thead><tbody>{l.map((x: any, i: number) => <tr key={i}><td>{stamp(x.at)}</td><td><Num>{x.number}</Num></td><td>{x.drug}</td><td>{x.quantity}</td></tr>)}</tbody></table></div> : <None>{t('لا يوجد صرف بعد.', 'Rien pour l’instant.')}</None>}</Loaded></>;
}

// ---------- المختبر ----------
export function LabSpace({ m }: { m: any }) {
  const [tab, setTab] = useState('find'), [order, setOrder] = useState<any>(null);
  const go = (x: string) => { setTab(x); setOrder(null); };
  return <Shell at={tab} go={go} items={[{ id: 'find', icon: 'search', label: t('طلب جديد', 'Nouvelle demande') }, { id: 'list', icon: 'list', label: t('طلباتنا', 'Nos demandes') }, ...(m.isOwner ? [{ id: 'staff', icon: 'team' as const, label: t('الموظفون', 'Équipe') }] : [])]}>
    {order ? <Order o={order} set={setOrder} back={() => setOrder(null)} /> : tab === 'find' ? <FindOrder set={setOrder} /> : tab === 'list' ? <Orders set={setOrder} /> : <Staff type="lab" />}</Shell>;
}
function FindOrder({ set }: { set: (o: any) => void }) {
  const [n, setN] = useState(''), act = useAct();
  return <><h1>{t('استقبال طلب فحص', 'Recevoir une demande')}</h1><form className="narrow col" style={{ margin: 0 }} onSubmit={(e) => { e.preventDefault(); act.run(async () => set(await post('/lab/find', { number: n }))); }}><Field label={t('رقم الطلب الذي مع المريض', 'Numéro donné par le patient')} value={n} set={setN} ltr required placeholder="LB-00000000" /><Err e={act.error} /><Btn submit disabled={act.busy}>{t('بحث', 'Rechercher')}</Btn></form><p className="m">{t('يرى المختبر الفحوص المطلوبة فقط، لا الملف الطبي.', 'Le laboratoire ne voit que les analyses demandées.')}</p></>;
}
function Orders({ set }: { set: (o: any) => void }) {
  const r = useLoad('/lab/orders');
  return <><h1>{t('طلباتنا', 'Nos demandes')}</h1><Loaded r={r}>{(l) => l.length ? <div className="list">{l.map((o: any) => <button type="button" className="item" key={o.id} onClick={() => set(o)}><span className="grow"><h3>{o.patientName}</h3><small><Num>{o.number}</Num>{sep()}{o.tests.map((x: any) => x.name).join(sep())}</small></span><Tag hot={o.status !== 'sent'}>{o.status === 'sent' ? t('أُرسلت', 'Envoyé') : t('تنتظر النتيجة', 'Résultat attendu')}</Tag></button>)}</div> : <None>{t('لا توجد طلبات.', 'Aucune demande.')}</None>}</Loaded></>;
}
function Order({ o, set, back }: { o: any; set: (o: any) => void; back: () => void }) {
  const [v, setV] = useState<Record<string, string>>({}), [file, setFile] = useState<any>(null), [fix, setFix] = useState(''), [val, setVal] = useState(''), [why, setWhy] = useState(''), act = useAct(), toast = useToast();
  const again = async () => set(await post('/lab/find', { number: o.number }));
  const pick = (f?: File) => { if (!f) return setFile(null); if (f.size > 5 * 1024 * 1024) return act.setError(t('أرفق ملف PDF أصغر من 5 ميغابايت', 'PDF de moins de 5 Mo')); const r = new FileReader(); r.onload = () => setFile({ name: f.name.slice(0, 120), base64: String(r.result).split(',')[1] }); r.readAsDataURL(f); };
  return <><Head title={o.patientName} sub={<>{o.age} {t('سنة', 'ans')}{sep()}<Num>{o.number}</Num>{sep()}{o.doctor}</>} back={back} /><Err e={act.error} />
    {o.status === 'ordered' ? <div className="narrow col" style={{ margin: 0 }}>{o.tests.map((x: any) => <Card key={x.id}><h3>{x.name}</h3></Card>)}<p>{t('تأكد من هوية المريض قبل أخذ العينة.', 'Vérifiez l’identité du patient.')}</p><Btn disabled={act.busy} onClick={() => act.run(async () => { await post(`/lab/orders/${o.id}/receive`); await again(); })}>{t('استلام العينة', 'Échantillon reçu')}</Btn></div>
      : o.status === 'received' ? <form className="narrow col" style={{ margin: 0 }} onSubmit={(e) => { e.preventDefault(); act.run(async () => { await post(`/lab/orders/${o.id}/results`, { results: o.tests.map((x: any) => ({ testId: x.id, value: v[x.id] ?? '' })), ...(file && { file }) }); toast(t('وصلت النتيجة إلى الطبيب والمريض.', 'Résultat envoyé.')); back(); }); }}>{o.tests.map((x: any) => <Field key={x.id} label={`${x.name}${x.unit ? ` (${x.unit})` : ''}`} value={v[x.id] ?? ''} set={(y) => setV({ ...v, [x.id]: y })} required />)}<label className="f">{t('ملف PDF (اختياري)', 'PDF (facultatif)')}<input type="file" accept="application/pdf" onChange={(e) => pick(e.target.files?.[0])} /></label><Btn submit disabled={act.busy}>{t('إرسال إلى الطبيب والمريض', 'Envoyer')}</Btn><p className="m">{t('راجع الأرقام. بعد الإرسال لا تُحذف النتيجة، بل تُصحَّح.', 'Vérifiez : un résultat envoyé se corrige mais ne s’efface pas.')}</p></form>
      : <div className="narrow col" style={{ margin: 0 }}><LabCard lab={o} />{!fix ? o.tests.map((x: any) => <Btn key={x.id} s k="o" onClick={() => { setFix(x.id); setVal(''); setWhy(''); }}>{t('تصحيح', 'Corriger')} {x.name}</Btn>) : <form className="card line" onSubmit={(e) => { e.preventDefault(); act.run(async () => { await post(`/lab/orders/${o.id}/correct`, { testId: fix, value: val, reason: why }); setFix(''); await again(); }); }}><Field label={t('النتيجة الصحيحة', 'Valeur correcte')} value={val} set={setVal} required /><Field label={t('سبب التصحيح', 'Motif')} value={why} set={setWhy} required /><div className="row"><Btn submit s disabled={act.busy}>{t('حفظ', 'Enregistrer')}</Btn><Btn s k="o" onClick={() => setFix('')}>{t('إلغاء', 'Annuler')}</Btn></div></form>}</div>}</>;
}

// ---------- الإدارة ----------
export function AdminSpace() {
  const [tab, setTab] = useState('apps');
  const apps = useLoad('/admin/applications'), em = useLoad('/admin/emergencies'), all = useLoad(tab === 'members' ? '/admin/members' : null), log = useLoad(tab === 'log' ? '/admin/audit?limit=100' : null), act = useAct();
  const R: Record<string, string> = { doctor: t('طبيب', 'Médecin'), secretary: t('سكرتيرة', 'Secrétaire'), pharmacist: t('صيدلي', 'Pharmacien'), lab_tech: t('مختبر', 'Laboratoire') };
  const go = (path: string, r: { reload: () => void }, body?: object) => act.run(async () => { await post(path, body); r.reload(); });
  return <Shell at={tab} go={setTab} items={[{ id: 'apps', icon: 'shield', label: t('الطلبات', 'Demandes'), count: apps.data?.length }, { id: 'em', icon: 'alert', label: t('الطارئ', 'Urgences'), count: em.data?.length }, { id: 'members', icon: 'team', label: t('الحسابات', 'Comptes') }, { id: 'log', icon: 'list', label: t('السجل', 'Journal') }]}>
    <Err e={act.error} />
    {tab === 'apps' && <><h1>{t('طلبات التفعيل', 'Demandes d’activation')}</h1><p>{t('طابق رقم الترخيص مع السجل الرسمي قبل القبول.', 'Vérifiez la licence dans le registre officiel.')}</p><Loaded r={apps}>{(l) => l.length ? <div className="grid">{l.map((a: any) => <Card key={a.id}><div className="bet"><h3>{a.displayName}</h3><Tag>{R[a.role]}</Tag></div><p>{t('الترخيص', 'Licence')} <Num>{a.licenseNo}</Num>{a.specialty && `${sep()}${a.specialty}`}<br />{a.facility.name}{sep()}{a.facility.area}{sep()}<Num>{a.facility.licenseNo}</Num><br /><Num>{a.phone}</Num></p><div className="row"><Btn s disabled={act.busy} onClick={() => go(`/admin/memberships/${a.id}/approve`, apps)}>{t('قبول', 'Accepter')}</Btn><Sure disabled={act.busy} onClick={() => go(`/admin/memberships/${a.id}/reject`, apps)}>{t('رفض', 'Refuser')}</Sure></div></Card>)}</div> : <None>{t('لا توجد طلبات.', 'Aucune demande.')}</None>}</Loaded></>}
    {tab === 'em' && <><h1>{t('فتح طارئ ينتظر المراجعة', 'Ouvertures d’urgence')}</h1><Loaded r={em}>{(l) => l.length ? <div className="grid">{l.map((g: any) => <Card k="hot" key={g.id}><h3>{g.doctor}{sep()}{g.facility}</h3><p>{g.reason}</p><small><Num>{g.healthNo}</Num>{sep()}{stamp(g.createdAt)}</small><div className="row"><Btn s onClick={() => go(`/admin/emergencies/${g.id}/review`, em, { result: 'accepted' })}>{t('السبب مقبول', 'Motif valable')}</Btn><Btn s k="d" onClick={() => go(`/admin/emergencies/${g.id}/review`, em, { result: 'investigate' })}>{t('يحتاج إلى تحقيق', 'À examiner')}</Btn></div></Card>)}</div> : <None>{t('لا توجد حالات.', 'Aucun cas.')}</None>}</Loaded></>}
    {tab === 'members' && <><h1>{t('الحسابات المهنية', 'Comptes professionnels')}</h1><Loaded r={all}>{(l) => <div className="list">{l.map((x: any) => <div className="item" key={x.id} style={{ flexWrap: 'wrap' }}><span className="grow" style={{ minWidth: 170 }}><h3>{x.displayName}</h3><small>{R[x.role]}{sep()}{x.facility}{sep()}<Num>{x.phone}</Num></small></span>{x.status === 'active' ? <span className="row"><Sure onClick={() => go(`/admin/users/${x.userId}/totp/reset`, all)}>{t('فقد هاتفه', 'Téléphone perdu')}</Sure><Sure onClick={() => go(`/admin/memberships/${x.id}/suspend`, all)}>{t('إيقاف', 'Suspendre')}</Sure></span> : <Tag hot>{t('موقوف', 'Suspendu')}</Tag>}</div>)}</div>}</Loaded><p className="m">{t('«فقد هاتفه» يلغي رمزه الثاني ويخرجه من كل الأجهزة. تأكد من هويته أولًا.', '« Téléphone perdu » réinitialise le second code. Vérifiez l’identité.')}</p></>}
    {tab === 'log' && <><h1>{t('سجل المراقبة', 'Journal')}</h1><Loaded r={log}>{(l) => <div className="wrap"><table><thead><tr><th>{t('الوقت', 'Heure')}</th><th>{t('العملية', 'Action')}</th><th>IP</th></tr></thead><tbody>{l.map((x: any) => <tr key={x.id}><td>{stamp(x.at)}</td><td dir="ltr">{x.action}</td><td dir="ltr">{x.ip}</td></tr>)}</tbody></table></div>}</Loaded></>}
    <p className="m">{t('الإدارة لا ترى الملفات الطبية.', 'L’administration ne voit pas les dossiers.')}</p></Shell>;
}
