import { useEffect, useState } from 'react';
import { api, post } from './api';
import { getLang, setLang, t } from './i18n';
import { Logo } from './logo';
import { Btn, Card, Chips, Err, Field, Head, Icon, Num, Qr, useAct } from './ui';

export const LangButton = ({ changed }: { changed: () => void }) => (
  <button type="button" className="link" lang={getLang() === 'ar' ? 'fr' : 'ar'} onClick={() => { setLang(getLang() === 'ar' ? 'fr' : 'ar'); changed(); }}>{getLang() === 'ar' ? 'Français' : 'العربية'}</button>
);

export function Login({ done, changed }: { done: () => void; changed: () => void }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const act = useAct();
  useEffect(() => { if (wait > 0) { const x = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(x); } }, [wait]);
  const ask = () => act.run(async () => { const r = await post('/auth/otp/request', { phone }); setChallenge(r.challengeId); setCode(''); setWait(60); });
  return (
    <>
      <div className="hero"><div className="narrow"><Logo size={84} /><h1>{t('المنصة الصحية', 'Plateforme santé')}</h1><p>{t('ملفك الطبي ووصفاتك وفحوصك ومواعيدك في مكان واحد.', 'Dossier médical, ordonnances, analyses et rendez-vous au même endroit.')}</p></div></div>
      <form className="pad narrow" onSubmit={(e) => { e.preventDefault(); challenge ? act.run(async () => { await post('/auth/otp/verify', { challengeId: challenge, code }); done(); }) : ask(); }}>
        {!challenge ? <>
          <h2>{t('ادخل برقم هاتفك', 'Entrez avec votre numéro')}</h2>
          <Field label={t('رقم الهاتف', 'Numéro de téléphone')} value={phone} set={setPhone} mode="tel" type="tel" ltr required hint={t('سنرسل لك رمزًا من 6 أرقام. لا تحتاج إلى كلمة مرور.', 'Vous recevrez un code à 6 chiffres. Aucun mot de passe.')} />
          <Err e={act.error} /><Btn submit w disabled={act.busy}>{t('إرسال الرمز', 'Recevoir le code')}</Btn>
        </> : <>
          <h2>{t('أدخل الرمز', 'Saisissez le code')}</h2>
          <Field label={t('الرمز الذي وصلك', 'Code reçu par SMS')} value={code} set={setCode} mode="numeric" max={6} ltr required once hint={t('صالح 5 دقائق. لا تعطه لأي شخص.', 'Valable 5 minutes. Ne le donnez à personne.')} />
          <Err e={act.error} /><Btn submit w disabled={act.busy}>{t('دخول', 'Entrer')}</Btn>
          <Btn k="o" w disabled={wait > 0 || act.busy} onClick={ask}>{wait > 0 ? t(`رمز جديد بعد ${wait} ثانية`, `Nouveau code dans ${wait} s`) : t('إرسال رمز جديد', 'Nouveau code')}</Btn>
          <button type="button" className="link" onClick={() => { setChallenge(null); act.setError(null); }}>{t('تغيير الرقم', 'Changer de numéro')}</button>
        </>}
        <LangButton changed={changed} />
      </form>
    </>
  );
}

export function PatientForm({ done, first, withPhone, submit, back }: { done: () => void; first?: boolean; withPhone?: boolean; submit?: (p: any) => Promise<unknown>; back?: () => void }) {
  const [f, setF] = useState({ fullName: '', birthDate: '', sex: '', relation: first ? 'self' : 'child', phone: '' });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const act = useAct();
  return (
    <form className="col" onSubmit={(e) => { e.preventDefault(); act.run(async () => {
      if (!f.sex) throw new Error(t('اختر الجنس.', 'Choisissez le sexe.'));
      const { phone, ...p } = f;
      await (submit ? submit({ ...p, phone }) : post('/patients', p)); done();
    }); }}>
      {back && <Head title={first ? t('ملفك الشخصي', 'Votre dossier') : t('إضافة فرد', 'Ajouter un proche')} back={back} />}
      <Field label={t('الاسم الكامل', 'Nom complet')} value={f.fullName} set={set('fullName')} required max={120} />
      {withPhone && <Field label={t('رقم الهاتف', 'Téléphone')} value={f.phone} set={set('phone')} mode="tel" ltr required hint={t('هاتفه، أو هاتف من يدير ملفه.', 'Le sien, ou celui du proche responsable.')} />}
      <Field label={t('تاريخ الميلاد', 'Date de naissance')} value={f.birthDate} set={set('birthDate')} type="date" required min="1900-01-01" />
      <div className="f">{t('الجنس', 'Sexe')}<Chips value={f.sex} set={set('sex')} options={[['female', t('أنثى', 'Féminin')], ['male', t('ذكر', 'Masculin')]]} /></div>
      {!first && !withPhone && <div className="f">{t('القرابة', 'Lien')}<Chips value={f.relation} set={set('relation')} options={[['child', t('ابن أو ابنة', 'Enfant')], ['parent', t('والد أو والدة', 'Parent')], ['spouse', t('زوج أو زوجة', 'Conjoint')], ['other', t('آخر', 'Autre')]]} /></div>}
      <Err e={act.error} /><Btn submit w disabled={act.busy}>{t('حفظ', 'Enregistrer')}</Btn>
    </form>
  );
}

const TYPES = { doctor: 'clinic', pharmacist: 'pharmacy', lab_tech: 'lab' } as const;
export function ProForm({ role, done, back }: { role: keyof typeof TYPES; done: () => void; back: () => void }) {
  const [f, setF] = useState({ displayName: '', licenseNo: '', specialty: '', name: '', area: '', facilityLicense: '' });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const act = useAct();
  const place = { doctor: t('العيادة', 'Cabinet'), pharmacist: t('الصيدلية', 'Pharmacie'), lab_tech: t('المختبر', 'Laboratoire') }[role];
  return (
    <form className="col" onSubmit={(e) => { e.preventDefault(); act.run(async () => {
      await post('/professionals/apply', { role, displayName: f.displayName, licenseNo: f.licenseNo, ...(f.specialty && { specialty: f.specialty }), facility: { type: TYPES[role], name: f.name, area: f.area, licenseNo: f.facilityLicense } });
      done();
    }); }}>
      <Head title={t('حساب مهني', 'Compte professionnel')} back={back} />
      <Field label={t('اسمك كما يظهر للمرضى', 'Nom affiché aux patients')} value={f.displayName} set={set('displayName')} required />
      {role === 'doctor' && <Field label={t('التخصص', 'Spécialité')} value={f.specialty} set={set('specialty')} required list={[t('طب عام', 'Médecine générale'), t('أمراض القلب', 'Cardiologie'), t('طب الأطفال', 'Pédiatrie'), t('أمراض النساء', 'Gynécologie')]} />}
      <Field label={t('رقم ترخيصك', 'Votre n° de licence')} value={f.licenseNo} set={set('licenseNo')} ltr required />
      <h2>{place}</h2>
      <Field label={t('الاسم', 'Nom')} value={f.name} set={set('name')} required />
      <Field label={t('الحي', 'Quartier')} value={f.area} set={set('area')} required />
      <Field label={t('رقم الترخيص', 'N° de licence')} value={f.facilityLicense} set={set('facilityLicense')} ltr required />
      <p className="m">{t('تراجع الإدارة الترخيص قبل أن يعمل الحساب.', 'L’administration vérifie la licence avant l’activation.')}</p>
      <Err e={act.error} /><Btn submit w disabled={act.busy}>{t('إرسال الطلب', 'Envoyer la demande')}</Btn>
    </form>
  );
}

type Step = '' | 'patient' | keyof typeof TYPES;
export function Welcome({ done, back }: { done: () => void; back?: () => void }) {
  const [step, setStep] = useState<Step>('');
  if (step === 'patient') return <div className="pad narrow"><PatientForm first done={done} back={() => setStep('')} /></div>;
  if (step) return <div className="pad narrow"><ProForm role={step} done={done} back={() => setStep('')} /></div>;
  const opt = (k: Step, icon: 'home' | 'file' | 'pill' | 'lab', a: string, b: string) => <Card onClick={() => setStep(k)}><div className="row" style={{ flexWrap: 'nowrap' }}><Icon n={icon} size={30} /><div><h3>{a}</h3><small>{b}</small></div></div></Card>;
  return (
    <div className="pad narrow">
      <Head title={t('كيف ستستعمل المنصة؟', 'Comment utiliserez-vous la plateforme ?')} back={back} />
      {!back && opt('patient', 'home', t('مريض', 'Patient'), t('لي ولعائلتي', 'Pour moi et ma famille'))}
      {opt('doctor', 'file', t('طبيب', 'Médecin'), t('عيادتي ومرضاي', 'Mon cabinet et mes patients'))}
      {opt('pharmacist', 'pill', t('صيدلية', 'Pharmacie'), t('التحقق من الوصفات وصرفها', 'Vérifier et délivrer'))}
      {opt('lab_tech', 'lab', t('مختبر', 'Laboratoire'), t('الطلبات والنتائج', 'Demandes et résultats'))}
      <p className="m">{t('السكرتيرة يضيفها الطبيب من حسابه.', 'La secrétaire est ajoutée par le médecin.')}</p>
    </div>
  );
}

/** الرمز الثاني للمهنيين: تفعيل أول مرة، ثم مرة كل 12 ساعة */
export function Totp({ enabled, done }: { enabled: boolean; done: () => void }) {
  const [secret, setSecret] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const act = useAct();
  return (
    <div className="pad narrow">
      <h1>{t('التحقق الثاني', 'Deuxième vérification')}</h1>
      <p>{t('حسابك يفتح ملفات المرضى، لذلك يحتاج إلى رمز ثانٍ من تطبيق مصادقة مثل Google Authenticator.', 'Votre compte ouvre des dossiers médicaux : un second code est demandé, depuis une application comme Google Authenticator.')}</p>
      {!enabled && !secret && <Btn w disabled={act.busy} onClick={() => act.run(async () => setSecret(await post('/auth/totp/enroll')))}>{t('تفعيل أول مرة', 'Activer')}</Btn>}
      {secret && <Card><p>{t('امسح هذا الرمز من تطبيق المصادقة:', 'Scannez ce code dans l’application :')}</p><Qr text={secret.uri} label={t('رمز التفعيل', 'Code d’activation')} /><p className="m">{t('أو اكتب المفتاح:', 'Ou saisissez la clé :')} <Num>{secret.secret.replace(/(.{4})/g, '$1 ')}</Num></p></Card>}
      {(enabled || secret) && <form className="col" onSubmit={(e) => { e.preventDefault(); act.run(async () => { await post('/auth/totp/verify', { code }); done(); }); }}>
        <Field label={t('الرمز الظاهر في التطبيق', 'Code affiché')} value={code} set={setCode} mode="numeric" max={6} ltr required once />
        <Btn submit w disabled={act.busy}>{t('تأكيد', 'Confirmer')}</Btn>
        {enabled && <p className="m">{t('فقدت هاتفك؟ اتصل بالإدارة لإعادة التفعيل.', 'Téléphone perdu ? Contactez l’administration.')}</p>}
      </form>}
      <Err e={act.error} />
    </div>
  );
}
export const logout = () => api('POST', '/auth/logout');
