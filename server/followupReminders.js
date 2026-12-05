// Follow-up reminders for field staff: which visits are due and what each
// salesperson's notification says. Pure functions, tested without the network.

/** Today's date in India (YYYY-MM-DD). */
export function indiaToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Visits that still need the follow-up: rejected visits are dropped. */
export function dueVisits(visits, today) {
  return (visits || []).filter(v => v && v.follow_up_date === today && v.salesperson_id && v.status !== 'rejected');
}

/** One notification per salesperson, listing their clients for the day. */
export function buildReminders(visits, today) {
  const bySalesperson = new Map();
  for (const v of dueVisits(visits, today)) {
    if (!bySalesperson.has(v.salesperson_id)) bySalesperson.set(v.salesperson_id, []);
    bySalesperson.get(v.salesperson_id).push(v);
  }
  return Array.from(bySalesperson, ([userId, list]) => {
    const names = list.map(v => [v.business_name || 'Client', v.phone].filter(Boolean).join(' · '));
    const shown = names.slice(0, 3).join(', ');
    const more = names.length > 3 ? ` and ${names.length - 3} more` : '';
    return {
      userId,
      count: list.length,
      title: list.length === 1 ? 'Follow-up today' : `Follow-ups today (${list.length})`,
      body: `${shown}${more}. Tap to open your visits.`
    };
  });
}
