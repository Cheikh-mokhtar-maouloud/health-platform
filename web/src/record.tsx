import { useState } from 'react';
import { api, openPdf, post } from './api';
import { ageOf, day, fullDate, sep, t } from './i18n';
import { Btn, Card, Err, Field, None, Num, Qr, Sheet, Sure, Tag, useAct } from './ui';

// أجزاء مشتركة بين المريض والطبيب

export const RX_STATUS: Record<string, () => string> = {
  open: () => t('يمكن صرفها الآن', 'À délivrer'), waiting: () => t('بانتظار الحصة القادمة', 'Part suivante à venir'),
  finished: () => t('انتهت', 'Terminée'), stopped: () => t('أوقفها الطبيب', 'Arrêtée'),
};
export const SHARE_STATUS: Record<string, () => string> = {
  taken: () => t('صُرفت', 'Délivrée'), partial: () => t('صُرف جزء', 'Partielle'), open: () => t('مفتوحة الآن', 'Ouverte'),
  upcoming: () => t('قادمة', 'À venir'), missed: () => t('فاتت', 'Manquée'), cancelled: () => t('ملغاة', 'Annulée'),
};
export const Shares = ({ rx }: { rx: any }) => (
  <div className="list">{rx.shares.map((s: any) => (
    <div className="item" key={s.no}>
      <span className={`share ${s.status}`}>{s.no}</span>
      <span className="grow">{day(s.due, false)}{s.status === 'upcoming' && <><br /><small>{t('تُفتح', 'Ouvre le')} {day(s.opens, false)}</small></>}</span>
      {s.status === 'upcoming' ? null : <Tag hot={s.status !== 'taken'}>{SHARE_STATUS[s.status]()}</Tag>}
    </div>
  ))}</div>
);
export const boxes = (n: number) => t(`${n} علبة`, `${n} boîte${n > 1 ? 's' : ''}`);

export const LabCard = ({ lab, file, children }: { lab: any; file?: string; children?: any }) => {
  const act = useAct();
  return (
    <Card>
      <div className="bet"><Num>{lab.number}</Num><Tag hot={lab.status !== 'sent'}>{lab.status === 'sent' ? t('النتيجة جاهزة', 'Résultat prêt') : lab.status === 'received' ? t('عند المختبر', 'Au laboratoire') : t('بانتظار المختبر', 'En attente du labo')}</Tag></div>
      {lab.tests.map((x: any) => (
        <div key={x.id} className="bet"><span>{x.name}</span><span style={{ textAlign: 'end' }}>
          <b>{x.value ? <>{x.value} {x.unit}</> : '—'}</b>
          {x.history.map((h: any, i: number) => <small key={i} style={{ display: 'block' }}>{t('صُحّحت. الأصل:', 'Corrigé. Avant :')} {h.value}</small>)}
        </span></div>
      ))}
      <small>{lab.doctor}{sep()}{day(lab.createdAt, false)}{lab.lab && `${sep()}${lab.lab}`}</small>
      {lab.doctorNote && <p><b>{t('ملاحظة الطبيب:', 'Note du médecin :')}</b> {lab.doctorNote}</p>}
      {file && lab.fileName && <div><Btn s k="o" disabled={act.busy} onClick={() => act.run(async () => openPdf(await api('GET', file)))}>{t('فتح ملف PDF', 'Ouvrir le PDF')}</Btn></div>}
      <Err e={act.error} />
      {children}
    </Card>
  );
};

export function Visits({ visits, mine, patientId, reload }: { visits: any[]; mine?: string; patientId?: string; reload?: () => void }) {
  const [edit, setEdit] = useState<string | null>(null);
  const [dx, setDx] = useState('');
  const [reason, setReason] = useState('');
  const act = useAct();
  if (!visits.length) return <None>{t('لا توجد زيارات مسجلة.', 'Aucune visite enregistrée.')}</None>;
  return <div className="list">{visits.map((v) => {
    const last = v.corrections[v.corrections.length - 1];
    return (
      <div key={v.id} className="item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
        <div className="bet"><h3>{last?.diagnosis ?? v.diagnosis}</h3><small>{day(v.createdAt, false)}</small></div>
        {v.notes && <p>{v.notes}</p>}
        <small>{v.doctor.name}{v.doctor.specialty && `${sep()}${v.doctor.specialty}`}{sep()}{v.doctor.facility}</small>
        {last && <small>{t('صُحّح التشخيص. الأصل:', 'Diagnostic corrigé. Original :')} {v.diagnosis}. {last.reason}</small>}
        {mine && v.doctor.name === mine && (edit === v.id ? (
          <form className="col" onSubmit={(e) => { e.preventDefault(); act.run(async () => { await post(`/records/${patientId}/visits/${v.id}/corrections`, { diagnosis: dx, reason }); setEdit(null); reload?.(); }); }}>
            <Field label={t('التشخيص المصحح', 'Diagnostic corrigé')} value={dx} set={setDx} required />
            <Field label={t('سبب التصحيح', 'Raison')} value={reason} set={setReason} required />
            <Err e={act.error} />
            <div className="row"><Btn submit s disabled={act.busy}>{t('حفظ التصحيح', 'Enregistrer')}</Btn><Btn s k="o" onClick={() => setEdit(null)}>{t('إلغاء', 'Annuler')}</Btn></div>
          </form>
        ) : <div><button type="button" className="link" onClick={() => { setEdit(v.id); setDx(''); setReason(''); }}>{t('تصحيح التشخيص', 'Corriger')}</button></div>)}
      </div>
    );
  })}</div>;
}

export const Facts = ({ record, end }: { record: any; end?: (id: string) => void }) => (
  <div className="two">
    {([['allergies', t('الحساسية', 'Allergies'), 'hot'], ['conditions', t('الأمراض المزمنة', 'Maladies chroniques'), '']] as const).map(([k, l, c]) => (
      <Card key={k} k={record[k].length ? c : ''}><small className={record[k].length && c ? 'hot-t' : ''}>{l}</small>
        {record[k].length ? record[k].map((f: any) => <div className="bet" key={f.id}><h3>{f.label}</h3>{end && <Sure onClick={() => end(f.id)}>{t('إنهاء', 'Retirer')}</Sure>}</div>) : <p>{t('غير مسجلة', 'Non renseigné')}</p>}</Card>
    ))}
  </div>
);

// ---------- ورق ----------
export const RecordPaper = ({ record, parts, from, close }: { record: any; parts: Record<string, boolean>; from: string; close: () => void }) => {
  const since = (d: string) => !from || d.slice(0, 10) >= from;
  const { patient: p } = record;
  const visits = record.visits.filter((v: any) => since(v.createdAt)), rxs = record.prescriptions.filter((r: any) => since(r.createdAt)), labs = record.labs.filter((l: any) => since(l.createdAt));
  return (
    <Sheet close={close}>
      <div><h1>{t('الملف الطبي', 'Dossier médical')}</h1><h2>{p.fullName}{sep()}{ageOf(p.birthDate)} {t('سنة', 'ans')}</h2>
        <p>{t('الرقم الصحي', 'N° de santé')} <Num>{p.healthNo}</Num>{sep()}{t('أُخرج في', 'édité le')} {fullDate(new Date().toISOString())}</p></div>
      {parts.facts && <div className="box"><p><b>{t('الحساسية:', 'Allergies :')}</b> {record.allergies.map((f: any) => f.label).join(sep()) || t('غير مسجلة', 'non renseigné')}</p>
        <p><b>{t('الأمراض المزمنة:', 'Maladies chroniques :')}</b> {record.conditions.map((f: any) => f.label).join(sep()) || t('غير مسجلة', 'non renseigné')}</p></div>}
      {parts.rx && <><h2>{t('الأدوية', 'Traitements')}</h2><table><thead><tr><th>{t('الدواء', 'Médicament')}</th><th>{t('الاستعمال', 'Posologie')}</th><th>{t('الطبيب والتاريخ', 'Médecin, date')}</th><th>{t('الحالة', 'État')}</th></tr></thead>
        <tbody>{rxs.flatMap((r: any) => r.items.map((i: any) => <tr key={i.id}><td>{i.drug}</td><td>{i.dose}</td><td>{r.doctor.name}{sep()}{fullDate(r.createdAt)}</td><td>{r.longTerm && r.status !== 'stopped' && r.status !== 'finished' ? t('دواء دائم', 'Au long cours') : RX_STATUS[r.status]()}</td></tr>))}</tbody></table></>}
      {parts.visits && <><h2>{t('الزيارات', 'Visites')}</h2><table><thead><tr><th>{t('التاريخ', 'Date')}</th><th>{t('التشخيص', 'Diagnostic')}</th><th>{t('الملاحظات', 'Notes')}</th><th>{t('الطبيب', 'Médecin')}</th></tr></thead>
        <tbody>{visits.map((v: any) => { const c = v.corrections.at(-1); return <tr key={v.id}><td>{fullDate(v.createdAt)}</td><td>{c?.diagnosis ?? v.diagnosis}{c && <small> ({t('الأصل', 'original')}: {v.diagnosis})</small>}</td><td>{v.notes}</td><td>{v.doctor.name}</td></tr>; })}</tbody></table></>}
      {parts.labs && <><h2>{t('الفحوص', 'Analyses')}</h2><table><thead><tr><th>{t('التاريخ', 'Date')}</th><th>{t('الفحص', 'Analyse')}</th><th>{t('النتيجة', 'Résultat')}</th></tr></thead>
        <tbody>{labs.flatMap((l: any) => l.tests.map((x: any) => <tr key={x.id}><td>{fullDate(l.createdAt)}</td><td>{x.name}</td><td>{x.value ? `${x.value} ${x.unit}` : t('لم تصل', 'en attente')}</td></tr>))}</tbody></table></>}
      <small>{t('معلومات طبية سرية.', 'Informations médicales confidentielles.')}</small>
    </Sheet>
  );
};

export const RxPaper = ({ rx, patient, close }: { rx: any; patient: any; close: () => void }) => (
  <Sheet close={close}>
    <div className="bet" style={{ alignItems: 'flex-start' }}>
      <div><h1>{t('وصفة طبية', 'Ordonnance')}</h1><h2>{rx.doctor.name}{rx.doctor.specialty && `${sep()}${rx.doctor.specialty}`}</h2><p>{rx.doctor.facility}</p></div>
      <div style={{ textAlign: 'center' }}><Qr text={rx.qr} label={t('رمز الوصفة', 'Code de l’ordonnance')} /><Num>{rx.number}</Num></div>
    </div>
    <p><b>{t('المريض:', 'Patient :')}</b> {patient.fullName}{sep()}{ageOf(patient.birthDate)} {t('سنة', 'ans')}. <b>{t('التاريخ:', 'Date :')}</b> {fullDate(new Date().toISOString())}</p>
    {rx.items.map((i: any) => <div key={i.id}><h2>{i.drug}</h2><p>{i.dose}. {boxes(i.quantity)}{rx.shares.length > 1 && ` ${t('في كل حصة', 'par part')}`}</p></div>)}
    <table><thead><tr><th>{t('الحصة', 'Part')}</th><th>{t('لا تُصرف قبل', 'Pas avant le')}</th><th style={{ width: '50%' }}>{t('التاريخ وختم الصيدلية', 'Date et tampon')}</th></tr></thead>
      <tbody>{rx.shares.map((s: any) => <tr key={s.no} style={{ height: 50 }}><td>{s.no}</td><td>{fullDate(s.opens)}</td><td>{s.status === 'taken' ? t('صُرفت من قبل', 'Déjà délivrée') : s.status === 'missed' ? t('فاتت', 'Manquée') : ''}</td></tr>)}</tbody></table>
    <div className="box"><h3>{t('إلى الصيدلي', 'Au pharmacien')}</h3>
      <p>1. {t('امسح الرمز بكاميرا الهاتف للتحقق وتسجيل الصرف، حتى لو لم تكن مسجلًا.', 'Scannez le code avec un téléphone pour vérifier et enregistrer, même sans compte.')}</p>
      <p>2. {t('اختم خانة الحصة على هذه الورقة الأصلية، ولا تقبل نسخة مصورة.', 'Tamponnez la case sur cet original. Refusez toute copie.')}</p>
      <p>3. {t('لا تصرف حصة مختومة، ولا حصة قبل موعدها.', 'Ne délivrez ni une part tamponnée, ni une part avant sa date.')}</p></div>
    {rx.reviewBefore && <p>{t('مراجعة الطبيب قبل', 'Revoir le médecin avant le')} {fullDate(rx.reviewBefore)}</p>}
    <div className="sign"><div>{t('توقيع الطبيب', 'Signature')}</div><div>{t('ختم العيادة', 'Cachet')}</div></div>
  </Sheet>
);
