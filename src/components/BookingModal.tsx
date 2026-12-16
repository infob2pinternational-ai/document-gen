import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { Booking, BookingStatus, Lead, Resource } from '../types';
import { SERVICE_SUB_DIVISIONS } from '../types';
import { getKolkataToday } from '../utils/dateUtils';
import { useEquipmentStock, stockMessage, shortage } from '../hooks/useEquipmentStock';
import { officeService } from '../services/officeService';

// The calendar books only these services (the fleet it holds).
const SERVICE_OPTIONS = ['LED Van Advertising', 'LED Wall', 'Lookwalker'];
const SERVICE_LABELS: Record<string, string> = { 'LED Van Advertising': 'LED Van', 'LED Wall': 'LED Wall Rental', 'Lookwalker': 'Lookwalker' };
import { X, Calendar, AlertTriangle, Trash2 } from 'lucide-react';

interface BookingModalProps {
  booking: Booking | null;
  isOpen: boolean;
  onClose: () => void;
  onSaved: (b: Booking) => void;
  onDelete?: (b: Booking) => void;
  prefilledLead?: Lead | null;
  /** Start (and end) date for a new booking, e.g. the day clicked on the calendar. */
  initialDate?: string;
  initialResourceId?: string;
  userEmail: string;
  workspaceResources?: Resource[];
  saveReservation?: typeof import('./CalendarWorkspace').saveCalendarBooking;
}

export const BookingModal: React.FC<BookingModalProps> = ({
  booking,
  isOpen,
  onClose,
  onSaved, onDelete,
  prefilledLead,
  initialDate, initialResourceId,
  workspaceResources, saveReservation,
  userEmail
}) => {
  const [customerName, setCustomerName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [phone, setPhone] = useState('');
  const [serviceRequired, setServiceRequired] = useState<string>(SERVICE_OPTIONS[0]);
  const [vehicleServiceType, setVehicleServiceType] = useState<string>('3 Side LED Van');
  const [isCustomVehicleSpec, setIsCustomVehicleSpec] = useState(false);
  const [resourceId, setResourceId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [quantity, setQuantity] = useState('');
  const [location, setLocation] = useState('');
  const [driverOperator, setDriverOperator] = useState('');
  const [status, setStatus] = useState<BookingStatus>('CONFIRMED');
  const [notes, setNotes] = useState('');
  const [conflictError, setConflictError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const saveInProgressRef = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);

  const resources = workspaceResources ?? officeService.getResources();

  const category = resources.find(r => r.id === resourceId)?.category || serviceRequired;
  const isWall = category === 'LED Wall';
  const needsQuantity = isWall || category === 'Lookwalker';
  const reserves = status === 'TENTATIVE' || status === 'CONFIRMED';
  const amount = Number(quantity);
  const check = useEquipmentStock(isOpen && reserves && needsQuantity ? category : '', startDate, endDate, booking?.id);
  const stock = check.stock;
  const quantityError = needsQuantity && quantity && (!Number.isFinite(amount) || amount <= 0 ||
    (!isWall && !Number.isInteger(amount)) || (isWall && Number(amount.toFixed(2)) !== amount))
    ? (isWall ? 'Enter a positive area with up to two decimal places.' : 'Enter a whole number of Lookwalkers greater than zero.') : '';
  const warning = needsQuantity && reserves && !quantityError ? stockMessage(category, amount, stock) : '';
  useEffect(() => { setConflictError(null); }, [resourceId, quantity, startDate, endDate, status]);

  const groupedResources = useMemo(() => {
    const map = new Map<string, Resource[]>();
    resources.forEach(r => {
      const cat = r.category || 'Other Advertising';
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(r);
    });
    return Array.from(map.entries()).map(([category, items]) => ({ category, items }));
  }, [resources]);

  const resolveResource = (srv: string, spec?: string): Resource | undefined => {
    if (srv === 'LED Van Advertising') {
      if (spec) {
        const found = resources.find(r => r.name.toLowerCase() === spec.toLowerCase());
        if (found) return found;
      }
      return resources.find(r => r.name === '3 Side LED Van') || resources.find(r => r.category.includes('Van'));
    }
    return resources.find(r => r.name.toLowerCase() === srv.toLowerCase() || r.category.toLowerCase() === srv.toLowerCase())
      || resources.find(r => r.name.toLowerCase().includes(srv.toLowerCase()))
      || resources[0];
  };

  useEffect(() => {
    setConflictError(null);
    setQuantity(booking?.equipment_quantity == null ? '' : String(booking.equipment_quantity));
    if (booking) {
      setCustomerName(booking.customer_name);
      setCompanyName(booking.company_name || '');
      setPhone(booking.customer_phone || '');
      setResourceId(booking.resource_id);

      const currentRes = resources.find(r => r.id === booking.resource_id);
      const srv = booking.service_required || currentRes?.category || 'LED Van Advertising';
      setServiceRequired(srv);

      const spec = booking.vehicle_service_type || currentRes?.name || (srv === 'LED Van Advertising' ? '3 Side LED Van' : srv);
      setVehicleServiceType(spec);
      const knownSpecs = SERVICE_SUB_DIVISIONS[srv] || [];
      setIsCustomVehicleSpec(Boolean(spec && knownSpecs.length > 0 && !knownSpecs.includes(spec)));

      setStartDate(booking.start_date);
      setEndDate(booking.end_date);
      setLocation(booking.location);
      setDriverOperator(booking.driver_or_operator || '');
      setStatus(booking.status);
      setNotes(booking.notes || '');
    } else if (prefilledLead) {
      setCustomerName(prefilledLead.customer_name);
      setCompanyName(prefilledLead.company_name || '');
      setPhone(prefilledLead.phone || '');

      const srv = prefilledLead.service_required || 'LED Van Advertising';
      setServiceRequired(srv);
      const spec = prefilledLead.vehicle_service_type || (srv === 'LED Van Advertising' ? '3 Side LED Van' : srv);
      setVehicleServiceType(spec);

      const knownSpecs = SERVICE_SUB_DIVISIONS[srv] || [];
      setIsCustomVehicleSpec(Boolean(spec && knownSpecs.length > 0 && !knownSpecs.includes(spec)));

      const matchedRes = resolveResource(srv, spec) || resources[0];
      setResourceId(matchedRes?.id || '');

      const reqDate = prefilledLead.required_date || getKolkataToday();
      setStartDate(reqDate);

      const days = prefilledLead.number_of_days || 1;
      const d = new Date(reqDate);
      d.setDate(d.getDate() + days - 1);
      setEndDate(d.toISOString().split('T')[0]);

      setLocation(prefilledLead.campaign_location || prefilledLead.location || 'Kerala');
      setDriverOperator('');
      setStatus('CONFIRMED');
      setNotes(prefilledLead.notes || '');
    } else {
      setCustomerName('');
      setCompanyName('');
      setPhone('');
      const selected = resources.find(r => r.id === initialResourceId);
      const defaultSrv = selected?.category || 'LED Van Advertising';
      setServiceRequired(defaultSrv);
      setVehicleServiceType(selected?.name || '3 Side LED Van');
      setIsCustomVehicleSpec(false);
      const defaultRes = selected || resolveResource(defaultSrv, '3 Side LED Van') || resources[0];
      setResourceId(defaultRes?.id || '');

      const today = initialDate || getKolkataToday();
      setStartDate(today);
      setEndDate(today);
      setLocation('Kerala');
      setDriverOperator('');
      setStatus('CONFIRMED');
      setNotes('');
    }
  }, [booking, prefilledLead, isOpen, initialDate, initialResourceId]);

  const handleServiceChange = (newSrv: string) => {
    if (newSrv !== category) setQuantity('');
    setServiceRequired(newSrv);
    let nextSpec = '';
    if (newSrv === 'LED Van Advertising') {
      nextSpec = '3 Side LED Van';
    } else {
      nextSpec = newSrv;
    }
    setVehicleServiceType(nextSpec);
    setIsCustomVehicleSpec(false);
    const matched = resolveResource(newSrv, nextSpec);
    if (matched) {
      setResourceId(matched.id);
    }
  };

  const handleSubDivisionChange = (newSpec: string) => {
    if (newSpec === '__OTHER__') {
      setIsCustomVehicleSpec(true);
      setVehicleServiceType('');
      return;
    }
    setVehicleServiceType(newSpec);
    const matched = resolveResource(serviceRequired, newSpec);
    if (matched) {
      setResourceId(matched.id);
    }
  };

  const handleResourceSelect = (newResId: string) => {
    setResourceId(newResId);
    const selected = resources.find(r => r.id === newResId);
    if (selected) {
      const matchedSrv = SERVICE_OPTIONS.find(s =>
        s.toLowerCase() === selected.category.toLowerCase() ||
        (selected.category.includes('Van') && s === 'LED Van Advertising')
      ) || selected.category;
      if (matchedSrv !== category) setQuantity('');
      setServiceRequired(matchedSrv);
      setVehicleServiceType(selected.name);
      setIsCustomVehicleSpec(false);
    }
  };

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveInProgressRef.current) return;
    setConflictError(null);

    if (!customerName.trim()) {
      alert('Please enter Customer Name.');
      return;
    }
    if (!resourceId) {
      alert('Please select a Resource.');
      return;
    }
    if (!startDate || !endDate) {
      alert('Please select Start Date and End Date.');
      return;
    }
    if (endDate < startDate) {
      alert('End Date cannot be before Start Date.');
      return;
    }

    if (needsQuantity && (!quantity || quantityError)) {
      setConflictError(quantityError || 'Enter the required quantity.');
      return;
    }
    saveInProgressRef.current = true;
    setIsSaving(true);
    try {
      let stock_confirmation: Booking['stock_confirmation'] = null;
      if (needsQuantity && reserves) {
        // Confirm against a fresh read, even when the preview is still loading.
        const latest = await check.refresh();
        if (latest) {
          const message = stockMessage(category, amount, latest);
          if (message) {
            const note = latest.unmeasured ? ' An earlier booking has no quantity, so its full capacity is held.' : '';
            if (!window.confirm(message + note + '\n\nSave this booking despite the shortage?')) return;
            stock_confirmation = {
              category, start: startDate, end: endDate, quantity: amount,
              peak_date: latest.peak_date, short_by: shortage(category,amount,latest)
            };
          }
        }
      }
      const input = {
        stock_confirmation,
        id: booking?.id,
        company_id: booking?.company_id,
        booking_number: booking?.booking_number,
        equipment_quantity: needsQuantity ? amount : null,
        customer_name: customerName.trim(),
        company_name: companyName.trim() || undefined,
        customer_phone: phone.trim() || undefined,
        lead_id: booking?.lead_id || prefilledLead?.id,
        lead_number: booking?.lead_number || prefilledLead?.lead_number,
        service_required: serviceRequired,
        vehicle_service_type: vehicleServiceType.trim() || undefined,
        resource_id: resourceId,
        start_date: startDate,
        end_date: endDate,
        location: location.trim() || 'Kerala',
        driver_or_operator: driverOperator.trim() || undefined,
        status,
        notes: notes.trim() || undefined
      };
      const res = saveReservation
        ? await saveReservation(input, booking?.updated_at)
        : await officeService.saveBooking(input, userEmail);

      if (!res.success) {
        setConflictError(res.error || 'Resource conflict detected.');
        requestAnimationFrame(() => errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        return;
      }

      if (res.booking) {
        onSaved(res.booking);
        onClose();
      }
    } catch (err) {
      console.error('[BookingModal] Save booking failed:', err);
      const message = err instanceof Error ? err.message : String(err);
      setConflictError(message);
      requestAnimationFrame(() => errorRef.current?.scrollIntoView({ block: 'center' }));
    } finally {
      saveInProgressRef.current = false;
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  const modalElement = (
    <div className="modal-overlay" style={{ zIndex: 2000 }}>
      <div className="modal-content animate-fade-in" style={{ maxWidth: '650px', width: '95%', padding: '1.75rem 2rem', margin: 'auto' }}>
        
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem', marginBottom: '1.25rem' }}>
          <h3 style={{ fontSize: '1.2rem', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <Calendar size={18} color="var(--accent-primary)" />
            {booking ? `Edit Booking ${booking.booking_number}` : 'Reserve Resource Booking'}
          </h3>
          <button type="button" aria-label="Close booking" onClick={onClose} className="btn-secondary" style={{ padding: '0.35rem', border: 'none', background: 'transparent' }}>
            <X size={18} />
          </button>
          {booking && onDelete && <button type="button" className="btn-ghost"
            disabled={isSaving} onClick={() => onDelete(booking)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, order: 1, flexBasis: '100%',
              justifyContent: 'flex-start', padding: '0.4rem 0', color: 'var(--accent-danger)' }}>
            <Trash2 size={16} /> Delete booking
          </button>}
        </div>

        {/* Conflict Error Alert */}
        {conflictError && (
          <div role="alert" ref={errorRef} style={{
            background: 'rgba(239, 68, 68, 0.1)',
            border: '2px solid #ef4444',
            borderRadius: 'var(--radius-sm)',
            padding: '0.85rem 1rem',
            color: '#ef4444',
            fontSize: '0.85rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            marginBottom: '1rem'
          }}>
            <AlertTriangle size={20} style={{ flexShrink: 0 }} />
            <div>
              <strong>Booking not saved.</strong> {conflictError}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          
          {/* Service & Equipment Selection (matching CRM Lead Services) */}
          <div style={{
            background: 'var(--bg-card, #f8fafc)',
            border: '1px solid var(--border-color)',
            borderRadius: 'var(--radius-sm, 6px)',
            padding: '0.85rem 1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem'
          }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" htmlFor="bk-service" style={{ fontWeight: 600, fontSize: '0.8125rem' }}>
                  Service Required *
                </label>
                <select
                  id="bk-service"
                  value={serviceRequired}
                  onChange={(e) => handleServiceChange(e.target.value)}
                  style={{ width: '100%', fontSize: '0.85rem' }}
                  required
                >
                  {(SERVICE_OPTIONS.includes(serviceRequired) ? SERVICE_OPTIONS : [...SERVICE_OPTIONS, serviceRequired]).map(srv => (
                    <option key={srv} value={srv}>{SERVICE_LABELS[srv] || srv}</option>
                  ))}
                </select>
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.2rem' }}>
                  <label className="form-label" style={{ fontWeight: 600, fontSize: '0.8125rem', margin: 0 }}>
                    {serviceRequired === 'LED Van Advertising' ? 'Van / Truck Sub-Division' : 'Vehicle / Equipment Spec'}
                  </label>
                  {SERVICE_SUB_DIVISIONS[serviceRequired] && (
                    <button
                      type="button"
                      onClick={() => setIsCustomVehicleSpec(!isCustomVehicleSpec)}
                      style={{ background: 'none', border: 'none', color: '#2563eb', fontSize: '0.6875rem', cursor: 'pointer', padding: 0, textDecoration: 'underline' }}
                    >
                      {isCustomVehicleSpec ? 'Select list' : 'Type custom'}
                    </button>
                  )}
                </div>

                {(!isCustomVehicleSpec && SERVICE_SUB_DIVISIONS[serviceRequired]) ? (
                  <select
                    value={vehicleServiceType}
                    onChange={(e) => handleSubDivisionChange(e.target.value)}
                    style={{ width: '100%', fontSize: '0.85rem' }}
                  >
                    <option value="">-- Select Sub-Division / Unit --</option>
                    {SERVICE_SUB_DIVISIONS[serviceRequired].map(sub => (
                      <option key={sub} value={sub}>{sub}</option>
                    ))}
                    <option value="__OTHER__">+ Type Custom Spec / Size...</option>
                  </select>
                ) : (
                  <input
                    type="text"
                    placeholder={
                      serviceRequired === 'LED Van Advertising'
                        ? "e.g. 3 Side LED Van / Heavy Stage Truck"
                        : serviceRequired === 'Marketing'
                        ? "e.g. Digital Marketing / Social Media / Branding Strategy"
                        : serviceRequired === 'LED Wall'
                        ? "e.g. Screen size / Outdoor Pitch P3 / Setup details"
                        : "e.g. Service specifications / setup details"
                    }
                    value={vehicleServiceType}
                    onChange={(e) => setVehicleServiceType(e.target.value)}
                    style={{ width: '100%', fontSize: '0.85rem' }}
                  />
                )}
              </div>
            </div>

            {/* Fleet / Resource Allocation Slot */}
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" htmlFor="bk-res" style={{ fontWeight: 600, fontSize: '0.8125rem' }}>
                Select Fleet / Equipment Resource *
              </label>
              <select
                id="bk-res"
                value={resourceId}
                onChange={(e) => handleResourceSelect(e.target.value)}
                className="filter-select"
                style={{ width: '100%', fontSize: '0.875rem', padding: '0.45rem' }}
                required
              >
                {groupedResources.map(group => (
                  <optgroup key={group.category} label={group.category}>
                    {group.items.map(r => (
                      <option key={r.id} value={r.id}>
                        {r.name} · ({r.location || 'Kerala Fleet'})
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          </div>

          {/* Dates */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
            <div className="form-group">
              <label className="form-label" htmlFor="bk-start">Start Date *</label>
              <input
                id="bk-start"
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="bk-end">End Date *</label>
              <input
                id="bk-end"
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>

          {needsQuantity && (
            <div className="form-group" style={{padding:'0.9rem',border:'1px solid var(--border-color)',borderRadius:10,background:'var(--bg-canvas)'}}>
              <label htmlFor="bk-quantity" className="form-label">
                {isWall ? 'LED wall area required (sq ft)' : 'Number of Lookwalkers required'} *
              </label>
              <input id="bk-quantity" type="number" required min={isWall ? 0.01 : 1} step={isWall ? 0.01 : 1}
                inputMode={isWall ? 'decimal' : 'numeric'} value={quantity}
                placeholder={isWall ? 'e.g. 120' : 'e.g. 4'}
                aria-describedby="bk-stock" aria-invalid={Boolean(quantityError)}
                onChange={event => setQuantity(event.target.value)} />
              <div id="bk-stock" aria-live="polite" style={{fontSize:'0.82rem',lineHeight:1.5,marginTop:6,color:'var(--text-secondary)'}}>
                {reserves && check.description}
                {stock?.unmeasured && <div>An earlier booking has no quantity. Its full capacity is held until updated.</div>}
                {(quantityError || warning) && <div role="alert" style={{display:'flex',gap:6,alignItems:'center',marginTop:6,fontWeight:700,color:'var(--text-primary)'}}>
                  <AlertTriangle size={17} color="var(--accent-danger)" />{quantityError || warning}
                </div>}
              </div>
            </div>
          )}

          {/* Client Details */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.75rem' }}>
            <div className="form-group">
              <label className="form-label" htmlFor="bk-cust">Customer Name *</label>
              <input
                id="bk-cust"
                type="text"
                required
                placeholder="e.g. Arun Kumar"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="bk-comp">Company Name</label>
              <input
                id="bk-comp"
                type="text"
                placeholder="e.g. Kerala Grand Events"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="bk-phone">Phone / WhatsApp</label>
              <input
                id="bk-phone"
                type="tel"
                placeholder="Customer phone number"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
          </div>

          {/* Location & Driver */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: '0.75rem' }}>
            <div className="form-group">
              <label className="form-label" htmlFor="bk-loc">Campaign Route / Location *</label>
              <input
                id="bk-loc"
                type="text"
                required
                placeholder="e.g. Thrissur Town, Guruvayur"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="bk-driver">Assigned Driver/Crew</label>
              <input
                id="bk-driver"
                type="text"
                placeholder="e.g. Suresh (Driver)"
                value={driverOperator}
                onChange={(e) => setDriverOperator(e.target.value)}
              />
            </div>
          </div>

          {/* Status */}
          <div className="form-group">
            <label className="form-label" htmlFor="bk-status">Booking Status</label>
            <select
              id="bk-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as BookingStatus)}
              className="filter-select"
              style={{ width: '100%' }}
            >
              <option value="CONFIRMED">CONFIRMED (Blocks availability)</option>
              <option value="TENTATIVE">TENTATIVE (Holds calendar slot)</option>
              <option value="COMPLETED">COMPLETED (Job done)</option>
              <option value="CANCELLED">CANCELLED (Releases slot)</option>
            </select>
          </div>

          {/* Notes */}
          <div className="form-group">
            <label className="form-label" htmlFor="bk-notes">Special Instructions & Route Details</label>
            <textarea
              id="bk-notes"
              rows={2}
              placeholder="Sound volume guidelines, generator fuel schedule, branding banner mounting..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          {/* Actions */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
            <button type="button" onClick={onClose} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={isSaving || Boolean(quantityError)} style={{ opacity: isSaving || quantityError ? 0.7 : 1, cursor: isSaving ? 'not-allowed' : 'pointer' }}>
              {isSaving ? 'Saving...' : warning ? 'Review shortage' : booking ? 'Update Booking' : 'Confirm Calendar Reservation'}
            </button>
          </div>

        </form>

      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalElement, document.body);
  }
  return modalElement;
};
