// Same season as the public website: Dec 20–Jan 1 inclusive in Asia/Kolkata.
const opensAt = Date.parse('2026-12-20T00:00:00+05:30');
const closesAt = Date.parse('2027-01-02T00:00:00+05:30');
const maxTimeout = 2_147_483_647;

export function isCrmHolidaySeason(now = Date.now()) {
  return now >= opensAt && now < closesAt;
}

// Web chrome only. Never read or change the user’s chosen light/dark theme.
export function startCrmHolidayTheme(root: HTMLElement) {
  function refresh() {
    const now = Date.now();
    const active = isCrmHolidaySeason(now);
    root.toggleAttribute('data-crm-holiday', active);
    if (now < closesAt) {
      const nextBoundary = active ? closesAt : opensAt;
      window.setTimeout(refresh, Math.min(nextBoundary - now, maxTimeout));
    }
  }
  refresh();
}
