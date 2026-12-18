/** الوقت في موريتانيا (UTC+0). كائن حتى تستبدله الاختبارات. */
export const clock = {
  today: () => new Date().toISOString().slice(0, 10),
  time: () => new Date().toISOString().slice(11, 16),
};
