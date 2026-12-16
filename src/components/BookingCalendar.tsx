import React, { useState, useEffect } from 'react';
import type { Booking, BookingStatus, Resource } from '../types';
import { officeService } from '../services/officeService';
import { metricsService } from '../services/metricsService';
import { useEquipmentStock } from '../hooks/useEquipmentStock';
import { getKolkataToday } from '../utils/dateUtils';
import { BookingModal } from './BookingModal';
import { canSendBookingConfirmation, sendBookingConfirmation } from '../utils/bookingWhatsApp';
import { 
  Plus, 
  ChevronLeft, 
  ChevronRight, 
  Search, 
  Edit, 
  Trash2,
  MessageCircle,
  CheckCircle,
  Truck,
  Layers,
  Users,
  Calendar
} from 'lucide-react';

// KPI card names for the calendar's three services.
const CATEGORY_LABELS: Record<string, string> = { 'LED Van Advertising': 'LED Van', 'LED Wall': 'LED Wall Rental', 'Lookwalker': 'Lookwalker' };

function equipmentLabel(booking: Booking) {
  const service = booking.service_required || booking.resource_name;
  if (service !== 'LED Wall' && service !== 'Lookwalker') return '';
  if (!booking.equipment_quantity) return 'Quantity needed';
  return service === 'LED Wall' ? `${booking.equipment_quantity} sq ft`
    : `${booking.equipment_quantity} Lookwalker${booking.equipment_quantity === 1 ? '' : 's'}`;
}

interface BookingCalendarProps {
  role?: string;
  workspace?: { bookings: Booking[]; resources: Resource[] };
  onRefresh?: () => void;
  saveReservation?: typeof import('./CalendarWorkspace').saveCalendarBooking;
  userEmail?: string;
  /** Active profile name, used in the WhatsApp confirmation. */
  companyName?: string;
  onOpenLead?: (leadId: string) => void;
}

const STATUS_CONFIG: Record<BookingStatus, { label: string; badgeClass: string; dotClass: string }> = {
  TENTATIVE: { label: 'TENTATIVE', badgeClass: 'badge-warning', dotClass: 'status-dot-warning' },
  CONFIRMED: { label: 'CONFIRMED', badgeClass: 'badge-danger', dotClass: 'status-dot-danger' },
  COMPLETED: { label: 'COMPLETED', badgeClass: 'badge-success', dotClass: 'status-dot-success' },
  CANCELLED: { label: 'CANCELLED', badgeClass: 'badge-neutral', dotClass: 'status-dot-neutral' }
};

export const BookingCalendar: React.FC<BookingCalendarProps> = ({
  workspace, onRefresh, saveReservation,
  userEmail = 'owner@b2p.com',
  companyName = '',
  onOpenLead: _onOpenLead
}) => {
  const [currentDate, setCurrentDate] = useState<Date>(new Date());
  const [selectedResource, setSelectedResource] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  
  const [cachedBookings, setBookings] = useState<Booking[]>([]);
  const [cachedResources, setResources] = useState<Resource[]>([]);
  const bookings = workspace?.bookings ?? cachedBookings;
  const resources = workspace?.resources ?? cachedResources;
  const today = getKolkataToday();
  const wall = useEquipmentStock('LED Wall', today, today, undefined, bookings).stock;
  const walkers = useEquipmentStock('Lookwalker', today, today, undefined, bookings).stock;
  const [modalOpen, setModalOpen] = useState(false);
  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [newResourceId, setNewResourceId] = useState<string>();
  const [newBookingDate, setNewBookingDate] = useState<string | undefined>(undefined);
  // The booking just saved: offers to send the customer a WhatsApp confirmation.
  const [justSaved, setJustSaved] = useState<Booking | null>(null);

  const refreshData = () => {
    if (workspace) { onRefresh?.(); return; }
    setBookings(officeService.getBookings());
    setResources(officeService.getResources());
  };

  useEffect(() => {
    if (workspace) return;
    refreshData();
    const unsub = metricsService.subscribe(refreshData);
    return unsub;
  }, [workspace]);

  const handlePrevMonth = () => {
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1));
  };

  const handleOpenAdd = (date?: string) => {
    setEditingBooking(null);
    setNewResourceId(selectedResource === 'all' ? undefined : selectedResource);
    setNewBookingDate(date);
    setModalOpen(true);
  };

  const handleOpenEdit = (b: Booking) => {
    setEditingBooking(b);
    setModalOpen(true);
  };

  const handleDelete = async (id: string, bNum: string) => {
    if (workspace) return;
    if (window.confirm(`Delete booking ${bNum}? This will release the resource calendar slot.`)) {
      try {
        await officeService.deleteBooking(id);
        refreshData();
      } catch (err: any) {
        alert(err.message || 'Failed to delete booking.');
      }
    }
  };

  // Calendar calculations
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const firstDayIndex = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  // Filtered Bookings
  const filteredBookings = bookings.filter(b => {
    const matchRes = selectedResource === 'all' || b.resource_id === selectedResource;
    const matchStatus = statusFilter === 'all' || b.status === statusFilter;
    const matchSearch = 
      b.customer_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (b.company_name && b.company_name.toLowerCase().includes(searchTerm.toLowerCase())) ||
      b.resource_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      b.booking_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
      b.location.toLowerCase().includes(searchTerm.toLowerCase());

    return matchRes && matchStatus && matchSearch;
  });

  const getBookingsForDay = (dayNum: number) => {
    const dayStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
    return filteredBookings.filter(b => dayStr >= b.start_date && dayStr <= b.end_date);
  };

  const counts = workspace ? {
    total: bookings.length,
    tentative: bookings.filter(b => b.status === 'TENTATIVE').length,
    confirmed: bookings.filter(b => b.status === 'CONFIRMED').length,
    completed: bookings.filter(b => b.status === 'COMPLETED').length,
    cancelled: bookings.filter(b => b.status === 'CANCELLED').length,
    resourceAvailability: Object.keys(CATEGORY_LABELS).map(category => {
      const units = resources.filter(r => r.category === category);
      const activeBookings = units.filter(r => bookings.some(b => b.resource_id === r.id &&
        (b.status === 'CONFIRMED' || b.status === 'TENTATIVE'))).length;
      return {category, totalUnits: units.length, activeBookings, availableUnits: units.length - activeBookings};
    })
  } : metricsService.getBookingCounts();

  return (
    <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      
      {/* Header */}
      <div className="glass-panel" style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '1rem 1.5rem',
        flexWrap: 'wrap',
        gap: '1rem'
      }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <h1 style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.02em' }}>
              Fleet & Resource Booking Calendar
            </h1>
            <span className="badge badge-neutral">
              {filteredBookings.length} Scheduled
            </span>
          </div>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.8125rem', marginTop: '0.2rem' }}>
            {workspace ? 'Counts cover this company only. Shared fleet availability is checked when you save.' : 'Live scheduling and conflict prevention for LED Vans, LED Walls, and Lookwalker crews.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => handleOpenAdd()}
          className="btn-primary"
          style={{ padding: '0.5rem 1rem', fontSize: '0.8125rem' }}
        >
          <Plus size={15} />
          <span>New Reservation</span>
        </button>
      </div>

      {/* Resource Category Availability Strip */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
        gap: '0.75rem'
      }}>
        {counts.resourceAvailability.filter(resCat => CATEGORY_LABELS[resCat.category]).map(resCat => {
          const isVan = resCat.category.includes('Van') || resCat.category.includes('Truck');
          const isWall = resCat.category.includes('Wall');
          const isLookwalker = resCat.category.includes('Lookwalker');
          const inventory = isWall ? wall : isLookwalker ? walkers : undefined;
          const unit = isWall ? 'sq ft' : 'units';
          const caption = isVan ? resCat.activeBookings + '/' + resCat.totalUnits + ' Booked'
            : inventory ? inventory.used + ' ' + unit + ' reserved today' : 'Check dates when reserving';
          const free = isVan ? resCat.availableUnits : inventory?.capacity != null
            ? Number(Math.max(0, inventory.capacity - inventory.used).toFixed(2)) : null;
          const icon = isVan ? <Truck size={16} color="var(--brand-blue)" /> :
                       isWall ? <Layers size={16} color="#0284c7" /> :
                       isLookwalker ? <Users size={16} color="#7c3aed" /> :
                       <Calendar size={16} color="#64748b" />;
          return (
            <div
              key={resCat.category}
              className="glass-panel"
              style={{
                padding: '0.85rem 1.15rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                {icon}
                <div>
                  <span style={{ fontSize: '0.8125rem', fontWeight: 700, display: 'block', color: 'var(--text-primary)' }}>{CATEGORY_LABELS[resCat.category] || resCat.category}</span>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{caption}</span>
                </div>
              </div>
              {free !== null && <span className={`badge ${free > 0 ? 'badge-success' : 'badge-danger'}`}>
                {free} {isVan ? '' : unit} available
              </span>}
            </div>
          );
        })}

      </div>

      {/* Resource Inventory Filter Pills */}
      <div style={{ display: 'flex', gap: '0.35rem', overflowX: 'auto', paddingBottom: '0.2rem' }}>
        <button
          type="button"
          onClick={() => setSelectedResource('all')}
          className={`btn-secondary ${selectedResource === 'all' ? 'active' : ''}`}
          style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem', whiteSpace: 'nowrap' }}
        >
          All Fleet & Services ({resources.length})
        </button>
        {resources.map(res => (
          <button
            key={res.id}
            type="button"
            onClick={() => setSelectedResource(res.id)}
            className={`btn-secondary ${selectedResource === res.id ? 'active' : ''}`}
            style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '0.35rem' }}
          >
            {(res.category.includes('Van') || res.category.includes('Truck')) && <Truck size={12} />}
            {res.category.includes('Wall') && <Layers size={12} />}
            {res.category.includes('Lookwalker') && <Users size={12} />}
            <span>{res.name}</span>
          </button>
        ))}
      </div>

      {/* Calendar Navigation & Status Filter Bar */}
      <div className="glass-panel" style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '0.75rem',
        padding: '0.75rem 1.25rem'
      }}>
        {/* Month Stepper */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <button onClick={handlePrevMonth} className="btn-secondary" style={{ padding: '0.35rem' }}>
            <ChevronLeft size={15} />
          </button>
          <h2 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0, minWidth: '160px', textAlign: 'center', color: 'var(--text-primary)' }}>
            {monthNames[month]} {year}
          </h2>
          <button onClick={handleNextMonth} className="btn-secondary" style={{ padding: '0.35rem' }}>
            <ChevronRight size={15} />
          </button>
          <button onClick={() => setCurrentDate(new Date())} className="btn-secondary" style={{ fontSize: '0.75rem', padding: '0.3rem 0.6rem' }}>
            Today
          </button>
        </div>

        {/* Status Filter */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            style={{ fontSize: '0.78rem', padding: '0.3rem 0.6rem', width: '180px' }}
          >
            <option value="all">All Statuses ({counts.total})</option>
            <option value="TENTATIVE">Tentative ({counts.tentative})</option>
            <option value="CONFIRMED">Confirmed ({counts.confirmed})</option>
            <option value="COMPLETED">Completed ({counts.completed})</option>
            <option value="CANCELLED">Cancelled ({counts.cancelled})</option>
          </select>
        </div>
      </div>

      {/* Month Calendar Grid */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(7, 1fr)',
        gap: '1px',
        background: 'var(--border-color)',
        border: '1px solid var(--border-color)',
        borderRadius: 'var(--radius-md)',
        overflow: 'hidden'
      }}>
        {/* Days of week header */}
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
          <div
            key={d}
            style={{
              background: 'var(--bg-canvas)',
              padding: '0.5rem',
              textAlign: 'center',
              fontWeight: 700,
              fontSize: '0.72rem',
              color: 'var(--text-secondary)',
              textTransform: 'uppercase'
            }}
          >
            {d}
          </div>
        ))}

        {/* Empty cells before month start */}
        {Array.from({ length: firstDayIndex }).map((_, idx) => (
          <div key={`empty-${idx}`} style={{ background: 'var(--bg-card)', minHeight: '95px', opacity: 0.3 }} />
        ))}

        {/* Days in Month */}
        {Array.from({ length: daysInMonth }).map((_, idx) => {
          const dayNum = idx + 1;
          const dayBookings = getBookingsForDay(dayNum);
          const isToday = new Date().toDateString() === new Date(year, month, dayNum).toDateString();

          const dayStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
          return (
            <div
              key={`day-${dayNum}`}
              onClick={() => handleOpenAdd(dayStr)}
              title="Click to add a booking on this date"
              style={{
                cursor: 'pointer',
                background: isToday ? 'color-mix(in srgb, var(--accent-primary) 10%, var(--bg-card))' : 'var(--bg-card)',
                minHeight: '100px',
                padding: '0.4rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.2rem',
                position: 'relative'
              }}
            >
              {/* Day Number Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{
                  fontSize: '0.75rem',
                  fontWeight: isToday ? 800 : 600,
                  color: isToday ? '#ffffff' : 'var(--text-primary)',
                  background: isToday ? 'var(--brand-navy)' : 'transparent',
                  padding: isToday ? '0.05rem 0.35rem' : '0',
                  borderRadius: '3px'
                }}>
                  {dayNum}
                </span>
                {dayBookings.length > 0 && (
                  <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    {dayBookings.length} {dayBookings.length === 1 ? 'job' : 'jobs'}
                  </span>
                )}
              </div>

              {/* Booking Badges */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', overflowY: 'auto', maxHeight: '72px' }}>
                {dayBookings.map(b => {
                  const quantity = equipmentLabel(b);
                  return (
                    <div
                      key={b.id}
                      onClick={(e) => { e.stopPropagation(); handleOpenEdit(b); }}
                      title={`${b.booking_number} · ${b.customer_name}\n${b.resource_name}${quantity ? ' · ' + quantity : ''}\n${b.location} (${b.start_date} to ${b.end_date})`}
                      style={{
                        background: b.status === 'CONFIRMED' ? 'rgba(239,68,68,0.14)' : b.status === 'TENTATIVE' ? 'rgba(245,158,11,0.16)' : 'rgba(22,163,74,0.12)',
                        borderLeft: b.status === 'CONFIRMED' ? '3px solid #dc2626' : b.status === 'TENTATIVE' ? '3px solid #d97706' : '3px solid #16a34a',
                        color: 'var(--text-primary)',
                        padding: '0.15rem 0.3rem',
                        borderRadius: '2px',
                        fontSize: '0.68rem',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      <strong>{quantity || b.resource_name}</strong> · {b.customer_name.split(' ')[0]}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Bookings Data Table */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '0.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
          <h3 style={{ fontSize: '1rem', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
            Scheduled Bookings List ({filteredBookings.length})
          </h3>
          <div style={{ position: 'relative', width: '260px' }}>
            <Search size={14} style={{ position: 'absolute', left: '0.65rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              type="text"
              placeholder="Search reservations..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              style={{ paddingLeft: '2rem', fontSize: '0.8125rem' }}
            />
          </div>
        </div>

        <div className="table-container animate-fade-in">
          <table>
            <thead>
              <tr>
                <th style={{ minWidth: '110px' }}>Booking #</th>
                <th style={{ minWidth: '160px' }}>Customer & Company</th>
                <th style={{ minWidth: '150px' }}>Resource</th>
                <th style={{ minWidth: '100px' }}>Start Date</th>
                <th style={{ minWidth: '100px' }}>End Date</th>
                <th style={{ minWidth: '130px' }}>Location</th>
                <th style={{ minWidth: '120px' }}>Driver/Tech</th>
                <th style={{ minWidth: '110px' }}>Status</th>
                <th style={{ textAlign: 'right', minWidth: '80px' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredBookings.map(b => {
                const meta = STATUS_CONFIG[b.status] || STATUS_CONFIG.CONFIRMED;

                return (
                  <tr key={b.id} onClick={() => handleOpenEdit(b)} style={{ cursor: 'pointer' }}>
                    <td className="mono" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                      {b.booking_number}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{b.customer_name}</div>
                      {b.company_name && <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{b.company_name}</div>}
                    </td>
                    <td style={{ fontSize: '0.8125rem', fontWeight: 500 }}>
                      <div>{b.resource_name}</div>
                      {equipmentLabel(b) && <strong>{equipmentLabel(b)}</strong>}
                      {b.service_required && b.service_required !== b.resource_name && (
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{b.service_required}</div>
                      )}
                    </td>
                    <td className="mono" style={{ fontSize: '0.8125rem' }}>{b.start_date.split('-').reverse().join('/')}</td>
                    <td className="mono" style={{ fontSize: '0.8125rem' }}>{b.end_date.split('-').reverse().join('/')}</td>
                    <td style={{ fontSize: '0.8125rem' }}>{b.location}</td>
                    <td style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{b.driver_or_operator || '—'}</td>
                    <td>
                      <span className={`badge ${meta.badgeClass}`}>
                        {meta.label}
                      </span>
                    </td>
                    <td onClick={(e) => e.stopPropagation()} style={{ textAlign: 'right' }}>
                      <div style={{ display: 'flex', gap: '0.35rem', justifyContent: 'flex-end' }}>
                        {!workspace && canSendBookingConfirmation(b) && (
                          <button onClick={() => sendBookingConfirmation(b, companyName)} className="btn-ghost" style={{ padding: '0.3rem', color: '#16a34a' }} title="Send confirmation on WhatsApp">
                            <MessageCircle size={13} />
                          </button>
                        )}
                        <button onClick={() => handleOpenEdit(b)} className="btn-ghost" style={{ padding: '0.3rem' }} title="Edit">
                          <Edit size={13} />
                        </button>
                        {!workspace && <button onClick={() => handleDelete(b.id, b.booking_number)} className="btn-ghost" style={{ padding: '0.3rem', color: 'var(--accent-danger)' }} title="Delete">
                          <Trash2 size={13} />
                        </button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Saved: offer the WhatsApp confirmation */}
      {justSaved && (
        <div className="modal-overlay" style={{ zIndex: 2050 }} onClick={() => setJustSaved(null)}>
          <div className="modal-content animate-fade-in" role="dialog" aria-label="Booking saved" onClick={e => e.stopPropagation()}
            style={{ maxWidth: '400px', width: '92%', margin: 'auto', padding: '1.5rem', textAlign: 'center' }}>
            <CheckCircle size={36} color="#16a34a" style={{ margin: '0 auto' }} />
            <h3 style={{ margin: '0.6rem 0 0.25rem', fontSize: '1.1rem' }}>Booking {justSaved.booking_number} saved</h3>
            <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              {justSaved.resource_name} · {justSaved.start_date.split('-').reverse().join('/')}
              {justSaved.end_date !== justSaved.start_date ? ` to ${justSaved.end_date.split('-').reverse().join('/')}` : ''}
            </p>
            {canSendBookingConfirmation(justSaved) ? (
              <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'center', marginTop: '1.25rem' }}>
                <button type="button" className="btn-secondary" onClick={() => setJustSaved(null)}>Not now</button>
                <button type="button" className="btn-primary" style={{ background: '#16a34a', borderColor: '#16a34a', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                  onClick={() => { sendBookingConfirmation(justSaved, companyName); setJustSaved(null); }}>
                  <MessageCircle size={15} /> Send confirmation on WhatsApp
                </button>
              </div>
            ) : (
              <>
                <p style={{ margin: '0.9rem 0 0', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  {justSaved.status === 'CONFIRMED' || justSaved.status === 'TENTATIVE'
                    ? 'Add the customer’s phone number to the booking to send a WhatsApp confirmation.'
                    : 'No confirmation is sent for completed or cancelled bookings.'}
                </p>
                <button type="button" className="btn-secondary" style={{ marginTop: '1rem' }} onClick={() => setJustSaved(null)}>Close</button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Booking Modal */}
      {modalOpen && (
        <BookingModal
          booking={editingBooking}
          isOpen={modalOpen}
          onClose={() => setModalOpen(false)}
          workspaceResources={workspace?.resources}
          saveReservation={saveReservation}
          onSaved={(saved) => { refreshData(); if (!workspace) setJustSaved(saved); }}
          initialResourceId={editingBooking ? undefined : newResourceId}
          initialDate={editingBooking ? undefined : newBookingDate}
          userEmail={userEmail}
        />
      )}

    </div>
  );
};
