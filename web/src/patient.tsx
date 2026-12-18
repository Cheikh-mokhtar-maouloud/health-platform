import { useEffect, useState } from 'react';
import { api, post } from './api';
import { PatientForm } from './auth';
import { ageOf, day, sep, stamp, t } from './i18n';
import { boxes, Facts, LabCard, RecordPaper, RX_STATUS, Shares, Visits } from './record';
import { Btn, Card, Check, Chips, Err, Field, Head, Icon, Loaded, None, Num, Qr, Shell, Sure, Tag, useAct, useLoad, useStack, useToast } from './ui';

type View = { tab: 'home' | 'appts' | 'rx' | 'labs' | 'file'; page?: 'find' | 'slots' | 'rx' | 'drug' | 'access' | 'family' | 'add' | 'export'; doctor?: any; move?: any; id?: string; drug?: string };
const APPT: Record<string, () => string> = { pending: () => t('بانتظار التأكيد', 'À confirmer'), confirmed: () => t('مؤكد', 'Confirmé'), arrived: () => t('في الانتظار', 'En attente') };
const apptTime = (a: any) => (a.queueNo ? t(`دور رقم ${a.queueNo}`, `Numéro ${a.queueNo}`) : a.time);

export function PatientSpace({ patients, refresh }: { patients: any[]; refresh: () => void }) {
  const [pid, setPid] = useState(patients[0].id);
  const nav = useStack<View>({ tab: 'home' });
  const { view, push, back, reset } = nav;
  const me = patients.find((p) => p.id === pid) ?? patients[0];
  const access = useLoad(`/patients/${me.id}/access`);
  // الطبيب يطلب الموافقة والمريض جالس أمامه: نتحقق باستمرار
  useEffect(() => { const x = setInterval(access.reload, 8000); return () => clearInterval(x); }, [access.reload]);
  const pending = (access.data?.grants ?? []).filter((g: any) => g.status === 'pending');
  const who = patients.length > 1 && <Chips label={t('لمن؟', 'Pour qui ?')} value={me.id} set={setPid} options={patients.map((p) => [p.id, p.fullName])} />;
  const items = [
    { id: 'home', icon: 'home', label: t('الرئيسية', 'Accueil') }, { id: 'appts', icon: 'cal', label: t('المواعيد', 'RDV') }, { id: 'rx', icon: 'pill', label: t('الوصفات', 'Traitements') },
    { id: 'labs', icon: 'lab', label: t('الفحوص', 'Analyses') }, { id: 'file', icon: 'file', label: t('ملفي', 'Dossier') },
  ] as const;
  return (
    <Shell items={[...items]} at={view.tab} go={(id) => reset({ tab: id as View['tab'] })}>
      {pending.map((g: any) => <Consent key={g.id} g={g} pid={me.id} done={access.reload} />)}
      {view.tab === 'home' && <Home me={me} who={who} push={push} />}
      {view.tab === 'appts' && (view.page === 'find' ? <Directory push={push} back={back} /> : view.page === 'slots' ? <Slots view={view} patients={patients} pid={me.id} back={back} done={() => reset({ tab: 'appts' })} /> : <Appointments push={push} />)}
      {view.tab === 'rx' && (view.page === 'rx' ? <RxView me={me} id={view.id!} push={push} back={back} /> : view.page === 'drug' ? <FindDrug me={me} view={view} back={back} /> : <RxList me={me} who={who} push={push} />)}
      {view.tab === 'labs' && <Labs me={me} who={who} />}
      {view.tab === 'file' && (view.page === 'access' ? <Access r={access} pid={me.id} back={back} /> : view.page === 'family' ? <Family patients={patients} push={push} back={back} />
        : view.page === 'add' ? <PatientForm back={back} done={() => { refresh(); back(); }} /> : view.page === 'export' ? <Export me={me} back={back} /> : <File me={me} who={who} push={push} />)}
    </Shell>
  );
}

function Consent({ g, pid, done }: { g: any; pid: string; done: () => void }) {
  const act = useAct();
  return (
    <Card k="hot">
      <h2>{g.doctor}{g.specialty && `${sep()}${g.specialty}`}{sep()}{t('يطلب فتح ملفك', 'demande votre dossier')}</h2>
      <p>{t('أعطه هذا الرمز إذا كنت موافقًا:', 'Donnez-lui ce code si vous acceptez :')}</p>
      <p className="code">{g.code}</p>
      <p className="m">{t('سيرى الزيارات والأدوية والفحوص والحساسية، ويُغلق الملف بعد 24 ساعة.', 'Il verra visites, traitements, analyses et allergies. L’accès se ferme après 24 h.')}</p>
      <Err e={act.error} /><div><Btn k="d" s disabled={act.busy} onClick={() => act.run(async () => { await post(`/patients/${pid}/access/${g.id}/close`); done(); })}>{t('رفض', 'Refuser')}</Btn></div>
    </Card>
  );
}

function Home({ me, who, push }: { me: any; who: any; push: (v: View) => void }) {
  const appts = useLoad('/appointments'), rx = useLoad(`/patients/${me.id}/prescriptions`), rec = useLoad(`/patients/${me.id}/record`);
  const next = appts.data?.[0];
  const open = (rx.data ?? []).filter((r: any) => r.status === 'open');
  const fresh = (rec.data?.labs ?? []).filter((l: any) => l.status === 'sent').slice(0, 1);
  return <>
    <h1>{t('مرحبًا', 'Bonjour')} {me.fullName.split(' ')[0]}</h1>{who}
    <Card k="band"><p className="m">{t('الموعد القادم', 'Prochain rendez-vous')}</p>
      {next ? <><h2>{day(next.date)}{sep()}{apptTime(next)}</h2><p>{next.doctor}{sep()}{next.area}. {next.patientName}. {APPT[next.status]()}</p></> : <h2>{t('لا يوجد موعد', 'Aucun rendez-vous')}</h2>}
      <div className="row"><Btn k="o" s onClick={() => push({ tab: 'appts', page: 'find' })}>{t('حجز موعد', 'Prendre rendez-vous')}</Btn>{next && <Btn k="o" s onClick={() => push({ tab: 'appts' })}>{t('مواعيدي', 'Mes rendez-vous')}</Btn>}</div></Card>
    <div className="two">
      {open.map((r: any) => <Card key={r.id} onClick={() => push({ tab: 'rx', page: 'rx', id: r.id })}><Icon n="pill" size={28} /><h3>{r.items[0].drug}</h3><small>{r.longTerm ? t('حصة الدواء الدائم مفتوحة', 'Part mensuelle ouverte') : t('جاهزة للصرف', 'À retirer')}</small></Card>)}
      {fresh.map((l: any) => <Card key={l.id} onClick={() => push({ tab: 'labs' })}><Icon n="lab" size={28} /><h3>{l.tests[0].name}</h3><small>{t('نتيجة جاهزة', 'Résultat prêt')}</small></Card>)}
    </div>
    <Err e={appts.error ?? rx.error ?? rec.error} />
  </>;
}

function Appointments({ push }: { push: (v: View) => void }) {
  const r = useLoad('/appointments'), act = useAct(), toast = useToast();
  return <>
    <Head title={t('المواعيد', 'Rendez-vous')} side={<Btn s onClick={() => push({ tab: 'appts', page: 'find' })}>{t('حجز موعد', 'Réserver')}</Btn>} /><Err e={act.error} />
    <Loaded r={r}>{(list) => list.length ? <div className="grid">{list.map((a: any) => (
      <Card key={a.id}><div className="bet"><h3>{day(a.date)}{sep()}{apptTime(a)}</h3><Tag hot={a.status === 'pending'}>{APPT[a.status]()}</Tag></div>
        <p>{a.doctor}{sep()}{a.specialty}<br /><small>{a.facility}{sep()}{a.area}. {a.patientName}</small></p>
        {a.time && a.status !== 'arrived' && <div className="row"><Btn s k="o" onClick={() => push({ tab: 'appts', page: 'slots', doctor: { id: a.doctorId, name: a.doctor, specialty: a.specialty, area: a.area }, move: a })}>{t('تغيير', 'Modifier')}</Btn>
          <Sure disabled={act.busy} onClick={() => act.run(async () => { await api('DELETE', `/appointments/${a.id}`); toast(t('أُلغي الموعد.', 'Rendez-vous annulé.')); r.reload(); })}>{t('إلغاء', 'Annuler')}</Sure></div>}
      </Card>))}</div> : <None>{t('لا توجد مواعيد قادمة.', 'Aucun rendez-vous à venir.')}</None>}</Loaded>
  </>;
}

function Directory({ push, back }: { push: (v: View) => void; back: () => void }) {
  const [q, setQ] = useState(''), [late, setLate] = useState(''), [sp, setSp] = useState(''), [area, setArea] = useState('');
  useEffect(() => { const x = setTimeout(() => setLate(q), 350); return () => clearTimeout(x); }, [q]);
  const r = useLoad(`/doctors?${new URLSearchParams({ q: late, specialty: sp, area })}`);
  const all = (xs: string[] = []): [string, string][] => [['', t('الكل', 'Tous')], ...xs.map((x): [string, string] => [x, x])];
  return <>
    <Head title={t('اختر الطبيب', 'Choisir un médecin')} back={back} />
    <Field label={t('ابحث', 'Rechercher')} value={q} set={setQ} placeholder={t('اسم الطبيب أو التخصص', 'Nom ou spécialité')} />
    <Loaded r={r}>{(d) => <>
      <Chips label={t('التخصص', 'Spécialité')} value={sp} set={setSp} options={all(d.specialties)} />
      <Chips label={t('الحي', 'Quartier')} value={area} set={setArea} options={all(d.areas)} />
      <div className="list">{d.doctors.map((x: any) => <button type="button" className="item" key={x.id} onClick={() => push({ tab: 'appts', page: 'slots', doctor: x })}>
        <span className="grow"><h3>{x.name}</h3><small>{x.specialty}{sep()}{x.facility}{sep()}{x.area}</small></span>{x.next ? <Tag>{day(x.next.date, false)} {x.next.time}</Tag> : <small>{t('لا وقت قريب', 'Pas de créneau')}</small>}</button>)}</div>
      {!d.doctors.length && <None>{t('لا يوجد طبيب بهذا الاختيار.', 'Aucun médecin trouvé.')}</None>}
    </>}</Loaded>
  </>;
}

function Slots({ view, patients, pid, back, done }: { view: View; patients: any[]; pid: string; back: () => void; done: () => void }) {
  const d = view.doctor, [from, setFrom] = useState(new Date().toISOString().slice(0, 10)), [date, setDate] = useState(''), [time, setTime] = useState(''), [who, setWho] = useState(view.move?.patientId ?? pid);
  const r = useLoad(`/doctors/${d.id}/slots?date=${from}`), act = useAct(), toast = useToast();
  const shift = (n: number) => { const x = new Date(`${from}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); setFrom(x.toISOString().slice(0, 10)); setDate(''); setTime(''); };
  return <>
    <Head title={d.name} sub={`${d.specialty}${sep()}${d.area}`} back={back} />
    <Loaded r={r}>{(days) => { const on = days.find((x: any) => x.date === date) ?? days.find((x: any) => x.times.length); return <>
      <h2>{t('اليوم', 'Jour')}</h2>
      <div className="chips">{days.map((x: any) => <button type="button" key={x.date} className="chip" disabled={!x.times.length} style={x.times.length ? undefined : { opacity: .45 }} aria-pressed={x === on} onClick={() => { setDate(x.date); setTime(''); }}>{day(x.date)}</button>)}</div>
      <div className="row"><Btn s k="o" disabled={from <= new Date().toISOString().slice(0, 10)} onClick={() => shift(-7)}>{t('الأسبوع السابق', 'Semaine préc.')}</Btn><Btn s k="o" onClick={() => shift(7)}>{t('الأسبوع التالي', 'Semaine suiv.')}</Btn></div>
      {on ? <><h2>{t('الوقت', 'Heure')}</h2><div className="slots">{on.times.map((x: string) => <button type="button" key={x} className="chip" aria-pressed={x === time} onClick={() => { setTime(x); setDate(on.date); }}>{x}</button>)}</div></> : <None>{t('لا توجد أوقات في هذا الأسبوع.', 'Aucun créneau cette semaine.')}</None>}
    </>; }}</Loaded>
    {!view.move && patients.length > 1 && <><h2>{t('الموعد لمن؟', 'Pour qui ?')}</h2><Chips value={who} set={setWho} options={patients.map((p) => [p.id, p.fullName])} /></>}
    <Err e={act.error} />
    <Btn w disabled={!time || act.busy} onClick={() => act.run(async () => {
      try { await (view.move ? api('PUT', `/appointments/${view.move.id}`, { date, time }) : post('/appointments', { doctorId: d.id, patientId: who, date, time })); } catch (e) { r.reload(); setTime(''); throw e; }
      toast(t('أُرسل طلب الموعد. ستصلك رسالة عند التأكيد.', 'Demande envoyée. Un SMS confirmera le rendez-vous.')); done();
    })}>{time ? `${t('حجز', 'Réserver')} ${day(date)}${sep()}${time}` : t('اختر وقتًا', 'Choisissez une heure')}</Btn>
  </>;
}

function RxList({ me, who, push }: { me: any; who: any; push: (v: View) => void }) {
  const r = useLoad(`/patients/${me.id}/prescriptions`);
  return <><h1>{t('الوصفات', 'Traitements')}</h1>{who}<Loaded r={r}>{(list) => list.length ? <div className="grid">{list.map((x: any) => (
    <Card key={x.id} onClick={() => push({ tab: 'rx', page: 'rx', id: x.id })}><div className="bet"><h3>{x.items.map((i: any) => i.drug).join(sep())}</h3>{x.longTerm && <Tag hot>{t('دواء دائم', 'Long cours')}</Tag>}</div><small>{x.doctor.name}{sep()}{day(x.createdAt, false)}</small><p><b>{RX_STATUS[x.status]()}</b></p></Card>
  ))}</div> : <None>{t('لا توجد وصفات.', 'Aucune ordonnance.')}</None>}</Loaded></>;
}

function RxView({ me, id, push, back }: { me: any; id: string; push: (v: View) => void; back: () => void }) {
  const r = useLoad(`/patients/${me.id}/prescriptions`);
  return <Loaded r={r}>{(list) => { const x = list.find((y: any) => y.id === id); if (!x) return <None>{t('غير موجودة', 'Introuvable')}</None>;
    return <>
      <Head title={x.longTerm ? t('دواء دائم', 'Traitement au long cours') : t('وصفة', 'Ordonnance')} sub={`${me.fullName}${sep()}${x.doctor.name}`} back={back} />
      <div className="grid"><div className="col">
        {x.status === 'stopped' ? <Card k="hot"><h3>{t('أوقف الطبيب هذه الوصفة', 'Arrêtée par le médecin')}</h3><p>{x.stopReason}</p></Card>
          : x.channel === 'paper' ? <Card k="hot"><h3>{t('الورقة هي النسخة الصالحة', 'La version papier fait foi')}</h3><p>{t('طبع الطبيب هذه الوصفة، فأُغلق رمز التطبيق. إذا ضاعت الورقة، يطبع لك نسخة جديدة.', 'Le médecin l’a imprimée : le code de l’application est fermé. En cas de perte, il en imprimera une nouvelle.')}</p></Card>
          : x.status === 'open' && x.qr ? <Card><Qr text={x.qr} label={t('رمز الوصفة', 'Code de l’ordonnance')} /><p style={{ textAlign: 'center', fontSize: 24 }}><Num>{x.number}</Num></p><p className="m" style={{ textAlign: 'center' }}>{t('أظهر الرمز في الصيدلية أو اقرأ لها الرقم. لا ترى الصيدلية تشخيصك.', 'Montrez le code ou lisez le numéro. La pharmacie ne voit pas le diagnostic.')}</p></Card>
          : <Card><h3>{RX_STATUS[x.status]()}</h3>{x.nextOpens && <p>{t('الحصة القادمة تُفتح', 'Prochaine part le')} {day(x.nextOpens)}</p>}</Card>}
        {(x.current?.items ?? x.items).map((i: any) => <Card k="line" key={i.id}><h3>{i.drug}</h3><p>{i.dose}</p><small>{'remaining' in i ? `${t('الباقي', 'Reste')} ${boxes(i.remaining)} ${t('من', 'sur')} ${i.quantity}` : boxes(i.quantity)}</small></Card>)}
        {x.status === 'open' && <Btn w k="o" onClick={() => push({ tab: 'rx', page: 'drug', id: x.id, drug: x.items[0].drug })}>{t('أين أجد الدواء؟', 'Où le trouver ?')}</Btn>}
      </div>
      {x.longTerm && <div className="col"><h2>{t('الحصص', 'Parts')}</h2><Shares rx={x} />
        {x.current?.no < x.shares.length && x.status === 'open' && <p className="m">{t('تبقى هذه الحصة مفتوحة حتى', 'Cette part reste ouverte jusqu’au')} {day(x.current.closes)}. {t('لا تضاعف الجرعة لتعويض ما فات.', 'Ne doublez jamais une dose oubliée.')}</p>}
        {x.reviewBefore && <Card k="hot"><h3>{t('راجع الطبيب قبل', 'Revoir le médecin avant le')} {day(x.reviewBefore, false)}</h3><p>{t('لا تجدد المنصة الدواء وحدها.', 'Le renouvellement n’est pas automatique.')}</p></Card>}</div>}
      </div></>;
  }}</Loaded>;
}

function FindDrug({ me, view, back }: { me: any; view: View; back: () => void }) {
  const r = useLoad(`/stock?drug=${encodeURIComponent(view.drug!)}`), act = useAct(), toast = useToast();
  const S: Record<string, string> = { available: t('متوفر', 'Disponible'), low: t('كمية قليلة', 'Stock faible'), out: t('غير متوفر', 'Rupture') };
  return <><Head title={t('أين أجد الدواء؟', 'Où le trouver ?')} sub={view.drug} back={back} />
    <Loaded r={r}>{(list) => list.length ? <div className="list">{list.map((x: any, i: number) => <div className="item" key={i}><span className="grow"><h3>{x.name}</h3><small>{x.area}{sep()}{t('حُدّث', 'mis à jour')} {stamp(x.updatedAt)}</small></span><Tag hot={x.state === 'out'}>{S[x.state]}</Tag></div>)}</div> : <None>{t('لم تعلن أي صيدلية عن هذا الدواء بعد.', 'Aucune pharmacie n’a signalé ce médicament.')}</None>}</Loaded>
    <p className="m">{t('الصيدليات هي التي تكتب التوفر. اتصل قبل الذهاب.', 'Information donnée par les pharmacies. Appelez avant de vous déplacer.')}</p>
    <Err e={act.error} /><Btn w disabled={act.busy} onClick={() => act.run(async () => { await post(`/patients/${me.id}/prescriptions/${view.id}/not-found`); toast(t('وصل الخبر إلى طبيبك.', 'Votre médecin est prévenu.')); })}>{t('لم أجده، أخبر طبيبي', 'Introuvable, prévenir mon médecin')}</Btn></>;
}

function Labs({ me, who }: { me: any; who: any }) {
  const r = useLoad(`/patients/${me.id}/record`);
  return <><h1>{t('الفحوص', 'Analyses')}</h1>{who}<Loaded r={r}>{(d) => d.labs.length ? <><div className="grid">{d.labs.map((l: any) => <LabCard key={l.id} lab={l} file={`/patients/${me.id}/lab-orders/${l.id}/file`}>{l.status === 'ordered' && <p className="m">{t('أعط هذا الرقم لأي مختبر مسجل.', 'Donnez ce numéro à un laboratoire inscrit.')}</p>}</LabCard>)}</div>
    <p className="m">{t('يفسر الطبيب النتيجة حسب حالتك. لا تغيّر دواءك وحدك.', 'Le médecin interprète le résultat. Ne modifiez pas seul votre traitement.')}</p></> : <None>{t('لا توجد فحوص.', 'Aucune analyse.')}</None>}</Loaded></>;
}

function File({ me, who, push }: { me: any; who: any; push: (v: View) => void }) {
  const r = useLoad(`/patients/${me.id}/record`);
  return <><Head title={me.fullName} sub={<>{ageOf(me.birthDate)} {t('سنة', 'ans')}{sep()}{t('الرقم الصحي', 'N° de santé')} <Num>{me.healthNo}</Num></>} />{who}
    <div className="row"><Btn s onClick={() => push({ tab: 'file', page: 'export' })}>{t('تنزيل ملفي', 'Télécharger')}</Btn><Btn s k="o" onClick={() => push({ tab: 'file', page: 'access' })}>{t('من فتح ملفي؟', 'Qui a ouvert ?')}</Btn><Btn s k="o" onClick={() => push({ tab: 'file', page: 'family' })}>{t('العائلة', 'Famille')}</Btn></div>
    <Loaded r={r}>{(d) => <><Facts record={d} /><h2>{t('الزيارات', 'Visites')}</h2><Visits visits={d.visits} /></>}</Loaded></>;
}

const LOG: Record<string, () => string> = {
  'access.request': () => t('طلب فتح الملف', 'a demandé l’accès'), 'access.opened': () => t('فتح الملف بموافقتك', 'a ouvert avec votre accord'), 'access.wrong_code': () => t('كتب رمزًا خاطئًا', 'a saisi un mauvais code'),
  'access.emergency': () => t('فتح طارئ', 'ouverture d’urgence'), 'access.denied': () => t('رفض الطلب', 'demande refusée'), 'access.ended': () => t('إغلاق الملف', 'accès fermé'),
  'record.read': () => t('قرأ الملف', 'a lu le dossier'), 'record.visit': () => t('سجّل زيارة', 'a enregistré une visite'), 'record.correct': () => t('صحّح تشخيصًا', 'a corrigé un diagnostic'),
  'record.export': () => t('تنزيل الملف', 'dossier téléchargé'), 'record.share': () => t('رابط مؤقت', 'lien temporaire créé'), 'record.shared_view': () => t('فُتح الرابط المؤقت', 'lien temporaire ouvert'),
  'prescription.create': () => t('كتب وصفة', 'a prescrit'), 'prescription.check': () => t('تحقق من وصفة', 'a vérifié une ordonnance'), 'prescription.dispense': () => t('صرف دواء', 'a délivré'), 'prescription.dispense_public': () => t('صيدلية غير مسجلة صرفت دواء', 'délivré par une pharmacie non inscrite'),
  'prescription.stop': () => t('أوقف وصفة', 'a arrêté une ordonnance'), 'prescription.paper': () => t('طبع وصفة', 'a imprimé une ordonnance'), 'prescription.early_release': () => t('فتح حصة مبكرة', 'a ouvert une part en avance'),
  'prescription.app': () => t('أعاد الوصفة إلى التطبيق', 'a remis l’ordonnance dans l’application'), 'prescription.ask_early': () => t('طلبت حصة مبكرة', 'a demandé une part anticipée'),
  'record.add_allergy': () => t('أضاف حساسية', 'a ajouté une allergie'), 'record.add_condition': () => t('أضاف مرضًا مزمنًا', 'a ajouté une maladie chronique'), 'record.end_fact': () => t('أنهى معلومة في الملف', 'a retiré une information'),
  'lab.check': () => t('اطلع على طلب الفحص', 'a consulté la demande'), 'lab.seen': () => t('اطلع على النتيجة', 'a vu le résultat'), 'lab.file': () => t('فتح ملف النتيجة', 'a ouvert le PDF'), 'lab.correct': () => t('صحّح نتيجة', 'a corrigé un résultat'),
  'access.review_accepted': () => t('راجعت الفتح الطارئ: السبب مقبول', 'urgence contrôlée : motif valable'), 'access.review_investigate': () => t('فتحت تحقيقًا في الفتح الطارئ', 'urgence en cours d’examen'),
  'lab.order': () => t('طلب فحوصًا', 'a demandé des analyses'), 'lab.send': () => t('أرسل نتيجة', 'a envoyé un résultat'), 'lab.receive': () => t('استلم طلب فحص', 'a reçu une demande'), 'patient.create': () => t('إنشاء الملف', 'dossier créé'),
};
function Access({ r, pid, back }: { r: any; pid: string; back: () => void }) {
  const act = useAct();
  return <><Head title={t('من فتح ملفي؟', 'Qui a ouvert mon dossier ?')} back={back} /><Err e={act.error} /><Loaded r={r}>{(d: any) => { const open = d.grants.filter((g: any) => g.status === 'active'); return <div className="grid">
    <div className="col"><h2>{t('مفتوح الآن', 'Ouvert actuellement')}</h2>{open.length ? open.map((g: any) => <Card key={g.id} k={g.kind === 'emergency' ? 'hot' : ''}><div className="bet"><div><h3>{g.doctor}</h3><small>{t('حتى', 'jusqu’au')} {stamp(g.expiresAt)}</small>{g.reason && <p>{t('فتح طارئ:', 'Urgence :')} {g.reason}</p>}</div><Sure disabled={act.busy} onClick={() => act.run(async () => { await post(`/patients/${pid}/access/${g.id}/close`); r.reload(); })}>{t('إغلاق', 'Fermer')}</Sure></div></Card>) : <None>{t('لا أحد.', 'Personne.')}</None>}</div>
    <div className="col"><h2>{t('السجل', 'Historique')}</h2><div className="list">{d.log.map((l: any, i: number) => <div className="item" key={i}><span className="grow"><b>{l.who}</b>: <span className={l.action === 'access.emergency' ? 'hot-t' : ''}>{LOG[l.action]?.() ?? l.action}</span><br /><small>{stamp(l.at)}{l.facility && `${sep()}${l.facility}`}</small></span></div>)}</div></div>
  </div>; }}</Loaded></>;
}

const Family = ({ patients, push, back }: { patients: any[]; push: (v: View) => void; back: () => void }) => <>
  <Head title={t('الحساب العائلي', 'Compte familial')} back={back} /><p>{t('احجز لأفراد عائلتك واحفظ وصفاتهم من هاتف واحد.', 'Gérez les rendez-vous et traitements de vos proches.')}</p>
  <div className="grid">{patients.map((p) => <Card key={p.id}><h3>{p.fullName}</h3><small>{ageOf(p.birthDate)} {t('سنة', 'ans')}{sep()}<Num>{p.healthNo}</Num></small></Card>)}</div>
  <div><Btn onClick={() => push({ tab: 'file', page: 'add' })}>{t('إضافة فرد', 'Ajouter un proche')}</Btn></div>
</>;

export function Export({ me, back }: { me: any; back: () => void }) {
  const [parts, setParts] = useState<Record<string, boolean>>({ facts: true, visits: true, rx: true, labs: true });
  const [from, setFrom] = useState(''), [code, setCode] = useState(''), [mode, setMode] = useState<'' | 'file' | 'link'>(''), [paper, setPaper] = useState<any>(null), [url, setUrl] = useState('');
  const links = useLoad(`/patients/${me.id}/links`), act = useAct();
  const ask = (m: 'file' | 'link') => act.run(async () => { await post(`/patients/${me.id}/export/code`); setMode(m); setCode(''); setUrl(''); });
  const P: [string, string][] = [['facts', t('الحساسية والأمراض المزمنة', 'Allergies et maladies chroniques')], ['visits', t('الزيارات والتشخيصات', 'Visites et diagnostics')], ['rx', t('الأدوية', 'Traitements')], ['labs', t('نتائج الفحوص', 'Résultats d’analyses')]];
  return <><Head title={t('تنزيل ملفي', 'Télécharger mon dossier')} sub={me.fullName} back={back} /><div className="grid">
    <div className="col">
      <div>{P.map(([k, l]) => <Check key={k} on={parts[k]} set={(v) => setParts({ ...parts, [k]: v })}>{l}</Check>)}</div>
      <Field label={t('من تاريخ (اختياري)', 'Depuis le (facultatif)')} type="date" value={from} set={setFrom} />
      <Btn disabled={act.busy} onClick={() => ask('file')}>{t('ملف PDF للطباعة أو الحفظ', 'Document PDF')}</Btn>
      <Btn k="o" disabled={act.busy} onClick={() => ask('link')}>{t('رابط مؤقت لطبيب خارج المنصة', 'Lien temporaire pour un autre médecin')}</Btn>
    </div>
    <div className="col">
      {mode && <form className="card" onSubmit={(e) => { e.preventDefault(); act.run(async () => { const r = await post(`/patients/${me.id}/export`, { code, link: mode === 'link' }); setMode(''); if (r.url) { setUrl(r.url); links.reload(); } else setPaper(r.record); }); }}>
        <Field label={t('الرمز الذي وصلك برسالة', 'Code reçu par SMS')} value={code} set={setCode} mode="numeric" max={6} ltr required once /><Btn submit disabled={act.busy}>{t('تأكيد', 'Confirmer')}</Btn></form>}
      <Err e={act.error} />
      {url && <Card><h3>{t('الرابط جاهز', 'Lien prêt')}</h3><p className="m" dir="ltr" style={{ overflowWrap: 'anywhere' }}>{url}</p><div><Btn s onClick={() => navigator.clipboard?.writeText(url).catch(() => {})}>{t('نسخ', 'Copier')}</Btn></div><small>{url.includes('//example.com') ? t('رابط للعرض فقط: يعمل بعد تركيب التطبيق على خادم.', 'Lien d’exemple : actif une fois l’application installée.') : t('يعمل 24 ساعة، ويشمل الملف كاملًا.', 'Valable 24 h, dossier complet.')}</small></Card>}
      {!!links.data?.length && <><h2>{t('روابط مفتوحة', 'Liens ouverts')}</h2>{links.data.map((l: any) => <div key={l.id} className="item"><span className="grow">{t('حتى', 'jusqu’au')} {stamp(l.expiresAt)}<br /><small>{t('فُتح', 'ouvert')} {l.views} {t('مرة', 'fois')}</small></span><Sure onClick={() => act.run(async () => { await post(`/patients/${me.id}/links/${l.id}/close`); links.reload(); })}>{t('إغلاق', 'Fermer')}</Sure></div>)}</>}
      <Card k="hot"><h3>{t('احفظ الملف في مكان آمن', 'Gardez-le en lieu sûr')}</h3><p>{t('بعد التنزيل لا تستطيع المنصة حماية النسخة.', 'Une fois téléchargée, la copie n’est plus protégée.')}</p></Card>
    </div></div>
    {paper && <RecordPaper record={paper} parts={parts} from={from} close={() => setPaper(null)} />}
  </>;
}

/** ما يراه طبيب خارج المنصة عند فتح الرابط المؤقت */
export function Shared({ token }: { token: string }) {
  const [d, setD] = useState<any>(null), act = useAct(), [paper, setPaper] = useState(false);
  useEffect(() => { act.run(async () => setD(await post('/public/shared', { token }))); }, [token]);
  return <div className="pad" style={{ maxWidth: 900, margin: 'auto' }}><Err e={act.error} />{d && <>
    <Head title={d.record.patient.fullName} sub={`${ageOf(d.record.patient.birthDate)} ${t('سنة', 'ans')}${sep()}${t('الرابط صالح حتى', 'lien valable jusqu’au')} ${stamp(d.expiresAt)}`} side={<Btn s k="o" onClick={() => setPaper(true)}>{t('طباعة', 'Imprimer')}</Btn>} />
    <Facts record={d.record} /><h2>{t('الأدوية', 'Traitements')}</h2>{d.record.prescriptions.map((r: any) => <Card key={r.id}><h3>{r.items.map((i: any) => i.drug).join(sep())}</h3><small>{r.doctor.name}{sep()}{day(r.createdAt, false)}. {RX_STATUS[r.status]()}</small></Card>)}
    <h2>{t('الزيارات', 'Visites')}</h2><Visits visits={d.record.visits} /><h2>{t('الفحوص', 'Analyses')}</h2>{d.record.labs.map((l: any) => <LabCard key={l.id} lab={l} />)}
    {paper && <RecordPaper record={d.record} parts={{ facts: true, visits: true, rx: true, labs: true }} from="" close={() => setPaper(false)} />}</>}</div>;
}
