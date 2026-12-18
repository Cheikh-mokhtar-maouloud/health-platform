export type Lang = 'ar' | 'fr';

const read = (): Lang => {
  try { return localStorage.getItem('lang') === 'fr' ? 'fr' : 'ar'; } catch { return 'ar'; }
};
let lang: Lang = read();

export const getLang = () => lang;
export function setLang(l: Lang) {
  lang = l;
  try { localStorage.setItem('lang', l); } catch { /* المتصفح يمنع الحفظ */ }
  document.documentElement.lang = l;
  document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
}

/** كل نص في الواجهة يُكتب باللغتين في مكانه */
export const t = (ar: string, fr: string) => (lang === 'ar' ? ar : fr);

/** الفاصلة بين المعلومات */
export const sep = () => (lang === 'ar' ? '، ' : ', ');

const locale = () => (lang === 'ar' ? 'ar-MR-u-nu-latn' : 'fr-FR');
export const day = (iso: string, withWeekday = true) =>
  new Intl.DateTimeFormat(locale(), { weekday: withWeekday ? 'long' : undefined, day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
export const fullDate = (iso: string) =>
  new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
export const stamp = (iso: string) =>
  new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(new Date(iso));
export const weekdayName = (n: number) =>
  new Intl.DateTimeFormat(locale(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + n)));
export const ageOf = (birth: string) => {
  const b = new Date(`${birth}T00:00:00Z`), n = new Date();
  return n.getUTCFullYear() - b.getUTCFullYear() - (n.getUTCMonth() * 100 + n.getUTCDate() < b.getUTCMonth() * 100 + b.getUTCDate() ? 1 : 0);
};

/** رسائل الخادم بالعربية؛ وهذه ترجمتها */
const FR: Record<string, string> = {
  'سجّل الدخول أولًا': 'Connectez-vous d’abord',
  'رقم الهاتف غير صحيح': 'Numéro de téléphone incorrect',
  'انتظر قليلًا قبل طلب رمز جديد': 'Patientez avant de demander un nouveau code',
  'انتظر قبل طلب رمز جديد': 'Patientez avant de demander un nouveau code',
  'الرمز غير صحيح أو انتهت مدته': 'Code incorrect ou expiré',
  'الرمز غير صحيح': 'Code incorrect',
  'محاولات كثيرة. انتظر 15 دقيقة': 'Trop d’essais. Attendez 15 minutes',
  'أدخل رمز تطبيق المصادقة أولًا': 'Saisissez d’abord le code de l’application d’authentification',
  'لا توجد عضوية مفعّلة': 'Ce compte n’est pas actif',
  'ليست لديك هذه الصلاحية': 'Vous n’avez pas ce droit',
  'الملف غير موجود': 'Dossier introuvable',
  'لديك ملف شخصي من قبل': 'Vous avez déjà un dossier personnel',
  'تاريخ الميلاد غير صحيح': 'Date de naissance incorrecte',
  'الرقم الصحي غير صحيح': 'Numéro de santé incorrect',
  'لا يوجد مريض بهذا الرقم': 'Aucun patient avec ce numéro',
  'الملف مغلق. اطلب موافقة المريض': 'Dossier fermé. Demandez l’accord du patient',
  'بلغت الحد اليومي لطلب هذا الملف': 'Limite quotidienne atteinte pour ce dossier',
  'اكتب سبب الفتح الطارئ بوضوح': 'Précisez la raison de l’urgence',
  'هذا الوقت لم يعد متاحًا': 'Ce créneau n’est plus libre',
  'لهذا المريض موعد في اليوم نفسه': 'Ce patient a déjà un rendez-vous ce jour-là',
  'لا يمكن تغيير هذا الموعد': 'Ce rendez-vous ne peut plus être modifié',
  'لا توجد وصفة بهذا الرمز. لا تصرف الدواء': 'Aucune ordonnance avec ce code. Ne délivrez pas',
  'أُلغي هذا الرمز وصدرت نسخة أخرى. لا تصرف الدواء': 'Code annulé, une autre copie existe. Ne délivrez pas',
  'رمز الوصفة غير صحيح': 'Code d’ordonnance incorrect',
  'لا توجد حصة تُصرف الآن': 'Rien à délivrer maintenant',
  'الكمية أكبر من الباقي': 'Quantité supérieure au reste',
  'اختم خانة الحصة على الورقة الأصلية أولًا': 'Tamponnez d’abord la case sur l’original',
  'راجع التحذيرات قبل الحفظ': 'Vérifiez les alertes avant d’enregistrer',
  'حدد موعد مراجعة الطبيب للدواء الدائم': 'Indiquez la date de révision du traitement',
  'موعد المراجعة يجب أن يكون في المستقبل': 'La date de révision doit être à venir',
  'الوصفة موقوفة': 'Ordonnance arrêtée',
  'الحصة الحالية مفتوحة ولم تُصرف بعد': 'La part actuelle n’a pas encore été délivrée',
  'أُرسل هذا الطلب إلى الطبيب من قبل': 'Demande déjà envoyée au médecin',
  'لا يوجد طلب بهذا الرقم': 'Aucune demande avec ce numéro',
  'رقم الطلب غير صحيح': 'Numéro de demande incorrect',
  'استلم هذا الطلب مختبر آخر': 'Demande déjà prise par un autre laboratoire',
  'أكمل كل النتائج': 'Complétez tous les résultats',
  'أرفق ملف PDF أصغر من 5 ميغابايت': 'Joignez un PDF de moins de 5 Mo',
  'وقت النهاية يجب أن يكون بعد البداية': 'L’heure de fin doit suivre le début',
  'تاريخ الإجازة غير صحيح': 'Dates de congé incorrectes',
  'هذا الشخص مضاف من قبل': 'Cette personne est déjà ajoutée',
  'لديك طلبات لم تُراجع بعد': 'Vous avez des demandes en attente',
  'مسجل من قبل': 'Déjà enregistré',
  'ترخيص هذه المنشأة مفعّل لمنشأة أخرى': 'Cette licence est déjà active ailleurs',
  'انتهى هذا الرابط أو أغلقه المريض': 'Lien expiré ou fermé par le patient',
};
export function serverText(m: unknown): string {
  const list = ([m].flat() as string[]).filter(Boolean);
  if (!list.length) return t('حدث خطأ. حاول من جديد.', 'Une erreur est survenue. Réessayez.');
  // رسائل التحقق الداخلية بالإنجليزية لا تفيد المستخدم
  return list.map((x) => (/[\u0600-\u06ff]/.test(x) ? (lang === 'fr' ? FR[x] ?? x : x) : t('راجع الخانات المطلوبة.', 'Vérifiez les champs demandés.')))
    .filter((x, i, a) => a.indexOf(x) === i).join(' ');
}
