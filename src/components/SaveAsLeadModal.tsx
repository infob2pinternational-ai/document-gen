import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { WhatsAppConversation, Lead, LeadPriority } from '../types';
import { LEAD_SERVICE_OPTIONS, SERVICE_SUB_DIVISIONS } from '../types';
import { UserPlus, X, AlertCircle } from 'lucide-react';
import { leadService } from '../services/leadService';
import { whatsappService } from '../services/whatsappService';

interface SaveAsLeadModalProps {
  isOpen: boolean;
  onClose: () => void;
  conversation: WhatsAppConversation | null;
  userEmail: string;
  companyId?: string;
  onSaved: (lead: Lead) => void;
}

const SERVICE_OPTIONS = LEAD_SERVICE_OPTIONS;
const VAN_TYPES = SERVICE_SUB_DIVISIONS['LED Van Advertising'];

export const SaveAsLeadModal: React.FC<SaveAsLeadModalProps> = ({
  isOpen,
  onClose,
  conversation,
  userEmail,
  companyId,
  onSaved
}) => {
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [serviceRequired, setServiceRequired] = useState(SERVICE_OPTIONS[0].value);
  const [vanType, setVanType] = useState('');
  const [campaignLocation, setCampaignLocation] = useState('');
  const [priority, setPriority] = useState<LeadPriority>('WARM');
  const [notes, setNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saveInProgressRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      saveInProgressRef.current = false;
      setIsSaving(false);
      return;
    }
    if (isOpen && conversation) {
      setCustomerName(conversation.customer_name || '');
      setPhone(conversation.phone || '');
      setCompanyName(conversation.company_name || '');
      setNotes('');
      setServiceRequired(SERVICE_OPTIONS[0].value);
      setVanType('');
      setCampaignLocation('');
      setPriority('WARM');
      setError(null);
    }
    // Prefilled once when the form opens (or another chat is chosen). The chat list refreshes
    // in the background with new copies of the same conversation; that must not wipe what staff typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, conversation?.id]);

  if (!isOpen || !conversation) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveInProgressRef.current) return;

    if (!customerName.trim() || !phone.trim()) {
      setError('Customer name and phone number are required.');
      return;
    }

    if (saveInProgressRef.current) return;
    saveInProgressRef.current = true;
    setIsSaving(true);
    setError(null);

    try {
      const savedLead = await leadService.saveLead({
        customer_name: customerName.trim(),
        phone: phone.trim(),
        whatsapp_number: phone.trim(),
        company_name: companyName.trim() || undefined,
        service_required: serviceRequired,
        vehicle_service_type: serviceRequired === 'LED Van Advertising' && vanType ? vanType : undefined,
        campaign_location: campaignLocation.trim() || undefined,
        location: campaignLocation.trim() || undefined,
        priority,
        notes: notes.trim() || undefined,
        lead_source: 'whatsapp_bulk',
        source_details: 'Saved from WhatsApp Business Workspace',
        status: 'new',
        // The shared inbox stores chats under one company; the lead goes to the
        // profile the user is working in (same rule as Add to Daily Entry).
        company_id: companyId || conversation.company_id || undefined
      }, userEmail || 'Staff');

      await whatsappService.linkLeadToConversation(conversation.id, savedLead);
      onSaved(savedLead);
      onClose();
    } catch (err: any) {
      console.error('[SaveAsLeadModal] Error saving lead:', err);
      setError(err?.message || 'Failed to save lead to CRM. Please try again.');
    } finally {
      saveInProgressRef.current = false;
      setIsSaving(false);
    }
  };

  const modalElement = (
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 2000 }}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '540px', width: '95%', margin: 'auto' }}>
        
        {/* Header */}
        <div className="modal-header">
          <div>
            <h2 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <UserPlus size={18} color="var(--brand-navy)" />
              <span>Save WhatsApp Contact as CRM Lead</span>
            </h2>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: '0.2rem 0 0 0' }}>
              Convert this WhatsApp inquiry into an active CRM lead pipeline entry.
            </p>
          </div>
          <button type="button" onClick={onClose} className="btn-ghost" style={{ padding: '0.35rem' }}>
            <X size={18} />
          </button>
        </div>

        {error && (
          <div style={{
            margin: '0.75rem 1.25rem 0',
            padding: '0.65rem 0.85rem',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: 'var(--radius-sm)',
            color: '#b91c1c',
            fontSize: '0.78rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.4rem'
          }}>
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
            <div>
              <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>Customer Name *</label>
              <input
                type="text"
                required
                placeholder="e.g. Arun Kumar"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                style={{ fontSize: '0.8125rem' }}
              />
            </div>

            <div>
              <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>Phone / WhatsApp *</label>
              <input
                type="tel"
                required
                placeholder="e.g. 9847012345"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                style={{ fontSize: '0.8125rem' }}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
            <div>
              <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>Company / Organization</label>
              <input
                type="text"
                placeholder="e.g. Kerala Grand Events"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                style={{ fontSize: '0.8125rem' }}
              />
            </div>

            <div>
              <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>Campaign Location / Town</label>
              <input
                type="text"
                placeholder="e.g. Thrissur & Kochi"
                value={campaignLocation}
                onChange={(e) => setCampaignLocation(e.target.value)}
                style={{ fontSize: '0.8125rem' }}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: '0.75rem' }}>
            <div>
              <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>Service Required *</label>
              <select
                value={serviceRequired}
                onChange={(e) => setServiceRequired(e.target.value)}
                style={{ fontSize: '0.8125rem' }}
              >
                {SERVICE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
              {serviceRequired === 'LED Van Advertising' && (
                <select
                  aria-label="Van / truck type"
                  value={vanType}
                  onChange={(e) => setVanType(e.target.value)}
                  style={{ fontSize: '0.8125rem', marginTop: '0.4rem' }}
                >
                  <option value="">-- Van / truck type --</option>
                  {VAN_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                </select>
              )}
            </div>

            <div>
              <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as LeadPriority)}
                style={{ fontSize: '0.8125rem' }}
              >
                <option value="HOT">🔥 Hot (Immediate)</option>
                <option value="WARM">⚡ Warm (This Week)</option>
                <option value="COLD">❄️ Cold (Later)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>Initial Inquiry Notes / Chat Context</label>
            <textarea
              rows={3}
              placeholder="e.g. Inquired about LED van booking for 3-day roadshow in December..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              style={{ fontSize: '0.8125rem' }}
            />
          </div>

          {/* Action buttons */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.5rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-color)' }}>
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="btn-secondary"
              style={{ fontSize: '0.8125rem', padding: '0.45rem 0.9rem' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="btn-primary"
              style={{
                fontSize: '0.8125rem',
                padding: '0.45rem 1rem',
                background: '#2563eb',
                borderColor: '#2563eb',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem'
              }}
            >
              <UserPlus size={14} />
              <span>{isSaving ? 'Saving to CRM...' : 'Create CRM Lead'}</span>
            </button>
          </div>

        </form>

      </div>
    </div>
  );

  return createPortal(modalElement, document.body);
};
