/** تاريخ اليوم في موريتانيا (UTC+0). كائن حتى تستبدله الاختبارات. */
export const clock = {
  today: () => new Date().toISOString().slice(0, 10),
};
