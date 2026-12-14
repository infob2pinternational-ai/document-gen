const rupees = value => '₹' + Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const dateLabel = day => day ? new Date(day + 'T00:00:00+05:30').toLocaleDateString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata'
}) : 'No visits recorded';

// Keep CRM notes on one line and avoid forwarding contact numbers or links.
const clean = value => String(value || '').replace(/https?:\/\/\S+|\S+@\S+|\+?\d[\d ()-]{7,}\d/gi, '…')
  .replace(/[*_`~\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);

export function formatOwnerEveningReport({ day, arun, shiva, whatsapp: wa }) {
  const attention = [];
  const lines = ['📊 *B2P INTERNATIONAL • DAILY REPORT*', dateLabel(day) + ' · 8 PM IST'];
  if (arun) {
    lines.push('', '*ARUN DAS • FIELD SALES*',
      'Visits today — ' + arun.today + '  |  Total visits — ' + arun.total,
      'Approved — ' + arun.approved + '  |  Pending approval — ' + arun.pending,
      'Visits with past follow-up dates — ' + arun.earlier,
      'Last visit — ' + dateLabel(arun.last));
    if (!arun.today && !arun.actions) attention.push('Arun — No field visit activity recorded today.');
    else if (!arun.today) attention.push('Arun — No new visits today.');
  } else attention.push('Arun — Active sales account unavailable.');
  if (shiva) {
    lines.push('', '*SHIVA • TELECALLING*',
      'Daily Entries — ' + shiva.entries + '  |  Interested / Details Shared — ' + shiva.interested,
      'Connected — ' + shiva.connected + '  |  New leads assigned — ' + shiva.leads,
      'Assigned follow-ups completed — ' + shiva.completed + '  |  Overdue — ' + shiva.overdue,
      'Quotations created — ' + shiva.quotes + ' (' + rupees(shiva.quoteValue) + ')',
      'Invoices created — ' + shiva.invoices + ' (' + rupees(shiva.invoiceValue) + ')',
      'Documents sent on WhatsApp — ' + shiva.sent);
    const updates = shiva.updates.map(([customer, note]) => clean(customer) + ' — ' + clean(note));
    if (shiva.unsent) updates.push(clean(shiva.unsent[0]) + ' — ' + rupees(shiva.unsent[1]) + ' quotation approved. No WhatsApp send recorded.');
    if (updates.length) lines.push('', '*Important customer updates*', ...updates.map(item => '• ' + item));
    if (shiva.overdue) attention.push('Shiva — ' + shiva.overdue + ' overdue follow-ups.');
    if (shiva.review) attention.push('Shiva — Check ' + shiva.review + ' interested entries with callback or failed-call notes.');
  } else attention.push('Shiva — Active telecalling account unavailable.');
  lines.push('', '*WHATSAPP • SHARED INBOX*',
    'Incoming messages — ' + wa.messages + '  |  Chats today — ' + wa.chats,
    'Matching Daily Entries today — ' + wa.entered,
    'Chats active today still pending — ' + wa.activePending + ' (' + wa.activeRead + ' read)',
    '*Entry Pending — ' + wa.pending + ' total*  |  Over 24 hours — ' + wa.old);
  if (wa.read) attention.push('WhatsApp — ' + wa.read + ' read chats still need an entry.');
  if (attention.length) lines.push('', '*OWNER ATTENTION*', ...attention.map(item => '• ' + item));
  lines.push('', '_B2P ONE CRM • Daily Management Report_');
  const text = lines.join('\n');
  if (text.length > 3500 || /undefined|NaN/.test(text)) throw new Error('Invalid report');
  return text;
}
