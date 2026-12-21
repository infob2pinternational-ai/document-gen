import { canEditDocument } from './utils/documentAccess';
import { useAppRole } from './hooks/useAppRole';
import React, { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { useCrmRefresh } from './hooks/useCrmRefresh';
import type { CompanyProfile, Document, Customer, Service, AppTheme } from './types';
import { dbService, isSupabaseConfigured, supabase, SQL_SCHEMA } from './services/db';
import { startBrowserWorker, stopBrowserWorker, getQueueStatusForCompany, type SyncQueueRow } from './services/sheetsSyncQueue';
import { Sidebar } from './components/Sidebar';
import { isAdditionalEmailUser } from '../shared/emailAccess.js';
import { isAdditionalFollowupReviewer } from '../shared/followupReviewAccess.js';
import { AuthPanel } from './components/AuthPanel';
import { offlineFieldSalesIdentity, shouldShowFieldSales } from './components/fieldsales/fieldSalesGate';
import { NotificationCenter } from './components/NotificationCenter';
import { AccessRestricted } from './components/finance/AccessRestricted';
import type { UserRole, TelecallingEntry } from './types';
import { ThemeSelectorModal } from './components/ThemeSelectorModal';
import { financeService } from './services/financeService';
import { leadService } from './services/leadService';
import { hydrateCrmFromCloud, officeService } from './services/officeService';
import { loadActiveCompanyData } from './services/startupLoad';
import { whatsappService } from './services/whatsappService';
import { Building, Menu, Moon, Sun, Download, Cloud, Search, Bell, CheckCircle, X, Zap, Coffee, Sparkles, MessageCircle } from 'lucide-react';

// Pages load only when opened, so a reload downloads the first screen instead of the whole CRM.
const Dashboard = lazy(() => import('./components/Dashboard').then(m => ({ default: m.Dashboard })));
const Documents = lazy(() => import('./components/Documents').then(m => ({ default: m.Documents })));
const GoogleSyncDashboard = lazy(() => import('./components/GoogleSyncDashboard').then(m => ({ default: m.GoogleSyncDashboard })));
const Customers = lazy(() => import('./components/Customers').then(m => ({ default: m.Customers })));
const Services = lazy(() => import('./components/Services').then(m => ({ default: m.Services })));
const Settings = lazy(() => import('./components/Settings').then(m => ({ default: m.Settings })));
const ExistingDocumentEditor = lazy(() => import('./components/ExistingDocumentEditor').then(m => ({ default: m.ExistingDocumentEditor })));
const DocumentEditor = lazy(() => import('./components/DocumentEditor').then(m => ({ default: m.DocumentEditor })));
const DocumentPreview = lazy(() => import('./components/DocumentPreview').then(m => ({ default: m.DocumentPreview })));
const FieldSalesApp = lazy(() => import('./components/fieldsales/FieldSalesApp').then(m => ({ default: m.FieldSalesApp })));
const FieldVisitReview = lazy(() => import('./components/fieldsales/FieldVisitReview').then(m => ({ default: m.FieldVisitReview })));
const ComparisonEditor = lazy(() => import('./components/comparison/ComparisonEditor').then(m => ({ default: m.ComparisonEditor })));
const ComparisonPreview = lazy(() => import('./components/comparison/ComparisonPreview').then(m => ({ default: m.ComparisonPreview })));
const Leads = lazy(() => import('./components/Leads').then(m => ({ default: m.Leads })));
const LeadDetailModal = lazy(() => import('./components/LeadDetailModal').then(m => ({ default: m.LeadDetailModal })));
const OwnerDashboard = lazy(() => import('./components/OwnerDashboard').then(m => ({ default: m.OwnerDashboard })));
const CalendarWorkspace = lazy(() => import('./components/CalendarWorkspace').then(m => ({default: m.CalendarWorkspace})));
const FleetManagement = lazy(() => import('./components/FleetManagement'));
const BookingCalendar = lazy(() => import('./components/BookingCalendar').then(m => ({ default: m.BookingCalendar })));
const FollowUps = lazy(() => import('./components/FollowUps').then(m => ({ default: m.FollowUps })));
const MyDay = lazy(() => import('./components/MyDay').then(m => ({ default: m.MyDay })));
const DayStartPopup = lazy(() => import('./components/MyDay').then(m => ({ default: m.DayStartPopup })));
const WhatsAppInbox = lazy(() => import('./components/WhatsAppInbox').then(m => ({ default: m.WhatsAppInbox })));
const Reports = lazy(() => import('./components/Reports').then(m => ({ default: m.Reports })));
const GlobalSearchModal = lazy(() => import('./components/GlobalSearchModal').then(m => ({ default: m.GlobalSearchModal })));
const AccountsDashboard = lazy(() => import('./components/finance/AccountsDashboard').then(m => ({ default: m.AccountsDashboard })));
const JournalEntries = lazy(() => import('./components/finance/JournalEntries').then(m => ({ default: m.JournalEntries })));
const ChartOfAccounts = lazy(() => import('./components/finance/ChartOfAccounts').then(m => ({ default: m.ChartOfAccounts })));
const BankingReconciliation = lazy(() => import('./components/finance/BankingReconciliation').then(m => ({ default: m.BankingReconciliation })));
const SalesReceivables = lazy(() => import('./components/finance/SalesReceivables').then(m => ({ default: m.SalesReceivables })));
const Expenses = lazy(() => import('./components/finance/Expenses').then(m => ({ default: m.Expenses })));
const Suppliers = lazy(() => import('./components/finance/Suppliers').then(m => ({ default: m.Suppliers })));
const Purchases = lazy(() => import('./components/finance/Purchases').then(m => ({ default: m.Purchases })));
const GSTComplianceCenter = lazy(() => import('./components/finance/GSTComplianceCenter').then(m => ({ default: m.GSTComplianceCenter })));
const ProfitAndLoss = lazy(() => import('./components/finance/ProfitAndLoss').then(m => ({ default: m.ProfitAndLoss })));
const FinancialReports = lazy(() => import('./components/finance/FinancialReports').then(m => ({ default: m.FinancialReports })));
const TelecallingDailyEntry = lazy(() => import('./components/telecalling/TelecallingDailyEntry').then(m => ({ default: m.TelecallingDailyEntry })));
const TelecallingDailyReport = lazy(() => import('./components/telecalling/TelecallingDailyReport').then(m => ({ default: m.TelecallingDailyReport })));
const TelecallingWeeklyReport = lazy(() => import('./components/telecalling/TelecallingWeeklyReport').then(m => ({ default: m.TelecallingWeeklyReport })));
const EmailWorkspace = lazy(() => import('./components/email/EmailWorkspace'));
import { getRecoverableDrafts, deleteDraft, type DraftSummary } from './utils/drafts';

const playNotificationSound = () => {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    // First chime note
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    gain1.gain.setValueAtTime(0.08, ctx.currentTime);
    gain1.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start();
    osc1.stop(ctx.currentTime + 0.4);

    // Second chime note (slightly delayed)
    setTimeout(() => {
      try {
        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(880, ctx.currentTime); // A5
        gain2.gain.setValueAtTime(0.08, ctx.currentTime);
        gain2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
        osc2.connect(gain2);
        gain2.connect(ctx.destination);
        osc2.start();
        osc2.stop(ctx.currentTime + 0.6);
      } catch (e) {}
    }, 120);
  } catch (err) {
    // Autoplay policy or device audio unsupported - fail silently
  }
};

export function PageLoading() {
  return (
    <div role="status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', minHeight: '40vh', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
      <span className="animate-spin" style={{ width: 16, height: 16, border: '2px solid var(--border-color)', borderTopColor: 'var(--accent-primary)', borderRadius: '50%', display: 'inline-block' }} />
      Loading…
    </div>
  );
}

function App() {
  // Opens on the Dashboard; the day's work is shown once a day in the My Day popup.
  const [currentTab, setCurrentTab] = useState<string>('dashboard');
  const [theme, setTheme] = useState<AppTheme>('dark-obsidian');
  const [themeModalOpen, setThemeModalOpen] = useState(false);

  // Profiles & Loading States
  const [profiles, setProfiles] = useState<CompanyProfile[]>([]);
  const [activeProfile, setActiveProfile] = useState<CompanyProfile | null>(null);

  // A company profile without a GSTIN is not GST-registered: finance hides
  // its GST screens, columns and fields while that company is active.
  useEffect(() => {
    financeService.setGstRegistered(activeProfile ? !!activeProfile.gstin?.trim() : true);
  }, [activeProfile?.id, activeProfile?.gstin]);
  const [profilesLoading, setProfilesLoading] = useState(true);
  const hasLoadedInitialProfilesRef = React.useRef(false);

  // Data States (Preloaded to prevent tab switching lag)
  const [documents, setDocuments] = useState<Document[]>([]);
  const documentsRef = React.useRef<Document[]>([]);
  useEffect(() => {
    documentsRef.current = documents;
  }, [documents]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [syncQueue, setSyncQueue] = useState<SyncQueueRow[]>([]);

  // Sub-views
  const [editorOpen, setEditorOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [documentToEdit, setDocumentToEdit] = useState<Document | null>(null);
  const [comparisonEditorActive, setComparisonEditorActive] = useState(false);
  const [documentToPreview, setDocumentToPreview] = useState<Document | null>(null);
  const [recoverableDrafts, setRecoverableDrafts] = useState<DraftSummary[]>([]);
  const [draftToRestore, setDraftToRestore] = useState<any>(null);
  const [callAgainEntry, setCallAgainEntry] = useState<TelecallingEntry | null>(null);

  // Modals
  const [showAddProfileModal, setShowAddProfileModal] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileCurrency, setNewProfileCurrency] = useState('INR');

  // Supabase Auth States
  const [sessionUser, setUser] = useState<any>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showPasswordResetModal, setShowPasswordResetModal] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'info' | 'success' | 'whatsapp'; title?: string; actionTab?: string; targetId?: string } | null>(null);
  const [selectedWhatsAppConvId, setSelectedWhatsAppConvId] = useState<string | null>(null);

  // Public View States
  const [publicViewDocId, setPublicViewDocId] = useState<string | null>(null);
  const [publicViewDoc, setPublicViewDoc] = useState<Document | null>(null);
  const [publicViewData, setPublicViewData] = useState<Awaited<ReturnType<typeof dbService.getPublicDocument>>>(null);
  const [publicViewLoading, setPublicViewLoading] = useState(false);
  const [publicViewError, setPublicViewError] = useState('');

  const verifiedAccess = useAppRole(sessionUser?.id);
  // Do not mount office data loaders, reminders or background sync for calendar editors.
  const user = verifiedAccess.verified ? sessionUser : null;
  const isOwner = verifiedAccess.role === 'owner';
  const canUseEmail = isOwner || verifiedAccess.role === 'admin' || (verifiedAccess.verified && isAdditionalEmailUser(user?.email));
  const isItAdmin = verifiedAccess.role === 'admin';
  // A staff account may also review field visits if the database lists it as a reviewer.
  // The database enforces this on every read and action; this only decides whether to show the screen.
  const [isFieldVisitReviewer, setIsFieldVisitReviewer] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setIsFieldVisitReviewer(false);
    if (!supabase || !user?.id || verifiedAccess.role !== 'staff') return;
    supabase.rpc('can_review_field_visits').then(
      ({ data, error }: { data: unknown; error: unknown }) => { if (!cancelled) setIsFieldVisitReviewer(!error && data === true); },
      () => {}
    );
    return () => { cancelled = true; };
  }, [user?.id, verifiedAccess.role]);
  const canReviewFieldVisits = isOwner || isItAdmin || isFieldVisitReviewer;
  const [devSimulatedRole, setDevSimulatedRole] = useState<UserRole>('telecaller');
  const authRole: UserRole = isOwner ? 'owner' : isItAdmin ? 'admin' : 'telecaller';
  const simulatedRole: UserRole = import.meta.env.DEV && !isSupabaseConfigured() ? devSimulatedRole : authRole;
  const currentUserEmail = user?.email || `${simulatedRole}@b2p.com`;
  const canUseMyDay = !isOwner && !isItAdmin && simulatedRole !== 'owner' && simulatedRole !== 'admin';
  useEffect(() => {
    if (!canUseMyDay && currentTab === 'my-day') setCurrentTab('dashboard');
  }, [canUseMyDay, currentTab]);
  const hasFinanceAccess = simulatedRole === 'owner' || simulatedRole === 'admin' || simulatedRole === 'accounts' || isItAdmin || isOwner;
  const crmRefreshError = useCrmRefresh(user?.id, activeProfile?.id,
    isSupabaseConfigured() && !publicViewDocId);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalLeadDetailId, setGlobalLeadDetailId] = useState<string | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);



  // Global Ctrl+K Shortcut for Search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        setGlobalSearchOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Saturday 5:00 PM Backup Reminder State & Checks
  const [showSaturdayBackupReminder, setShowSaturdayBackupReminder] = useState(false);

  const checkSaturdayBackupReminder = () => {
    const now = new Date();
    const day = now.getDay(); // 0 = Sun, 6 = Sat
    const hours = now.getHours();

    if (day === 6 && hours >= 17) {
      const todayDateStr = now.toISOString().split('T')[0];
      const dismissedDate = localStorage.getItem('docgen_saturday_backup_dismissed_date');
      if (dismissedDate !== todayDateStr) {
        setShowSaturdayBackupReminder(true);

        // Dispatch browser system notification if permitted
        if ('Notification' in window && Notification.permission === 'granted') {
          const lastNotifDate = localStorage.getItem('docgen_saturday_notif_date');
          if (lastNotifDate !== todayDateStr) {
            try {
              new Notification('B2P Portal - Saturday Backup Reminder', {
                body: "It's Saturday 5:00 PM! Please download your weekly document backup (.zip) to protect all records.",
                icon: '/billing/logo_b2p.png'
              });
              localStorage.setItem('docgen_saturday_notif_date', todayDateStr);
            } catch (e) {}
          }
        }
      }
    } else {
      setShowSaturdayBackupReminder(false);
    }
  };

  useEffect(() => {
    checkSaturdayBackupReminder();
    const interval = setInterval(checkSaturdayBackupReminder, 30000); // Re-check every 30 seconds
    return () => clearInterval(interval);
  }, []);

  const handleDismissSaturdayReminder = () => {
    const now = new Date();
    const todayDateStr = now.toISOString().split('T')[0];
    localStorage.setItem('docgen_saturday_backup_dismissed_date', todayDateStr);
    setShowSaturdayBackupReminder(false);
  };

  // Initialize Theme
  useEffect(() => {
    const saved = localStorage.getItem('docgen_theme');
    let initialTheme: AppTheme = 'dark-obsidian';
    if (saved === 'light') initialTheme = 'light';
    else if (saved === 'dark' || saved === 'dark-obsidian') initialTheme = 'dark-obsidian';
    else if (saved === 'dark-amoled') initialTheme = 'dark-amoled';
    else if (saved === 'dark-mocha') initialTheme = 'dark-mocha';
    else if (saved === 'dark-slate') initialTheme = 'dark-slate';
    setTheme(initialTheme);
    document.documentElement.setAttribute('data-theme', initialTheme);
  }, []);

  // Google Sheets sync worker (Phase B2) - starts on app load, resumes
  // immediately on the browser's 'online' event, and runs on a periodic
  // interval in between. No-ops entirely in offline/local mode (no
  // Supabase configured), since the sync queue lives in Postgres.
  useEffect(() => {
    if (!isSupabaseConfigured() || !user) return;
    startBrowserWorker();
    return () => stopBrowserWorker();
  }, [user?.id]);

  // Detect Public Share URL Parameter or Path Routing
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const viewIdParam = params.get('view');
    const path = window.location.pathname;

    let viewId: string | null = viewIdParam;
    let docNumber: string | null = null;

    if (path.startsWith('/doc/') || path.startsWith('/view/')) {
      const parts = path.split('/');
      const key = parts[2] ? decodeURIComponent(parts[2]) : null;
      // /doc/<uuid> (older links) or /doc/<document number> (share_slug).
      if (key && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) docNumber = key;
      else viewId = key;
    } else if (path.startsWith('/q/')) {
      const parts = path.split('/');
      docNumber = parts[2] || null;
    }

    // Handle /#doc=<uuid> hash-fragment links generated by
    // DocumentEditor and ComparisonEditor's WhatsApp/clipboard
    // share flows. These were being generated but never consumed
    // (location.hash was never read) — fixing that here.
    if (!viewId && !docNumber && window.location.hash) {
      const hashMatch = window.location.hash.match(/^#doc=(.+)$/);
      if (hashMatch) {
        viewId = hashMatch[1];
      }
    }

    if (viewId) {
      if (import.meta.env.DEV) console.log('App: Public view detected for ID:', viewId);
      setPublicViewDocId(viewId);
      setPublicViewLoading(true);
      // Uses the get_public_document RPC (Phase 1 of the RLS hardening
      // work) instead of a direct table query - returns only the
      // whitelisted fields the public preview renders.
      dbService.getPublicDocument({ id: viewId }).then((res) => {
        if (res) {
          if (import.meta.env.DEV) console.log('App: Public view document loaded successfully by ID:', res.document);
          setPublicViewDoc(res.document);
          setPublicViewData(res);
        } else {
          if (import.meta.env.DEV) console.log('App: Public view document not found');
        }
        setPublicViewLoading(false);
      }).catch((err) => {
        console.error('App: Error loading public view document by ID:', err);
        setPublicViewError('Could not load the document. Check your connection and retry.');
        setPublicViewLoading(false);
      });
    } else if (docNumber) {
      if (import.meta.env.DEV) console.log('App: Public view detected for Document Number:', docNumber);
      setPublicViewDocId('number-link');
      setPublicViewLoading(true);
      // Uses the get_public_document RPC, same as the ID-based lookup
      // above - closes the last remaining anonymous full-table read
      // (the old getDocumentByNumber fetched every document row and
      // filtered client-side).
      dbService.getPublicDocument({ documentNumber: docNumber }).then((res) => {
        if (res) {
          if (import.meta.env.DEV) console.log('App: Public view document loaded successfully by Number:', res.document);
          setPublicViewDocId(res.document.id);
          setPublicViewDoc(res.document);
          setPublicViewData(res);
        } else {
          if (import.meta.env.DEV) console.log('App: Public view document not found by Number');
        }
        setPublicViewLoading(false);
      }).catch((err) => {
        console.error('App: Error loading public view document by number:', err);
        setPublicViewError('Could not load the document. Check your connection and retry.');
        setPublicViewLoading(false);
      });
    }
  }, []);

  const handleSelectTheme = (newTheme: AppTheme) => {
    setTheme(newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
    localStorage.setItem('docgen_theme', newTheme);
  };

  const toggleTheme = () => {
    setThemeModalOpen(true);
  };

  // Initialize Supabase User Session
  useEffect(() => {
    if (!isSupabaseConfigured()) return;

    // Read cached user
    const cached = localStorage.getItem('supabase_user');
    if (cached) {
      try {
        setUser(JSON.parse(cached));
      } catch (err) {
        console.warn('[App] Corrupt cached user session, removing:', err);
        localStorage.removeItem('supabase_user');
      }
    }
    leadService.invalidateActivityContext();
    const invalidateActivityStorage = (event: StorageEvent) => {
      if (event.key === 'supabase_user' || event.key === null) leadService.invalidateActivityContext();
    };
    window.addEventListener('storage', invalidateActivityStorage);

    // Listener
    const { data: { subscription } } = supabase!.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setShowPasswordResetModal(true);
      }
      if (session?.user) {
        localStorage.setItem('supabase_user', JSON.stringify(session.user));
        leadService.invalidateActivityContext();
        setUser((prevUser: any) => {
          if (
            prevUser &&
            prevUser.id === session.user.id &&
            prevUser.email === session.user.email &&
            JSON.stringify(prevUser.user_metadata) === JSON.stringify(session.user.user_metadata)
          ) {
            return prevUser;
          }
          return session.user;
        });
      } else {
        localStorage.removeItem('supabase_user');
        leadService.invalidateActivityContext();
        setUser(null);
      }
    });

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('storage', invalidateActivityStorage);
    };
  }, []);

  const handleLogout = async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    localStorage.removeItem('supabase_user');
    localStorage.removeItem('docgen_active_profile_id');
    setUser(null);
    setProfiles([]);
    setActiveProfile(null);
    setDocuments([]);
    setCustomers([]);
    setServices([]);
    financeService.setActiveCompany(null);
    leadService.setActiveCompany(null);
  };

  // Auto-expire inactive cloud sessions: if a logged-in user leaves the
  // tab idle for 30 minutes, sign them out so a shared/unattended device
  // doesn't leave a company's billing data open indefinitely. Local
  // (non-cloud) sandbox usage is unaffected.
  useEffect(() => {
    if (!sessionUser) return;
    const IDLE_LIMIT_MS = 30 * 60 * 1000;
    let idleTimer: ReturnType<typeof setTimeout>;

    const resetIdleTimer = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        handleLogout();
      }, IDLE_LIMIT_MS);
    };

    const activityEvents = ['mousedown', 'keydown', 'touchstart', 'scroll'];
    activityEvents.forEach(evt => window.addEventListener(evt, resetIdleTimer));
    resetIdleTimer();

    return () => {
      clearTimeout(idleTimer);
      activityEvents.forEach(evt => window.removeEventListener(evt, resetIdleTimer));
    };
  }, [sessionUser]);

  // Real-time listener for document approvals and state sync
  useEffect(() => {
    if (!supabase || !activeProfile || !user) return;

    const channelName = `company-alerts-${activeProfile.id}`;
    console.log(`[Realtime] Subscription created for channel: ${channelName}`);
    let isInitialConnection = true;

    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: '*', // Listen to INSERT, UPDATE, DELETE
          schema: 'public',
          table: 'documents'
        },
        (payload) => {
          const newDoc = payload.new as any;
          const oldDoc = payload.old as any;
          const targetDoc = newDoc || oldDoc;
          // Any document change (ours or another user's) makes the finance
          // screens' shared copy of the documents list out of date.
          dbService.invalidateDocumentsCache();

          if (!targetDoc || targetDoc.company_id !== activeProfile.id) {
            // Event is for a different company profile, ignore
            return;
          }

          // An invoice approved, edited or rejected changes what belongs in the books.
          if (targetDoc.document_type === 'invoice' || targetDoc.document_type === 'non_tax_invoice') {
            financeService.scheduleInvoiceSync();
          }

          if (payload.eventType === 'INSERT') {
            console.log('[Realtime] INSERT event');
          } else if (payload.eventType === 'UPDATE') {
            console.log('[Realtime] UPDATE event');
          } else if (payload.eventType === 'DELETE') {
            console.log('[Realtime] DELETE event');
          }

          // Merge the changed row directly into local state using the
          // payload Postgres already sent us (payload.new / payload.old),
          // instead of re-fetching the whole documents list from the DB.
          // This removes a duplicate network request that used to run on
          // every event, including on the client's own save - where the
          // action that caused this event (e.g. onRefreshDocs) already
          // did a full, authoritative getDocuments() fetch a moment
          // earlier. getDocuments() is a plain `select('*')` with no
          // transformation, so the raw row shape here matches it exactly;
          // sorting is reproduced manually to match getDocuments()'s
          // `.order('date', desc).order('created_at', desc)`.
          setDocuments(prevDocs => {
            let updated: Document[];
            if (payload.eventType === 'DELETE') {
              updated = prevDocs.filter(d => d.id !== targetDoc.id);
            } else {
              const idx = prevDocs.findIndex(d => d.id === newDoc.id);
              if (idx >= 0) {
                updated = [...prevDocs];
                updated[idx] = newDoc;
              } else {
                updated = [...prevDocs, newDoc];
              }
            }
            updated.sort((a, b) => {
              const dateCompare = (b.date || '').localeCompare(a.date || '');
              if (dateCompare !== 0) return dateCompare;
              return ((b as any).created_at || '').localeCompare((a as any).created_at || '');
            });
            return updated;
          });
          console.log('[Realtime] Documents updated locally from payload (no re-fetch)');

          if (!newDoc) return; // For DELETE event, newDoc is null

          // Get the previous version of this document from our current React state
          const prevDoc = documentsRef.current.find(d => d.id === newDoc.id);
          const prevStatus = prevDoc ? prevDoc.status : (oldDoc ? oldDoc.status : undefined);

          // 1. Alert for approval request
          const isNewPending = payload.eventType === 'INSERT' && newDoc.status === 'pending_approval';
          const isUpdatedPending = payload.eventType === 'UPDATE' &&
                                   newDoc.status === 'pending_approval' &&
                                   prevStatus !== 'pending_approval';

          if (isNewPending || isUpdatedPending) {
            const allowedToApprove = isOwner;

            if (allowedToApprove) {
              console.log('[Realtime] Notification triggered');
              playNotificationSound();
              setToast({
                message: `Document ${newDoc.document_number} ${isUpdatedPending ? 'amended and ' : ''}needs approval.`,
                type: 'info'
              });
            }
          }

          // 2. Alert for document approval
          const isApproved = payload.eventType === 'UPDATE' &&
                             newDoc.status === 'approved' &&
                             prevStatus !== 'approved';

          if (isApproved) {
            console.log('[Realtime] Approval notification triggered');
            playNotificationSound();
            const docTypeStr = newDoc.document_type === 'quotation' ? 'Quotation' :
                               newDoc.document_type === 'invoice' ? 'Invoice' :
                               newDoc.document_type === 'work_order' ? 'Work Order' :
                               newDoc.document_type === 'proforma_invoice' ? 'Proforma Invoice' : 'Document';
            setToast({
              message: `${docTypeStr} ${newDoc.document_number} approved.`,
              type: 'success'
            });
          }

          // 3. Alert for document rejection
          const isRejected = payload.eventType === 'UPDATE' &&
                             newDoc.status === 'rejected' &&
                             prevStatus !== 'rejected';

          if (isRejected) {
            console.log('[Realtime] Rejection notification triggered');
            playNotificationSound();
            const docTypeStr = newDoc.document_type === 'quotation' ? 'Quotation' :
                               newDoc.document_type === 'invoice' ? 'Invoice' :
                               newDoc.document_type === 'work_order' ? 'Work Order' :
                               newDoc.document_type === 'proforma_invoice' ? 'Proforma Invoice' : 'Document';
            setToast({
              message: `${docTypeStr} ${newDoc.document_number} rejected.`,
              type: 'info'
            });
          }
        }
      )
      .subscribe((status, err) => {
        console.log(`[Realtime] Channel status: ${status}`);
        if (err) {
          console.error('[Realtime] WebSocket error:', err);
        }

        if (status === 'SUBSCRIBED') {
          if (isInitialConnection) {
            console.log('[Realtime] Subscription connected');
            isInitialConnection = false;
          } else {
            console.log('[Realtime] Reconnect attempt');
            console.log('[Realtime] Subscription connected');
          }
        } else if (status === 'CLOSED') {
          console.log('[Realtime] Subscription disconnected');
        }
      });

    return () => {
      supabase?.removeChannel(channel);
      console.log('[Realtime] Subscription disconnected');
    };
  }, [supabase, activeProfile?.id, user?.id, isOwner]);

  // Realtime sync for google_sync_queue and google_sync_log (Phase B4) -
  // same merge-not-refetch pattern as the documents subscription above:
  // apply the event payload directly to local state instead of
  // re-querying, since Postgres already sent the full row.
  useEffect(() => {
    if (!supabase || !activeProfile?.id || !user) return;

    const channel = supabase
      .channel(`sync-queue-${activeProfile.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'google_sync_queue' },
        (payload) => {
          const newRow = payload.new as any;
          const oldRow = payload.old as any;
          const target = newRow || oldRow;
          if (!target || target.company_id !== activeProfile.id) return;

          setSyncQueue(prev => {
            if (payload.eventType === 'DELETE') {
              return prev.filter(r => r.id !== target.id);
            }
            const idx = prev.findIndex(r => r.id === newRow.id);
            if (idx >= 0) {
              const updated = [...prev];
              updated[idx] = newRow;
              return updated;
            }
            return [...prev, newRow];
          });
        }
      )
      .subscribe();

    return () => {
      supabase?.removeChannel(channel);
    };
  }, [supabase, activeProfile?.id, user?.id]);

  // Simple CRM follow-up reminder. Owner/admin see all due reminders for
  // the selected company; staff see reminders assigned to their login.
  const lastFollowUpReminderKeyRef = React.useRef('');
  useEffect(() => {
    if (!user || !activeProfile?.id || publicViewDocId) return;

    const checkFollowUpReminders = () => {
      try {
        const currentEmail = (currentUserEmail || '').toLowerCase().trim();
        const canSeeAll = simulatedRole === 'owner' || simulatedRole === 'admin' || isOwner || isItAdmin;
        const now = new Date();
        const dueFollowUps = officeService.getFollowUps('all', activeProfile.id)
          .filter(f => f.status !== 'COMPLETED' && f.status !== 'CANCELLED')
          .filter(f => {
            const dueAt = new Date(`${f.due_date}T${(f.due_time || '10:00').slice(0, 5)}:00`);
            return !Number.isNaN(dueAt.getTime()) && dueAt <= now;
          })
          .filter(f => {
            if (canSeeAll) return true;
            return (f.assigned_staff_email || '').toLowerCase().trim() === currentEmail;
          });

        if (dueFollowUps.length === 0) return;

        const top = dueFollowUps[0];
        const reminderKey = `${top.id}:${top.due_date}:${top.due_time}:${dueFollowUps.length}`;
        if (lastFollowUpReminderKeyRef.current === reminderKey) return;
        lastFollowUpReminderKeyRef.current = reminderKey;

        playNotificationSound();
        setToast({
          type: 'info',
          title: 'Follow-up Reminder',
          message: `${dueFollowUps.length} follow-up${dueFollowUps.length > 1 ? 's are' : ' is'} due. Next: ${top.customer_name} - ${top.reason}`,
          actionTab: 'follow-ups'
        });

        if ('Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification('B2P Follow-up Reminder', {
              body: `${top.customer_name}: ${top.reason}`,
              icon: '/billing/logo_b2p.png'
            });
          } catch (e) {}
        }
      } catch (err) {
        console.warn('Follow-up reminder check failed:', err);
      }
    };

    checkFollowUpReminders();
    const timer = window.setInterval(checkFollowUpReminders, 60000);
    return () => window.clearInterval(timer);
  }, [user, activeProfile?.id, currentUserEmail, simulatedRole, isOwner, isItAdmin, publicViewDocId]);

  // Global Realtime & Polling listener for incoming customer WhatsApp messages -> Trigger In-App Pop-up Toast & Browser Notification
  const lastProcessedWaMsgIdRef = React.useRef<string>('');
  const appMountTimeRef = React.useRef<number>(Date.now());

  useEffect(() => {
    if (!user || publicViewDocId) return;

    // Request browser notification permission once politely on login
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }

    const handleNewWhatsAppMessage = (msg: any) => {
      if (!msg || msg.sender_type !== 'customer') return;
      if (msg.id === lastProcessedWaMsgIdRef.current) return;
      lastProcessedWaMsgIdRef.current = msg.id;

      // Play audio chime alert
      playNotificationSound();

      const senderDisplayName = msg.sender_name || 'WhatsApp Customer';
      const previewText = msg.text ? (msg.text.length > 80 ? msg.text.slice(0, 80) + '...' : msg.text) : 'New message received';

      // 1. In-app floating popup toast
      setToast({
        type: 'whatsapp',
        title: `WhatsApp: ${senderDisplayName}`,
        message: previewText,
        actionTab: 'whatsapp',
        targetId: msg.conversation_id
      });

      // 2. Native browser desktop pop-up notification
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        try {
          const notif = new Notification(`WhatsApp: ${senderDisplayName}`, {
            body: previewText,
            icon: '/billing/logo_b2p.png'
          });
          notif.onclick = () => {
            window.focus();
            setCurrentTab('whatsapp');
            if (msg.conversation_id) {
              setSelectedWhatsAppConvId(msg.conversation_id);
            }
          };
        } catch (e) {
          console.warn('Native notification failed:', e);
        }
      }
    };

    // Realtime Supabase subscription
    const unsubscribe = whatsappService.subscribeToLiveInbox(handleNewWhatsAppMessage);

    // Reliable fallback poller (checks every 5 seconds for new customer messages)
    let isPolling = false;
    const interval = window.setInterval(async () => {
      if (isPolling) return;
      isPolling = true;
      try {
        if (supabase) {
          const { data } = await supabase
            .from('whatsapp_messages')
            .select('*')
            .eq('sender_type', 'customer')
            .order('created_at', { ascending: false })
            .limit(1);

          if (data && data.length > 0) {
            const latest = data[0];
            const msgTime = new Date(latest.created_at).getTime();
            if (msgTime > appMountTimeRef.current && latest.id !== lastProcessedWaMsgIdRef.current) {
              handleNewWhatsAppMessage(latest);
            }
          }
        }
      } catch (err) {
        // silent fallback
      } finally {
        isPolling = false;
      }
    }, 5000);

    return () => {
      unsubscribe();
      window.clearInterval(interval);
    };
  }, [user, supabase, publicViewDocId]);

  // Auto-clear toast alert after 10 seconds
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => {
        setToast(null);
      }, 10000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setResetLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      alert('Password updated successfully!');
      setShowPasswordResetModal(false);
      setNewPassword('');
    } catch (err: any) {
      console.error('Error resetting password:', err);
      alert(err.message || 'Failed to reset password.');
    } finally {
      setResetLoading(false);
    }
  };

  // Load all company-scoped data together.
  const refreshCompanyData = async (profileId: string) => {
    const [docs, custs, servs, queue] = await Promise.all([
      dbService.getDocuments(profileId),
      dbService.getCustomers(profileId),
      dbService.getServices(profileId),
      getQueueStatusForCompany(profileId)
    ]);
    setDocuments(docs);
    setCustomers(custs);
    setServices(servs);
    setSyncQueue(queue);

    // Handle deep-linking from push notifications (previewDocId)
    const params = new URLSearchParams(window.location.search);
    const previewId = params.get('previewDocId');
    if (previewId) {
      const docToPreview = docs.find(d => d.id === previewId);
      if (docToPreview) {
        setDocumentToPreview(docToPreview);
        setPreviewOpen(true);
        // Clean up the URL parameter
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    }

    return { docs, custs, servs };
  };

  // Load Company Profiles, Documents, Customers, and Services in parallel
  const loadData = async (selectNewId?: string) => {
    // Only display full-screen loading on initial app mount; background
    // refreshes must never unmount active components or clear in-progress form inputs.
    if (!hasLoadedInitialProfilesRef.current) {
      setProfilesLoading(true);
    }
    try {
      const rawProfiles = await dbService.getProfiles();
      const profileList = rawProfiles.map(p => {
        const lowerName = p.name.toLowerCase();
        let logo_url = p.logo_url;
        if (lowerName.includes('international')) {
          logo_url = '/billing/logo_b2p_international.png?v=5';
        } else if (lowerName.includes('inter media') || lowerName.includes('inter-media')) {
          logo_url = '/billing/logo_b2p_intermedia.png?v=5';
        } else if (lowerName.includes('b2p')) {
          logo_url = '/billing/logo_b2p_international.png?v=5';
        }

        if (lowerName.includes('international')) {
          return { ...p, logo_url, gstin: undefined, pan: undefined };
        }
        return { ...p, logo_url };
      });
      setProfiles(profileList);

      if (profileList.length > 0) {
        // If a new profile ID was passed, set it active. Else find in localStorage or default to first
        let active = profileList[0];
        if (selectNewId) {
          const found = profileList.find(p => p.id === selectNewId);
          if (found) active = found;
        } else {
          const lastActiveId = localStorage.getItem('docgen_active_profile_id');
          const found = profileList.find(p => p.id === lastActiveId);
          if (found) active = found;
        }

        setActiveProfile(active);
        localStorage.setItem('docgen_active_profile_id', active.id);

        // REMEDIATION (2026-08-24, P0.2 - audit finding "company-
        // isolation problems"): tells financeService which company is
        // active so every finance read/write it does defaults to this
        // scope, without each of the ~20 finance components needing to
        // remember to pass a companyId (none of them ever did before
        // this fix). hydrateFromCloud() pulls this company's finance
        // rows down from Supabase in the background when a cloud session is active.
        financeService.setActiveCompany(active.id);

        // REMEDIATION (2026-08-24, third full-project audit pass): same
        // treatment for the CRM module (leads, lead activities,
        // follow-ups, CRM quotations, resources/bookings) - was
        // previously localStorage-only with no cloud hydration AND no
        // company-scoping at all (every CRM getter except Leads.tsx's
        // own list screen was called with zero arguments, so follow-ups/
        // quotations/company-scoped-leads for every company profile
        // were shown mixed together everywhere else - the exact same
        // "company-isolation problems" class of bug already fixed once
        // for financeService.ts's P0.2).
        leadService.setActiveCompany(active.id);

        // Finance loads in the background; CRM records and documents/customers/services load together
        // (see services/startupLoad.ts) - the loading screen no longer waits for five steps in a row.
        await loadActiveCompanyData(active.id, {
          hydrateFinance: id => financeService.hydrateFromCloud(id),
          hydrateCrm: id => hydrateCrmFromCloud(id),
          refreshCompany: id => refreshCompanyData(id)
        });
      } else {
        setActiveProfile(null);
        setDocuments([]);
        setCustomers([]);
        setServices([]);
        financeService.setActiveCompany(null);
        leadService.setActiveCompany(null);
      }
    } catch (err) {
      console.error('Error loading application data:', err);
      alert('Could not refresh all office data. Displayed records may be out of date. Check your connection and refresh.');
    } finally {
      hasLoadedInitialProfilesRef.current = true;
      setProfilesLoading(false);
    }
  };

  useEffect(() => {
    // Load data if either Cloud connection is logged in or Sandbox is active
    if (!isSupabaseConfigured() || user) {
      loadData();
    }
  }, [user?.id]);

  // Cross-references new-document drafts against the currently loaded
  // documents list, deleting (from actual storage, not just the
  // rendered list) any draft whose content has clearly already been
  // captured in a real saved document. Deliberately does NOT touch
  // existing-document drafts (documentId set) - those are already
  // cleaned up directly by their own save flow using the same
  // doc:{id} key, and there's no safe way to tell a stale edit-draft
  // from a genuinely in-progress one without a full content diff, so
  // this cross-reference only applies where the match signal is
  // strong: exact document_number + customer_name (+ document_type
  // when available) against an already-saved document. Matching on
  // customer name alone is deliberately NOT sufficient - a customer
  // can have multiple genuinely different unsaved drafts in progress.
  // useCallback with no deps: takes both lists as parameters rather
  // than closing over component state, so it's a stable reference
  // usable safely in an effect's dependency array.
  const pruneObsoleteDrafts = useCallback((rawDrafts: DraftSummary[], docs: Document[]): DraftSummary[] => {
    return rawDrafts.filter(draft => {
      if (draft.documentId) return true; // existing-document drafts: leave alone, see comment above
      if (!draft.documentNumber || !draft.customerName) return true; // not enough identity info to safely match

      const alreadySaved = docs.some(d =>
        d.document_number === draft.documentNumber &&
        d.customer_name.trim().toLowerCase() === draft.customerName.trim().toLowerCase() &&
        (!draft.docType || d.document_type === draft.docType)
      );

      if (alreadySaved) {
        deleteDraft(draft.draftKey); // actually removes it from storage, not just the rendered list
        return false;
      }
      return true;
    });
  }, []);

  // Check for recoverable drafts on startup (Phase A3: multi-draft registry;
  // Phase A4: now includes ComparisonEditor drafts too). Loads the raw
  // registry only - documents is still empty at this exact point
  // (loadData()'s fetch hasn't resolved yet), so there's nothing
  // meaningful to prune here yet. The effect below (keyed on
  // `documents`) runs right after this on the same mount, and again on
  // every subsequent load/refresh/Realtime update - that's what
  // actually clears a stale banner for an already-saved document,
  // matching Fix 2.
  useEffect(() => {
    setRecoverableDrafts(getRecoverableDrafts());
  }, []);

  useEffect(() => {
    setRecoverableDrafts(prev => pruneObsoleteDrafts(prev, documents));
  }, [documents, pruneObsoleteDrafts]);

  const refreshRecoverableDrafts = () => {
    setRecoverableDrafts(pruneObsoleteDrafts(getRecoverableDrafts(), documents));
  };

  const canEdit = (doc: Document) => {
    // Only the unconfigured local development sandbox has no authenticated accounts.
    if (import.meta.env.DEV && !isSupabaseConfigured()) return doc.company_id === activeProfile?.id;
    return canEditDocument(doc, activeProfile?.id, user?.id, verifiedAccess.verified ? verifiedAccess.role : undefined);
  };
  const editableDrafts = recoverableDrafts.filter(draft => !draft.documentId ||
    documents.some(doc => doc.id === draft.documentId && canEdit(doc)));

  const handleRestoreDraft = (summary: DraftSummary) => {
    const matching = documents.find(doc => doc.id === summary.documentId);
    if (summary.documentId && (!matching || !canEdit(matching))) return;
    setDocumentToEdit(matching ?? null);
    setComparisonEditorActive(!matching && summary.editorType === 'comparison');
    if (!matching && summary.editorType === 'comparison') {
      setComparisonEditorType(summary.docType as 'comparison_quotation' | 'comparison_invoice');
    }
    setCurrentTab('documents');
    setEditorOpen(true);
    setRecoverableDrafts(prev => prev.filter(d => d.draftKey !== summary.draftKey));
  };

  const handleDiscardDraftEntry = (draftKey: string) => {
    deleteDraft(draftKey);
    setRecoverableDrafts(prev => prev.filter(d => d.draftKey !== draftKey));
  };

  const handleCloseEditor = () => {
    setEditorOpen(false);
    setComparisonEditorActive(false);
    setDraftToRestore(null);
    // Drafts are NOT deleted on close (Phase A2/A4) - just refresh the
    // registry in case a new draft was created during this session.
    refreshRecoverableDrafts();
  };

  // Phase 2 (data-loading consolidation): the useEffect that used to live
  // here (firing on every `activeProfile` change) has been removed.
  // It was a redundant second trigger for exactly the same fetch that
  // loadData() already performs directly via refreshCompanyData() -
  // whenever loadData() sets a new active profile object, this effect
  // fired again immediately afterward and re-fetched the same data a
  // second time. The one case where this effect was the ONLY loader -
  // a manual profile switch from the Sidebar - now calls
  // refreshCompanyData() directly at that call site instead (see the
  // Sidebar's setActiveProfile prop below). refreshCompanyData() is now
  // the sole function that ever loads documents/customers/services, and
  // it is invoked explicitly at every place activeProfile changes to a
  // real profile, rather than implicitly via a reactive effect.

  // Document management actions
  const handleEditDocument = (doc: Document) => {
    if (!canEdit(doc)) return;
    setDocumentToEdit(doc);
    setCurrentTab('documents');
    setEditorOpen(true);
  };

  const handleCreateDocument = () => {
    setDocumentToEdit(null);
    setCurrentTab('documents');
    setEditorOpen(true);
  };

  const [comparisonEditorType, setComparisonEditorType] = useState<'comparison_quotation' | 'comparison_invoice'>('comparison_quotation');

  const handleCreateComparison = (type: 'comparison_quotation' | 'comparison_invoice') => {
    setDocumentToEdit(null);
    setComparisonEditorType(type);
    setComparisonEditorActive(true);
    setCurrentTab('documents');
    setEditorOpen(true);
  };

  const handleViewDocument = (doc: Document) => {
    setDocumentToPreview(doc);
    setPreviewOpen(true);
  };

  const handleDeleteDocument = async (id: string) => {
    const docToDelete = documents.find(d => d.id === id);
    try {
      // Enqueue Google Sheets delete-sync BEFORE the actual delete below -
      // the queue row's document_id FK must reference a still-existing
      // document at insert time (ON DELETE SET NULL only governs what
      // happens to this row once the document is later removed, not
      // whether a new row can reference an already-gone one). Must be
      // awaited (not fire-and-forget) so it's guaranteed to complete
      // before the delete runs - unlike the old direct-fetch call, this
      // one has a real data dependency on the document still existing.
      if (activeProfile && activeProfile.google_sheets_url && docToDelete?.document_number) {
        await dbService.deleteDocumentFromGoogleSheets(
          activeProfile.google_sheets_url,
          activeProfile.id,
          id,
          docToDelete.document_number
        ).catch(err => console.error('Failed to enqueue Google Sheet deletion sync:', err));
      }

      await dbService.deleteDocument(id);
      if (activeProfile) {
        const docs = await dbService.getDocuments(activeProfile.id);
        setDocuments(docs);
      }
    } catch (err) {
      console.error('Error deleting document:', err);
      alert('Failed to delete document.');
    }
  };

  // Add Company profile action
  const handleAddProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProfileName.trim()) return;

    try {
      const newId = crypto.randomUUID();
      const newProf: CompanyProfile = {
        id: newId,
        name: newProfileName,
        currency: newProfileCurrency,
        col_name_description: 'Description',
        col_name_quantity: 'Quantity',
        col_name_unit: 'Unit',
        col_name_rate: 'Rate',
        col_name_amount: 'Amount',
        invoice_prefix: 'INV/',
        invoice_start_number: 1001,
        proforma_prefix: 'PI/',
        proforma_start_number: 1001,
        quotation_prefix: 'QTN/',
        quotation_start_number: 1001,
        work_order_prefix: 'WO/',
        work_order_start_number: 1001
      };

      await dbService.saveProfile(newProf);
      setNewProfileName('');
      setShowAddProfileModal(false);

      // Reload and set this new profile as active
      await loadData(newId);
    } catch (err) {
      console.error('Error creating company profile:', err);
      alert('Failed to create company profile.');
    }
  };

  if (sessionUser && verifiedAccess.calendarOnly) {
    return <CalendarWorkspace key={sessionUser.id} onLogout={handleLogout} />;
  }

  // Render Public Share Document View if parameter is present
  if (publicViewDocId) {
    if (publicViewLoading) {
      return (
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100vh',
          backgroundColor: '#030712',
          color: '#ffffff',
          fontFamily: "'Outfit', sans-serif"
        }}>
          <p style={{ fontSize: '1rem', fontWeight: 500 }}>Loading shared document...</p>
        </div>
      );
    }
    if (!publicViewDoc) {
      return (
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100vh',
          backgroundColor: '#030712',
          color: '#ffffff',
          fontFamily: "'Outfit', sans-serif",
          padding: '2rem',
          textAlign: 'center'
        }}>
          <h3 style={{ fontSize: '1.25rem', marginBottom: '0.5rem', color: 'var(--accent-danger)' }}>{publicViewError ? 'Unable to load document' : 'Document unavailable'}</h3>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>{publicViewError || 'This link is unavailable or awaiting owner approval. Please ask the sender for the approved document link.'}</p>
          <button onClick={() => window.location.reload()}>Retry</button>
        </div>
      );
    }
    return (
      <div style={{
        backgroundColor: '#030712',
        minHeight: '100vh',
        padding: '2rem 1rem',
        display: 'flex',
        justifyContent: 'center'
      }}>
        <div style={{ width: '100%', maxWidth: '800px' }}>
          {publicViewDoc.document_type === 'comparison_quotation' || publicViewDoc.document_type === 'comparison_invoice' ? (
            <ComparisonPreview
              activeProfile={publicViewData?.profile || {}}
              document={publicViewDoc}
              onClose={() => {}}
              isPublicShare={true}
              publicConfig={publicViewData?.comparison ?? null}
            />
          ) : (
            <DocumentPreview
              activeProfile={null}
              document={publicViewDoc}
              onClose={() => {}}
              isPublicShare={true}
            />
          )}
        </div>
      </div>
    );
  }

  // Field salespeople get their own simple screens instead of the office CRM. Which screens are shown is a
  // display decision only; the database authorises every call from the signed-in session.
  if (isSupabaseConfigured() && !publicViewDocId) {
    const offlineSalesperson = !sessionUser ? offlineFieldSalesIdentity() : null;
    if (offlineSalesperson) {
      return <FieldSalesApp userId={offlineSalesperson.userId} userEmail={offlineSalesperson.email} role="sales" onLogout={handleLogout} />;
    }
    if (sessionUser && shouldShowFieldSales(sessionUser.id, verifiedAccess.verified, verifiedAccess.role)) {
      return <FieldSalesApp userId={sessionUser.id} userEmail={sessionUser.email || ''} role="sales" onLogout={handleLogout} />;
    }
  }

  if (isSupabaseConfigured() && sessionUser && !verifiedAccess.verified) {
    return <div role="alert" style={{ padding: '2rem' }}>
      <p>{verifiedAccess.error || 'Checking office access…'}</p>
      <button onClick={() => window.location.reload()}>Retry</button>
      <button onClick={() => supabase?.auth.signOut()}>Sign out</button>
    </div>;
  }

  // If Supabase credentials exist and user is not authenticated: Show AuthPanel (forced)
  if (isSupabaseConfigured() && !user) {
    return (
      <AuthPanel
        onAuthSuccess={(usr) => setUser(usr)}
      />
    );
  }

  // Show a clean loading block if still fetching profiles on startup
  if (profilesLoading) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100vh',
        backgroundColor: '#050914',
        color: '#ffffff',
        fontFamily: "'Outfit', sans-serif"
      }}>
        <div style={{
          width: '40px',
          height: '40px',
          borderRadius: '50%',
          border: '3px solid rgba(255,255,255,0.1)',
          borderTopColor: '#2563eb',
          animation: 'spin 1s linear infinite',
          marginBottom: '1rem'
        }} />
        <style>{`
          @keyframes spin {
            to { transform: rotate(360deg); }
          }
        `}</style>
        <p style={{ fontSize: '0.9rem', fontWeight: 500, color: '#94a3b8' }}>Loading your workspace...</p>
      </div>
    );
  }

  // Welcome Screen for Fresh setup (Zero profiles)
  if (profiles.length === 0) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100vh',
        backgroundColor: 'var(--bg-canvas)',
        padding: '2rem'
      }}>
        <div className="card text-center animate-fade-in" style={{
          maxWidth: '520px',
          width: '100%',
          padding: '3rem',
          textAlign: 'center',
          boxShadow: 'var(--shadow-lg)'
        }}>
          <div style={{
            width: '64px',
            height: '64px',
            borderRadius: '16px',
            background: 'rgba(37,99,235,0.1)',
            color: 'var(--accent-primary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 1.5rem auto'
          }}>
            <Building size={32} />
          </div>

          <h2 style={{ fontSize: '1.75rem', marginBottom: '0.75rem', fontWeight: 700 }}>
            Set Up Your Business
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '2rem', lineHeight: '1.6' }}>
            Welcome! To generate quotations, work orders, and invoices, please create your first company profile.
          </p>

          <form onSubmit={handleAddProfile} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', textAlign: 'left' }}>
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" htmlFor="w-name">Company / Business Name *</label>
              <input
                id="w-name"
                type="text"
                required
                placeholder="e.g. Acme Software Solutions"
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
              />
            </div>

            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" htmlFor="w-currency">Billing Currency</label>
              <select
                id="w-currency"
                value={newProfileCurrency}
                onChange={(e) => setNewProfileCurrency(e.target.value)}
              >
                <option value="INR">INR (₹) - Indian Rupee</option>
                <option value="USD">USD ($) - US Dollar</option>
              </select>
            </div>

            <button type="submit" className="btn-primary" style={{ width: '100%', padding: '0.75rem', marginTop: '0.5rem' }}>
              Create Company Profile
            </button>
          </form>

          {isSupabaseConfigured() && (
            <div style={{
              marginTop: '1.5rem',
              padding: '1rem',
              borderRadius: 'var(--radius-sm)',
              background: 'rgba(37, 99, 235, 0.05)',
              border: '1px solid rgba(37, 99, 235, 0.2)',
              fontSize: '0.8rem',
              color: 'var(--text-secondary)',
              textAlign: 'left'
            }}>
              <p style={{ marginBottom: '0.5rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                Database Setup Required (Supabase Cloud)
              </p>
              <p style={{ marginBottom: '0.75rem', lineHeight: '1.4' }}>
                Before creating your first profile, please copy this SQL Setup script and run it inside your Supabase project's SQL Editor to initialize the tables.
              </p>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  navigator.clipboard.writeText(SQL_SCHEMA);
                  alert('SQL database schema copied to clipboard! Paste and Run it in your Supabase SQL Editor.');
                }}
                style={{ width: '100%', padding: '0.4rem', fontSize: '0.75rem' }}
              >
                Copy SQL Setup Schema
              </button>
            </div>
          )}

          {/* Simple toggle theme button for welcome screen */}
          <button
            onClick={toggleTheme}
            className="btn-secondary"
            style={{ marginTop: '1.5rem', width: '100%', padding: '0.5rem', border: 'none', background: 'transparent' }}
          >
            {theme === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
          </button>
        </div>
      </div>
    );
  }


  return (
    <div className="app-container">
      {(verifiedAccess.error || crmRefreshError) && <div role="alert" style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 10000, padding: '12px', background: '#fff3cd', color: '#664d03' }}>{verifiedAccess.error || crmRefreshError}</div>}
      <style>{`
        @keyframes slideIn {
          from { transform: translateY(100px); opacity: 0; }
          to { transform: translateY(0); opacity: 1; }
        }
      `}</style>

      {toast && (
        <div style={{
          position: 'fixed',
          bottom: '20px',
          right: '20px',
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderLeft: toast.type === 'success' ? '4px solid #22c55e' : '4px solid var(--accent-orange, #f97316)',
          color: 'var(--text-primary)',
          padding: '1rem',
          borderRadius: 'var(--radius-md, 8px)',
          boxShadow: 'var(--shadow-lg, 0 10px 15px -3px rgba(0, 0, 0, 0.3))',
          zIndex: 99999,
          display: 'flex',
          alignItems: 'center',
          gap: '0.75rem',
          animation: 'slideIn 0.3s ease forwards',
          maxWidth: '350px',
          cursor: toast.actionTab ? 'pointer' : 'default'
        }}
        onClick={() => {
          if (toast.actionTab) {
            setCurrentTab(toast.actionTab);
            if (toast.targetId) {
              setSelectedWhatsAppConvId(toast.targetId);
            }
            setToast(null);
          }
        }}
      >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {toast.type === 'success' ? <CheckCircle size={22} color="#10b981" /> :
             toast.type === 'whatsapp' ? <div style={{ background: '#dcfce7', padding: '6px', borderRadius: '50%', display: 'flex' }}><MessageCircle size={20} color="#16a34a" /></div> :
             <Bell size={22} color="#f59e0b" />}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', justifyContent: 'space-between' }}>
              <span style={{ fontWeight: 600, fontSize: '0.875rem', color: toast.type === 'whatsapp' ? '#16a34a' : 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {toast.title || (toast.type === 'success' ? 'Document Approved' : 'Awaiting Approval')}
              </span>
              {toast.actionTab && (
                <span style={{ fontSize: '0.65rem', background: toast.type === 'whatsapp' ? '#22c55e' : 'var(--accent-primary)', color: '#fff', padding: '1px 6px', borderRadius: '4px', fontWeight: 600 }}>
                  {toast.type === 'whatsapp' ? 'Open Chat' : 'View'}
                </span>
              )}
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.2rem', lineHeight: '1.35', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {toast.message}
            </div>
          </div>
          <button
            onClick={(event) => {
              event.stopPropagation();
              setToast(null);
            }}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              fontSize: '0.9rem',
              padding: '0.2rem'
            }}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Saturday 5:00 PM Backup Reminder Banner */}
      {showSaturdayBackupReminder && (
        <div style={{
          position: 'fixed',
          bottom: '24px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 999999,
          width: '90%',
          maxWidth: '580px',
          background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
          border: '2px solid #2563eb',
          borderRadius: '12px',
          padding: '1.25rem',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5), 0 8px 10px -6px rgba(37, 99, 235, 0.3)',
          color: '#ffffff',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem',
          animation: 'slideIn 0.3s ease forwards'
        }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
            <div style={{
              background: 'rgba(16, 185, 129, 0.2)',
              padding: '0.6rem',
              borderRadius: '10px',
              color: '#34d399',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}>
              <Cloud size={24} />
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#ffffff', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span>Saturday Backup Reminder (5:00 PM)</span>
              </div>
              <p style={{ margin: '0.35rem 0 0 0', fontSize: '0.85rem', color: '#cbd5e1', lineHeight: '1.4' }}>
                It's Saturday 5:00 PM! Back up your weekly documents to the configured Google Drive account or download a local ZIP file.
              </p>
            </div>
            <button
              onClick={handleDismissSaturdayReminder}
              style={{
                background: 'none',
                border: 'none',
                color: '#94a3b8',
                cursor: 'pointer',
                padding: '0.2rem',
                fontSize: '1.1rem',
                lineHeight: 1
              }}
              title="Dismiss for today"
            >
              <X size={18} />
            </button>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: '0.25rem' }}>
            <button
              onClick={handleDismissSaturdayReminder}
              className="btn-secondary"
              style={{
                fontSize: '0.8rem',
                padding: '0.45rem 0.75rem',
                background: 'rgba(255,255,255,0.1)',
                color: '#e2e8f0',
                border: '1px solid rgba(255,255,255,0.2)'
              }}
            >
              Remind Me Later
            </button>

            <button
              onClick={async () => {
                await dbService.downloadFullBackupFile();
                handleDismissSaturdayReminder();
              }}
              className="btn-secondary"
              style={{
                fontSize: '0.8rem',
                padding: '0.45rem 0.85rem',
                background: 'rgba(255,255,255,0.15)',
                color: '#ffffff',
                border: '1px solid rgba(255,255,255,0.3)',
                display: 'flex',
                alignItems: 'center',
                gap: '0.35rem'
              }}
            >
              <Download size={14} />
              <span>Download ZIP</span>
            </button>

            <button
              onClick={async () => {
                if (activeProfile?.google_sheets_url) {
                  const res = await dbService.syncBackupToGoogleDrive(activeProfile.google_sheets_url);
                  if (res.success) {
                    alert('Weekly backup successfully saved to Google Drive ("B2P Document Backups" folder)!');
                    handleDismissSaturdayReminder();
                  } else {
                    alert('Failed to sync to Google Drive: ' + (res.error || 'Unknown error.'));
                  }
                } else {
                  alert('Google Drive / Sheets URL is not configured. Downloading local ZIP backup instead.');
                  await dbService.downloadFullBackupFile();
                  handleDismissSaturdayReminder();
                }
              }}
              className="btn-primary"
              style={{
                fontSize: '0.8rem',
                padding: '0.45rem 1rem',
                background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                color: '#ffffff',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: '0.35rem',
                border: 'none'
              }}
            >
              <Cloud size={14} />
              <span>Backup to Google Drive</span>
            </button>
          </div>
        </div>
      )}

      {/* Mobile top-bar header */}
      <header className="mobile-header">
        <button
          onClick={() => setMobileMenuOpen(true)}
          className="btn-secondary"
          style={{ padding: '0.5rem', borderRadius: 'var(--radius-sm)' }}
          title="Open Menu"
        >
          <Menu size={20} />
        </button>
        <span style={{ fontWeight: 700, fontSize: '0.95rem', letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: '0.5rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {activeProfile?.name || 'Document Gen'}
        </span>
        <button
          onClick={toggleTheme}
          className="btn-secondary"
          style={{ padding: '0.5rem', borderRadius: 'var(--radius-sm)', border: 'none', background: 'transparent' }}
          title="Theme Toggle"
        >
          {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
        </button>
      </header>

      {/* Backdrop overlay for mobile menu */}
      {mobileMenuOpen && (
        <div className="sidebar-overlay" onClick={() => setMobileMenuOpen(false)} />
      )}

      {/* Navigation Sidebar */}
      <Sidebar
        canUseMyDay={canUseMyDay}
        canUseEmail={canUseEmail}
        canReviewFieldVisits={canReviewFieldVisits}
        currentTab={currentTab}
        setCurrentTab={(tab) => {
          setCurrentTab(tab);
          setMobileMenuOpen(false);
        }}
        profiles={profiles}
        activeProfile={activeProfile}
        setActiveProfile={(prof) => {
          if (editorOpen && documentToEdit && prof.id !== activeProfile?.id) handleCloseEditor();
          if (currentTab === 'fleet' && prof.id !== activeProfile?.id) setCurrentTab('dashboard');
          setActiveProfile(prof);
          localStorage.setItem('docgen_active_profile_id', prof.id);
          financeService.setActiveCompany(prof.id);
          financeService.hydrateFromCloud(prof.id);
          leadService.setActiveCompany(prof.id);
          hydrateCrmFromCloud(prof.id).catch(() => alert('CRM refresh failed. Displayed records may be out of date.'));
          refreshCompanyData(prof.id).catch(() => alert('Could not refresh this company. Please retry.'));
        }}
        onAddProfileClick={() => setShowAddProfileModal(true)}
        theme={theme}
        toggleTheme={toggleTheme}
        onOpenThemeSelector={() => setThemeModalOpen(true)}
        user={user}
        onLogout={handleLogout}
        isOpen={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed(prev => !prev)}
        userRole={simulatedRole}
      />

      {/* Main Content viewport */}
      <main className={`main-content ${isSidebarCollapsed ? 'sidebar-collapsed' : ''}`}>

        {/* Apple-inspired Floating Glass Top Bar */}
        {!editorOpen && !previewOpen && (
          <div className="crm-topbar" style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            background: 'var(--glass-bg)',
            backdropFilter: 'var(--glass-blur)',
            WebkitBackdropFilter: 'var(--glass-blur)',
            border: '1px solid var(--glass-border)',
            borderRadius: '16px',
            padding: '0.65rem 1.25rem',
            marginBottom: '1.5rem',
            gap: '1rem',
            boxShadow: 'var(--shadow-glass)',
            flexWrap: 'wrap'
          }}>
            {/* Global Search Pill */}
            <button
              type="button"
              onClick={() => setGlobalSearchOpen(true)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.75rem',
                fontSize: '0.8125rem',
                padding: '0.45rem 1rem',
                width: '380px',
                maxWidth: '100%',
                justifyContent: 'space-between',
                background: 'var(--glass-bg-subtle)',
                border: '1px solid var(--border-color)',
                borderRadius: '9999px',
                boxShadow: '0 2px 6px rgba(0, 0, 0, 0.02)',
                cursor: 'pointer',
                transition: 'all 0.15s ease'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-muted)' }}>
                <Search size={15} color="var(--text-muted)" />
                <span>Search leads, customers, quotations...</span>
              </div>
              <span className="mono" style={{
                fontSize: '0.6875rem',
                background: 'var(--bg-card)',
                padding: '0.1rem 0.4rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                color: 'var(--text-muted)',
                fontWeight: 600
              }}>
                ⌘K
              </span>
            </button>

            {/* Right Controls: Role Simulation Switcher + Notification Bell + Theme Switcher + User */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>

              {/* Role Simulation Switcher - REMEDIATION (2026-08-24):
                  dev-only now. Production builds (import.meta.env.DEV
                  false) never render this, and simulatedRole itself
                  ignores devSimulatedRole outside dev (see its
                  definition above) - so even a build that somehow
                  shipped this markup couldn't use it to escalate. */}
              {import.meta.env.DEV && (
              <div style={{
                display: 'flex',
                alignItems: 'center',
                background: 'var(--glass-bg-subtle)',
                padding: '0.2rem',
                borderRadius: '9999px',
                border: '1px solid var(--border-color)'
              }}>
                {(['owner', 'manager', 'accounts', 'admin', 'telecaller'] as const).map(r => {
                  const isActive = simulatedRole === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setDevSimulatedRole(r)}
                      style={{
                        padding: '0.25rem 0.65rem',
                        fontSize: '0.72rem',
                        fontWeight: isActive ? 700 : 500,
                        borderRadius: '9999px',
                        border: 'none',
                        cursor: 'pointer',
                        background: isActive ? 'var(--bg-card)' : 'transparent',
                        color: isActive ? 'var(--brand-blue)' : 'var(--text-muted)',
                        boxShadow: isActive ? '0 2px 6px rgba(0,0,0,0.06)' : 'none',
                        textTransform: 'capitalize',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>
              )}

              {/* Notification Center */}
              <NotificationCenter
                onSelectNotification={(type, id) => {
                  if (type === 'lead' && id) {
                    setGlobalLeadDetailId(id);
                  } else if (type === 'quotation') {
                    setCurrentTab('dashboard');
                  } else if (type === 'followup') {
                    setCurrentTab('follow-ups');
                  } else if (type === 'booking') {
                    setCurrentTab('calendar');
                  }
                }}
              />

              {/* Desktop Theme Switcher */}
              <button
                type="button"
                onClick={() => setThemeModalOpen(true)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '34px',
                  height: '34px',
                  borderRadius: '50%',
                  border: '1px solid var(--border-color)',
                  background: 'var(--glass-bg-subtle)',
                  cursor: 'pointer',
                  color: theme === 'light' ? '#f59e0b' : theme === 'dark-amoled' ? '#38bdf8' : theme === 'dark-mocha' ? '#d97706' : theme === 'dark-slate' ? '#818cf8' : '#60a5fa',
                  boxShadow: '0 2px 6px rgba(0, 0, 0, 0.04)',
                  transition: 'all 0.15s ease'
                }}
                title={`Current Theme: ${theme}. Click to change theme.`}
              >
                {theme === 'light' ? (
                  <Sun size={16} />
                ) : theme === 'dark-amoled' ? (
                  <Zap size={16} />
                ) : theme === 'dark-mocha' ? (
                  <Coffee size={16} />
                ) : theme === 'dark-slate' ? (
                  <Sparkles size={16} />
                ) : (
                  <Moon size={16} />
                )}
              </button>

              {/* User Avatar Chip */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                background: 'var(--glass-bg-subtle)',
                border: '1px solid var(--border-color)',
                padding: '0.25rem 0.65rem 0.25rem 0.35rem',
                borderRadius: '9999px',
                boxShadow: '0 2px 6px rgba(0,0,0,0.02)'
              }}>
                {user?.user_metadata?.avatar_url ? (
                  <img
                    src={user.user_metadata.avatar_url}
                    alt={user?.user_metadata?.full_name || user?.email || 'User'}
                    style={{ width: '24px', height: '24px', borderRadius: '50%', objectFit: 'cover' }}
                  />
                ) : (
                  <div style={{
                    width: '24px',
                    height: '24px',
                    borderRadius: '50%',
                    background: 'linear-gradient(135deg, #4f46e5 0%, #3b82f6 100%)',
                    color: '#ffffff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 700,
                    fontSize: '0.7rem',
                    flexShrink: 0
                  }}>
                    {((user?.user_metadata?.full_name || user?.user_metadata?.name || user?.email || 'U').charAt(0)).toUpperCase()}
                  </div>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', textAlign: 'left', lineHeight: 1.1 }}>
                  <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {user?.user_metadata?.full_name || user?.user_metadata?.name || (user?.email ? user.email.split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()) : 'Staff User')}
                  </span>
                  <span style={{ fontSize: '0.625rem', color: 'var(--text-muted)', textTransform: 'capitalize' }}>
                    {isOwner ? 'Owner' : isItAdmin ? 'IT Admin' : simulatedRole === 'admin' ? 'IT Admin' : simulatedRole}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {editableDrafts.length > 0 && !editorOpen && !previewOpen && (
          <div className="draft-banner-list" style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '0.5rem',
            margin: '0 0 1rem 0'
          }}>
            {editableDrafts.length > 1 && (
              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
                You have {editableDrafts.length} unsaved document drafts:
              </span>
            )}
            {editableDrafts.map(draft => (
              <div key={draft.draftKey} className="draft-banner" style={{
                background: 'var(--accent-primary)',
                color: '#fff',
                padding: '0.85rem 1.25rem',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.75rem',
                fontSize: '0.85rem',
                borderRadius: 'var(--radius-sm)',
                boxShadow: 'var(--shadow-sm)',
                border: '1px solid rgba(255,255,255,0.1)'
              }}>
                <span style={{ fontWeight: 500 }}>
                  Unsaved {(draft.docType || 'document').replace('_', ' ')}
                  {draft.customerName ? ` for ${draft.customerName}` : ''}
                  {draft.documentNumber ? ` (${draft.documentNumber})` : ''}
                  {draft.lastSaved && (
                    <span style={{ fontWeight: 400, opacity: 0.85 }}>
                      {' '}— last saved {new Date(draft.lastSaved).toLocaleString()}
                    </span>
                  )}
                </span>
                <div style={{ display: 'flex', gap: '0.5rem', flexShrink: 0 }}>
                  <button
                    onClick={() => handleRestoreDraft(draft)}
                    className="btn-primary"
                    style={{
                      background: '#fff',
                      color: 'var(--accent-primary)',
                      border: 'none',
                      padding: '0.35rem 0.75rem',
                      borderRadius: 'var(--radius-sm)',
                      cursor: 'pointer',
                      fontWeight: 700,
                      fontSize: '0.75rem'
                    }}
                  >
                    Resume
                  </button>
                  <button
                    onClick={() => {
                      if (!confirm('Discard this draft? This cannot be undone.')) return;
                      handleDiscardDraftEntry(draft.draftKey);
                    }}
                    className="btn-secondary"
                    style={{
                      background: 'rgba(255,255,255,0.15)',
                      color: '#fff',
                      border: '1px solid rgba(255,255,255,0.25)',
                      padding: '0.35rem 0.75rem',
                      borderRadius: 'var(--radius-sm)',
                      cursor: 'pointer',
                      fontWeight: 500,
                      fontSize: '0.75rem'
                    }}
                  >
                    Discard
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <Suspense fallback={<PageLoading />}>
        {previewOpen && documentToPreview ? (
          documentToPreview.document_type === 'comparison_quotation' || documentToPreview.document_type === 'comparison_invoice' ? (
            <ComparisonPreview
              activeProfile={profiles.find(p => p.id === documentToPreview.company_id) || activeProfile!}
              document={documentToPreview}
              onClose={() => setPreviewOpen(false)}
            />
          ) : (
            <DocumentPreview
              activeProfile={profiles.find(p => p.id === documentToPreview.company_id) || activeProfile!}
              document={documentToPreview}
              onClose={() => setPreviewOpen(false)}
            />
          )
        ) : (
          /* Normal Tab routing rendering */
          <>
             {currentTab === 'dashboard' && (
              (simulatedRole === 'owner' || simulatedRole === 'admin' || simulatedRole === 'manager' || isItAdmin) ? (
                <OwnerDashboard
                  key={activeProfile?.id}
                  companyId={activeProfile?.id}
                  userRole={simulatedRole}
                  userEmail={currentUserEmail}
                  onNavigateTab={setCurrentTab}
                  onOpenLead={(id) => setGlobalLeadDetailId(id)}
                />
              ) : (
                <Dashboard
                  role={simulatedRole}
                  userEmail={currentUserEmail}
                  activeProfile={activeProfile}
                  profiles={profiles}
                  documents={documents}
                  canEdit={canEdit}
                  onEditDocument={handleEditDocument}
                  onViewDocument={handleViewDocument}
                  onDeleteDocument={handleDeleteDocument}
                  setCurrentTab={setCurrentTab}
                />
              )
            )}

            {editorOpen && (
              <div style={{ display: currentTab === 'documents' ? 'block' : 'none' }}>
                {documentToEdit ? (
                  activeProfile && canEdit(documentToEdit) ? (
                    <ExistingDocumentEditor
                      key={documentToEdit.id}
                      documentId={documentToEdit.id}
                      canEdit={canEdit}
                      activeProfile={activeProfile}
                      customers={customers}
                      documents={documents}
                      onClose={handleCloseEditor}
                      onRefreshDocs={() => dbService.getDocuments(activeProfile.id).then(setDocuments)}
                    />
                  ) : (
                    <button className="btn-secondary" onClick={handleCloseEditor}>Editing unavailable. Back to documents</button>
                  )
                ) : comparisonEditorActive ? (
                  <ComparisonEditor
                    activeProfile={activeProfile!}
                    customers={customers}
                    documents={documents}
                    documentToEdit={null}
                    documentType={comparisonEditorType}
                    onClose={handleCloseEditor}
                    onSaveSuccess={() => {
                      handleCloseEditor();
                      if (activeProfile) {
                        dbService.getDocuments(activeProfile.id).then(setDocuments);
                      }
                    }}
                  />
                ) : (
                  <DocumentEditor
                    activeProfile={activeProfile}
                    documentToEdit={null}
                    onClose={handleCloseEditor}
                    onRefreshDocs={() => {
                      if (activeProfile) dbService.getDocuments(activeProfile.id).then(setDocuments);
                    }}
                    draftToRestore={draftToRestore}
                  />
                )}
              </div>
            )}

            {currentTab === 'documents' && !editorOpen && (
              <Documents
                role={simulatedRole}
                activeProfile={activeProfile}
                documents={documents}
                syncQueue={syncQueue}
                onAddDocument={handleCreateDocument}
                onAddComparison={handleCreateComparison}
                canEdit={canEdit}
                onEditDocument={handleEditDocument}
                onViewDocument={handleViewDocument}
                onDeleteDocument={handleDeleteDocument}
                onRefreshDocs={() => loadData(activeProfile?.id)}
              />
            )}

            {/* FINANCE & ACCOUNTS MODULE ROUTES */}
            {(currentTab === 'finance-accounts' || currentTab === 'accounts') && (
              hasFinanceAccess ? (
                <AccountsDashboard
                  onNavigate={setCurrentTab}
                  userRole={simulatedRole}
                  userEmail={currentUserEmail}
                />
              ) : (
                <AccessRestricted
                  currentRole={simulatedRole}
                  onNavigateToDashboard={() => setCurrentTab('dashboard')}
                />
              )
            )}

            {currentTab === 'journal-entries' && (
              hasFinanceAccess ? (
                <JournalEntries
                  userEmail={currentUserEmail}
                />
              ) : (
                <AccessRestricted
                  currentRole={simulatedRole}
                  onNavigateToDashboard={() => setCurrentTab('dashboard')}
                />
              )
            )}

            {currentTab === 'chart-of-accounts' && (
              hasFinanceAccess ? (
                <ChartOfAccounts />
              ) : (
                <AccessRestricted
                  currentRole={simulatedRole}
                  onNavigateToDashboard={() => setCurrentTab('dashboard')}
                />
              )
            )}

            {currentTab === 'banking-reconciliation' && (
              hasFinanceAccess ? (
                <BankingReconciliation
                  userRole={simulatedRole}
                  userEmail={currentUserEmail}
                />
              ) : (
                <AccessRestricted
                  currentRole={simulatedRole}
                  onNavigateToDashboard={() => setCurrentTab('dashboard')}
                />
              )
            )}

            {currentTab === 'sales-receivables' && (
              hasFinanceAccess ? (
                <SalesReceivables
                  onOpenDocument={handleViewDocument}
                  userEmail={currentUserEmail}
                />
              ) : (
                <AccessRestricted
                  currentRole={simulatedRole}
                  onNavigateToDashboard={() => setCurrentTab('dashboard')}
                />
              )
            )}

            {currentTab === 'expenses' && (
              hasFinanceAccess ? (
                <Expenses
                  userEmail={currentUserEmail}
                />
              ) : (
                <AccessRestricted
                  currentRole={simulatedRole}
                  onNavigateToDashboard={() => setCurrentTab('dashboard')}
                />
              )
            )}

            {currentTab === 'suppliers' && (
              hasFinanceAccess ? (
                <Suppliers
                  onNewPurchaseForSupplier={() => setCurrentTab('purchases-payables')}
                />
              ) : (
                <AccessRestricted
                  currentRole={simulatedRole}
                  onNavigateToDashboard={() => setCurrentTab('dashboard')}
                />
              )
            )}

            {(currentTab === 'purchases-payables' || currentTab === 'finance-purchases') && (
              hasFinanceAccess ? (
                <Purchases
                  userEmail={currentUserEmail}
                />
              ) : (
                <AccessRestricted
                  currentRole={simulatedRole}
                  onNavigateToDashboard={() => setCurrentTab('dashboard')}
                />
              )
            )}

            {(currentTab === 'gst-tax' || currentTab === 'finance-gst') && (
              hasFinanceAccess ? (
                activeProfile && !activeProfile.gstin?.trim() ? (
                  <div className="glass-panel" style={{ padding: '1.5rem', maxWidth: '640px' }}>
                    <h2 style={{ margin: '0 0 0.5rem 0', fontSize: '1.1rem' }}>GST is not used for {activeProfile.name}</h2>
                    <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                      This company has no GSTIN in its profile, so it has no GST returns. Switch to a GST-registered company to see GST,
                      or add the GSTIN in Settings → Company Profile if this company registers for GST.
                    </p>
                  </div>
                ) : (
                  <GSTComplianceCenter />
                )
              ) : (
                <AccessRestricted
                  currentRole={simulatedRole}
                  onNavigateToDashboard={() => setCurrentTab('dashboard')}
                />
              )
            )}

            {currentTab === 'profit-loss' && (
              hasFinanceAccess ? (
                <ProfitAndLoss />
              ) : (
                <AccessRestricted
                  currentRole={simulatedRole}
                  onNavigateToDashboard={() => setCurrentTab('dashboard')}
                />
              )
            )}

            {currentTab === 'financial-reports' && (
              hasFinanceAccess ? (
                <FinancialReports
                  userRole={simulatedRole}
                  userEmail={currentUserEmail}
                />
              ) : (
                <AccessRestricted
                  currentRole={simulatedRole}
                  onNavigateToDashboard={() => setCurrentTab('dashboard')}
                />
              )
            )}

            {currentTab === 'leads' && (
              <Leads
                role={simulatedRole}
                userEmail={currentUserEmail}
                customers={customers}
                companyId={activeProfile?.id}
              />
            )}

            {currentTab === 'fleet' && activeProfile?.name === 'B2P International' && (
              <FleetManagement key={activeProfile.id} companyId={activeProfile.id} />
            )}

            {currentTab === 'calendar' && (
              <BookingCalendar
                role={simulatedRole}
                userEmail={currentUserEmail}
                profiles={profiles}
                activeProfile={activeProfile}
                onOpenLead={(id) => setGlobalLeadDetailId(id)}
              />
            )}

            {canUseMyDay && user && activeProfile && (
              <DayStartPopup
                userEmail={currentUserEmail}
                isOwnerOrAdmin={false}
                companyId={activeProfile.id}
                documents={documents}
                onOpenMyDay={() => setCurrentTab('my-day')}
              />
            )}

            {canUseMyDay && currentTab === 'my-day' && (
              <MyDay
                userEmail={currentUserEmail}
                isOwnerOrAdmin={false}
                companyId={activeProfile?.id}
                documents={documents}
                setCurrentTab={setCurrentTab}
              />
            )}

            {currentTab === 'follow-ups' && (
              <FollowUps
                canReviewFollowUps={isOwner || isItAdmin || (verifiedAccess.verified && isAdditionalFollowupReviewer(user?.email))}
                role={simulatedRole}
                userEmail={currentUserEmail}
                companyId={activeProfile?.id}
                onOpenLead={(id) => setGlobalLeadDetailId(id)}
              />
            )}

            {currentTab === 'whatsapp' && (
              <WhatsAppInbox
                userRole={simulatedRole}
                userEmail={currentUserEmail}
                userId={user?.id || (!isSupabaseConfigured() ? `local:${currentUserEmail}` : undefined)}
                companyId={activeProfile?.id}
                initialConversationId={selectedWhatsAppConvId}
                onOpenLead={(id) => setGlobalLeadDetailId(id)}
              />
            )}

            {currentTab === 'field-visits' && canReviewFieldVisits && (
              <FieldVisitReview
                companies={profiles.map(p => ({ id: p.id, name: p.name }))}
                activeCompanyId={activeProfile?.id || ''}
                knownLeads={activeProfile ? leadService.getLeads(activeProfile.id) : []}
              />
            )}


            {currentTab === 'reports' && (
              <Reports
                userRole={simulatedRole}
                userEmail={currentUserEmail}
              />
            )}

            {currentTab === 'email' && canUseEmail && (
              <EmailWorkspace key={`${user?.id}:${activeProfile?.id}`} activeProfile={activeProfile} />
            )}

            {currentTab === 'telecalling-entry' && (
              <TelecallingDailyEntry
                activeProfile={activeProfile}
                user={user}
                userRole={simulatedRole}
                initialPrefillEntry={callAgainEntry}
                onClearInitialPrefill={() => setCallAgainEntry(null)}
                onNavigateToDailyReport={() => setCurrentTab('telecalling-daily-report')}
              />
            )}

            {currentTab === 'telecalling-daily-report' && (
              <TelecallingDailyReport
                activeProfile={activeProfile}
                user={user}
                userRole={simulatedRole}
                onNavigateToEntry={() => setCurrentTab('telecalling-entry')}
                onCallAgain={(entry) => {
                  setCallAgainEntry(entry);
                  setCurrentTab('telecalling-entry');
                }}
              />
            )}

            {(currentTab === 'telecalling-weekly-report' || currentTab === 'telecalling-monthly-report') && (
              <TelecallingWeeklyReport
                key={currentTab}
                period={currentTab === 'telecalling-monthly-report' ? 'monthly' : 'weekly'}
                activeProfile={activeProfile}
                user={user}
                userRole={simulatedRole}
                onNavigateToDailyReport={() => setCurrentTab('telecalling-daily-report')}
              />
            )}

            {currentTab === 'sync-dashboard' && (
              <GoogleSyncDashboard
                role={simulatedRole}
                activeProfile={activeProfile}
                syncQueue={syncQueue}
                onRefreshQueue={() => activeProfile && getQueueStatusForCompany(activeProfile.id).then(setSyncQueue)}
              />
            )}

            {currentTab === 'customers' && (
              <Customers
                role={simulatedRole}
                activeProfile={activeProfile}
                onRefreshStats={() => loadData(activeProfile?.id)}
                preloadedCustomers={customers}
                onRefreshCustomers={() => {
                  if (activeProfile) dbService.getCustomers(activeProfile.id).then(setCustomers);
                }}
              />
            )}

            {currentTab === 'services' && (
              <Services
                role={simulatedRole}
                activeProfile={activeProfile}
                onRefreshStats={() => loadData(activeProfile?.id)}
                preloadedServices={services}
                onRefreshServices={() => {
                  if (activeProfile) {
                    dbService.getServices(activeProfile.id).then(setServices);
                  } else {
                    dbService.getServices().then(setServices);
                  }
                }}
              />
            )}

            {currentTab === 'settings' && (
              <Settings
                role={simulatedRole}
                profiles={profiles}
                activeProfile={activeProfile}
                onRefreshProfiles={loadData}
                user={user}
                onTestSaturdayReminder={() => setShowSaturdayBackupReminder(true)}
                currentTheme={theme}
                onSelectTheme={handleSelectTheme}
              />
            )}
          </>
        )}
        </Suspense>
      </main>

      {/* Add Profile modal triggered from Sidebar */}
      {showAddProfileModal && (
        <div className="modal-overlay">
          <div className="modal-content animate-fade-in">
            <h3 style={{ fontSize: '1.25rem', marginBottom: '1.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem' }}>
              Add Company Profile
            </h3>
            <form onSubmit={handleAddProfile} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <div className="form-group">
                <label className="form-label" htmlFor="m-name">Company Name *</label>
                <input
                  id="m-name"
                  type="text"
                  required
                  placeholder="e.g. Acme Services Ltd"
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="m-curr">Billing Currency</label>
                <select
                  id="m-curr"
                  value={newProfileCurrency}
                  onChange={(e) => setNewProfileCurrency(e.target.value)}
                >
                  <option value="INR">INR (₹) - Indian Rupee</option>
                  <option value="USD">USD ($) - US Dollar</option>
                </select>
              </div>

              <div className="btn-row" style={{ marginTop: '1rem' }}>
                <button type="button" onClick={() => setShowAddProfileModal(false)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Create Profile
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Password Reset Modal triggered on recovery link landing */}
      {showPasswordResetModal && (
        <div className="modal-overlay" style={{ zIndex: 1000 }}>
          <div className="modal-content animate-fade-in" style={{ maxWidth: '400px' }}>
            <h3 style={{ fontSize: '1.25rem', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem' }}>
              Update Password
            </h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '1.25rem' }}>
              Your email recovery link has been verified. Please enter a new password below to update your account.
            </p>
            <form onSubmit={handlePasswordReset} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <div className="form-group">
                <label className="form-label" htmlFor="new-password">New Password</label>
                <input
                  id="new-password"
                  type="password"
                  required
                  placeholder="Minimum 6 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div className="btn-row" style={{ marginTop: '1rem' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowPasswordResetModal(false)}
                  disabled={resetLoading}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={resetLoading}
                >
                  {resetLoading ? 'Saving...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Global Search Modal */}
      <Suspense fallback={null}>
      {globalSearchOpen && (
        <GlobalSearchModal
          isOpen={globalSearchOpen}
          onClose={() => setGlobalSearchOpen(false)}
          onSelectLead={(id) => setGlobalLeadDetailId(id)}
          onSelectTab={(t) => setCurrentTab(t)}
        />
      )}
      </Suspense>

      {/* Global Lead Detail Viewer (when clicked from search or notifications) */}
      <Suspense fallback={null}>
      {globalLeadDetailId && (
        <LeadDetailModal
          lead={leadService.getLeadById(globalLeadDetailId)}
          isOpen={!!globalLeadDetailId}
          onClose={() => setGlobalLeadDetailId(null)}
          onEdit={() => {}}
          onUpdated={() => {}}
          userRole={simulatedRole}
          userEmail={`${simulatedRole}@b2p.com`}
        />
      )}
      </Suspense>

      {/* Theme Selector Modal */}
      <ThemeSelectorModal
        isOpen={themeModalOpen}
        onClose={() => setThemeModalOpen(false)}
        currentTheme={theme}
        onSelectTheme={handleSelectTheme}
      />

    </div>
  );
}

export default App;
