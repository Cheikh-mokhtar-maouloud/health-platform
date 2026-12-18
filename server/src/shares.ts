/** حساب حصص الدواء. دوال صافية بلا قاعدة بيانات؛ التواريخ بصيغة YYYY-MM-DD. */

export interface Schedule {
  startDate: string;
  shares: number;
  intervalMonths: number;
  earlyDays: number;
  validDays: number;
  /** حصص فتحها الطبيب قبل موعدها: رقم الحصة ← تاريخ الفتح */
  released?: Record<number, string>;
}

export interface Share {
  no: number;
  due: string;
  opens: string;
  /** أول يوم لا تُصرف فيه الحصة */
  closes: string;
}

export const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** 31 يناير + شهر = آخر يوم من فبراير */
export const addMonths = (date: string, months: number): string => {
  const [y, m, day] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(day, last))).toISOString().slice(0, 10);
};

/**
 * المواعيد تُحسب دائمًا من تاريخ البداية، لا من تاريخ الأخذ:
 * الأخذ المبكر لا يقدّم الحصة التالية.
 * كل حصة تُغلق عند فتح التالية، فلا تتجمع حصص شهور فائتة.
 */
export function schedule(s: Schedule): Share[] {
  const due = (no: number) => addMonths(s.startDate, (no - 1) * s.intervalMonths);
  const opens = (no: number) => {
    const normal = no === 1 ? s.startDate : addDays(due(no), -s.earlyDays);
    const released = s.released?.[no];
    return released && released < normal ? released : normal;
  };
  return Array.from({ length: s.shares }, (_, i) => {
    const no = i + 1;
    const closes = s.shares === 1 ? addDays(s.startDate, s.validDays) : no < s.shares ? opens(no + 1) : due(no + 1);
    return { no, due: due(no), opens: opens(no), closes };
  });
}

/** الحصة الوحيدة التي يمكن صرفها اليوم، إن وُجدت */
export const currentShare = (all: Share[], today: string): Share | undefined =>
  all.find((x) => x.opens <= today && today < x.closes);
