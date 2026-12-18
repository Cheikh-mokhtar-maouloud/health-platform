/**
 * تنبيه أولي فقط، بمطابقة الأسماء. القائمة قصيرة عمدًا:
 * قبل الاستعمال الحقيقي تُستبدل بقاعدة أدوية يراجعها صيدلي.
 */
const GROUPS: string[][] = [
  ['بنسلين', 'اموكسيسيلين', 'اموكسيسلين', 'امبيسيلين', 'اوجمنتين', 'كلوكساسيلين',
    'penicil', 'amoxicil', 'ampicil', 'augmentin', 'cloxacil'],
];

const normalize = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u0655\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').trim();

/** اسم الدواء دون التركيز: «أملوديبين 5 مغ» ← «املوديبين» */
export const drugKey = (drug: string) => normalize(drug).split(/[\d٠-٩]/)[0].replace(/\s+/g, ' ').trim();

export function allergyConflicts(drug: string, allergies: string[]): string[] {
  const name = normalize(drug);
  return allergies.filter((allergy) => {
    const a = normalize(allergy);
    const group = GROUPS.find((g) => g.some((w) => a.includes(w)));
    return (group ?? [a]).some((w) => name.includes(w));
  });
}
