import React, { useState, useEffect, useRef, Component } from 'react';

// Error Boundary to prevent full-page white-screen crashes
export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: 'system-ui, sans-serif',
          padding: '2rem',
          textAlign: 'center',
          backgroundColor: '#f8fafc'
        }}>
          <div style={{
            backgroundColor: '#fff',
            border: '1px solid #e2e8f0',
            borderRadius: '12px',
            padding: '2rem',
            maxWidth: '420px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.06)'
          }}>
            <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>⚠️</div>
            <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.25rem', color: '#0f172a' }}>Something went wrong</h2>
            <p style={{ color: '#64748b', fontSize: '14px', margin: '0 0 1.25rem' }}>
              An unexpected error occurred. Please reload the app.
            </p>
            <button
              onClick={() => window.location.reload()}
              style={{
                backgroundColor: '#f97316',
                color: '#fff',
                border: 'none',
                padding: '0.7rem 1.5rem',
                borderRadius: '8px',
                fontSize: '14px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// API Fetch wrapper — attaches JWT tokens and handles 401 auto-logout
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '';

const apiFetch = async (url, options = {}) => {
  const token = localStorage.getItem('sbt_session_token');
  const headers = { ...options.headers };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const targetUrl = url.startsWith('/api') ? `${API_BASE_URL}${url}` : url;

  const res = await fetch(targetUrl, {
    ...options,
    headers
  });

  if (res.status === 401 && token) {
    // Token expired or invalid — clear session and reload to login
    localStorage.removeItem('sbt_session_user');
    localStorage.removeItem('sbt_session_role');
    localStorage.removeItem('sbt_session_token');
    window.location.reload();
  }

  return res;
};

// Compression Utility
const compressImage = (file) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;

        const MAX_WIDTH = 800;
        if (width > MAX_WIDTH) {
          height = (height * MAX_WIDTH) / width;
          width = MAX_WIDTH;
        }

        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            if (blob) {
              const compressedFile = new File([blob], file.name.replace(/\.[^/.]+$/, "") + ".jpg", {
                type: 'image/jpeg',
                lastModified: Date.now()
              });
              resolve(compressedFile);
            } else {
              reject(new Error('Compression blob generation failed'));
            }
          },
          'image/jpeg',
          0.70 // 70% quality yields highly readable chits under 100KB
        );
      };
      img.onerror = (err) => reject(err);
    };
    reader.onerror = (err) => reject(err);
  });
};

// IndexedDB Database Manager for Offline Queueing
const openDB = () => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('SiteBillTrackerDB', 2);
    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('offline_expenses')) {
        db.createObjectStore('offline_expenses', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('offline_income')) {
        db.createObjectStore('offline_income', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('offline_expenditures')) {
        db.createObjectStore('offline_expenditures', { keyPath: 'id' });
      }
    };
    request.onsuccess = (e) => resolve(e.target.result);
    request.onerror = (e) => reject(e.target.error);
  });
};

const saveOfflineItem = async (storeName, item) => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.put(item);
    request.onsuccess = () => resolve();
    request.onerror = (e) => reject(e.target.error);
  });
};

const getOfflineItems = async (storeName) => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.getAll();
    request.onsuccess = (e) => resolve(e.target.result);
    request.onerror = (e) => reject(e.target.error);
  });
};

const deleteOfflineItem = async (storeName, id) => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = (e) => reject(e.target.error);
  });
};

const sha256 = async (message) => {
  const msgBuffer = new TextEncoder().encode(message);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
};

// Today's date in the phone's own timezone (IST), as YYYY-MM-DD.
// toISOString() uses UTC, which is still "yesterday" between 12:00 and 5:30 AM IST.
const localDateStr = (d = new Date()) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

// Unique id for each new entry. Used as the offline queue key and sent to the
// server as client_id, so a retried entry is never saved twice.
const newClientId = () => {
  const rand = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  return `offline-${rand}`;
};

export default function App() {
  const todayStr = localDateStr();
  const CUTOFF_DATE = '2026-11-07'; // Logs on or before this date are bundled into "Older Logs"
  const matchesCutoff = (item, includeOlder = false) => {
    if (includeOlder) {
      return !!(item.date && item.date <= CUTOFF_DATE);
    }
    return !item.date || item.date > CUTOFF_DATE;
  };

  // Routing State: 'role-select', 'supervisor-login', 'supervisor-dashboard', 'admin-login', 'admin-dashboard'
  const [screen, setScreen] = useState('role-select');
  const [offlineCount, setOfflineCount] = useState(0);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [supervisorUser, setSupervisorUser] = useState(null);

  // Lists & Config data
  const [supervisors, setSupervisors] = useState([]);
  const [adminExists, setAdminExists] = useState(false);
  const [activeTab, setActiveTab] = useState('logs'); // 'logs', 'admin-logs', 'supervisors', 'labourers'
  const [adminLogsTab, setAdminLogsTab] = useState('income'); // 'income', 'expenditure', 'bills'

  // Admin's own unified logs state (Company & Personal)
  const [adminSection, setAdminSection] = useState('company'); // 'company' or 'personal'
  const [adminUnifiedLogs, setAdminUnifiedLogs] = useState([]);

  // Form states for Admin's standalone log book (tags only — does NOT affect supervisor/labourer accounts)
  const [adminEntryType, setAdminEntryType] = useState('out'); // 'out' (Money Out / Spent) or 'in' (Money In / Received)
  const [adminLogAmount, setAdminLogAmount] = useState('');
  const [adminLogDate, setAdminLogDate] = useState(() => localDateStr());
  const [adminLogNote, setAdminLogNote] = useState('');
  const [adminLogSubType, setAdminLogSubType] = useState('general'); // 'general', 'labour', 'supervisor'
  const [adminLogLabourerId, setAdminLogLabourerId] = useState('');
  const [adminLogLabourerName, setAdminLogLabourerName] = useState('');
  const [adminLogSupervisorId, setAdminLogSupervisorId] = useState('');
  const [adminLogRawFile, setAdminLogRawFile] = useState(null);
  const [adminLogPreviewUrl, setAdminLogPreviewUrl] = useState('');

  // Navigation & filter states
  const [selectedAdminMyMonth, setSelectedAdminMyMonth] = useState(null);
  const [adminMySearch, setAdminMySearch] = useState('');
  const [adminMyFilterType, setAdminMyFilterType] = useState('all'); // 'all', 'in', 'out'
  const [adminMyDeleteLog, setAdminMyDeleteLog] = useState(null);

  // Admin Setup & Login form states
  const [adminPin, setAdminPin] = useState('');
  const [confirmAdminPin, setConfirmAdminPin] = useState('');

  // Supervisor Login states
  const [selectedSupId, setSelectedSupId] = useState('');
  const [supPin, setSupPin] = useState('');

  // Supervisor Form states
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(() => localDateStr());
  const [rawFile, setRawFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');

  // Admin view states
  const [expenses, setExpenses] = useState([]);
  const [selectedAdminSup, setSelectedAdminSup] = useState(null); // Selected supervisor { id, name }
  const [filterDate, setFilterDate] = useState(''); // Specific date filter YYYY-MM-DD
  const [filterStatus, setFilterStatus] = useState('all'); // 'all', 'pending', 'verified'
  const [expFilterLabourerId, setExpFilterLabourerId] = useState('all'); // 'all', 'general', or specific labourer id
  const [expFilterOtherSearch, setExpFilterOtherSearch] = useState('');
  const [expFilterStatus, setExpFilterStatus] = useState('all'); // 'all', 'pending', 'verified'

  // Common UI states
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [notification, setNotification] = useState({ show: false, type: '', message: '' });
  const [confirmModal, setConfirmModal] = useState(null);
  const [selectedPhoto, setSelectedPhoto] = useState(null); // Full photo modal state

  // Supervisor management form
  const [newSupName, setNewSupName] = useState('');
  const [newSupPin, setNewSupPin] = useState('');
  const [editingSupervisorPinId, setEditingSupervisorPinId] = useState(null);
  const [newSupervisorPinForEdit, setNewSupervisorPinForEdit] = useState('');

  // Supervisor's own recent bills
  const [myRecentBills, setMyRecentBills] = useState([]);

  // Monthly navigation folder states
  const [selectedAdminMonth, setSelectedAdminMonth] = useState(null); // Selected month folder for Admin (e.g., 'July 2026')
  const [selectedSupervisorMonth, setSelectedSupervisorMonth] = useState(null); // Selected month folder for Supervisor (Bills)
  const [selectedSupervisorIncomeMonth, setSelectedSupervisorIncomeMonth] = useState(null);
  const [selectedSupervisorExpenditureMonth, setSelectedSupervisorExpenditureMonth] = useState(null);

  // Archive (Older Logs till Nov 7, 2026) Folder toggle states
  const [viewingOlderSupIncome, setViewingOlderSupIncome] = useState(false);
  const [viewingOlderSupExpenditure, setViewingOlderSupExpenditure] = useState(false);
  const [viewingOlderSupBills, setViewingOlderSupBills] = useState(false);
  const [viewingOlderAdminLogs, setViewingOlderAdminLogs] = useState(false);
  const [viewingOlderAdminSettlements, setViewingOlderAdminSettlements] = useState(false);
  const [viewingOlderSupSettlements, setViewingOlderSupSettlements] = useState(false);

  // Expenditure (Outflow) States
  const [supExpFilterLabourerId, setSupExpFilterLabourerId] = useState('all');
  const [supExpFilterOtherSearch, setSupExpFilterOtherSearch] = useState('');
  const [supExpFilterStatus, setSupExpFilterStatus] = useState('all');
  const [supExpFilterDate, setSupExpFilterDate] = useState('');
  const [isDeleteMode, setIsDeleteMode] = useState(false);
  const [deletingLog, setDeletingLog] = useState(null);

  // Income (Inflow) States
  const [supIncFilterSearch, setSupIncFilterSearch] = useState('');
  const [isIncDeleteMode, setIsIncDeleteMode] = useState(false);
  const [deletingIncLog, setDeletingIncLog] = useState(null);

  // Bills (Receipts) States
  const [supBillFilterStatus, setSupBillFilterStatus] = useState('all');
  const [supBillFilterSearch, setSupBillFilterSearch] = useState('');
  const [isBillDeleteMode, setIsBillDeleteMode] = useState(false);
  const [deletingBillLog, setDeletingBillLog] = useState(null);

  const [supervisorTab, setSupervisorTab] = useState('income'); // 'income', 'expenditure', 'bills'

  // Cash Book States
  const [labourers, setLabourers] = useState([]);
  const [incomeLogs, setIncomeLogs] = useState([]);
  const [expenditureLogs, setExpenditureLogs] = useState([]);
  const [settlements, setSettlements] = useState([]);
  const [salaryInputs, setSalaryInputs] = useState({});
  const [settlementModalData, setSettlementModalData] = useState(null);

  const executeSettlement = async (data) => {
    if (!data) return;
    setActionLoading(true);
    try {
      const res = await apiFetch('/api/settlements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supervisor_id: data.supervisorId,
          supervisor_name: data.supervisorName,
          month: data.report.month,
          salary: data.numericSalary,
          inflow: data.report.inflow,
          outflow: data.report.outflowTotal,
          cash_left: data.report.cashLeft,
          net_salary: data.calculatedNet
        })
      });
      if (res.ok) {
        triggerNotification('success', `Settled ${data.report.month}!`);
        setSettlementModalData(null);
        await fetchSettlements();
      } else {
        triggerNotification('error', 'Failed to save settlement.');
      }
    } catch (err) {
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleSettlementAmountReceived = async (supervisorId, month, nextReceived) => {
    setActionLoading(true);
    try {
      const res = await apiFetch('/api/settlements/amount-received', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supervisor_id: supervisorId,
          month,
          amount_received: nextReceived
        })
      });
      if (res.ok) {
        setSettlements(prev =>
          prev.map(s =>
            s.supervisor_id === supervisorId && s.month === month
              ? { ...s, amount_received: nextReceived }
              : s
          )
        );
        triggerNotification(
          'success',
          nextReceived ? `${month}: Marked as Amount Received` : `${month}: Marked as Amount Not Received`
        );
      } else {
        triggerNotification('error', 'Failed to update amount received status.');
      }
    } catch (err) {
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  // Supervisor Cash Book Forms
  const [incomeAmount, setIncomeAmount] = useState('');
  const [incomeDate, setIncomeDate] = useState(() => localDateStr());
  const [incomeNote, setIncomeNote] = useState('');

  const [expenditureAmount, setExpenditureAmount] = useState('');
  const [expenditureType, setExpenditureType] = useState('labour'); // 'labour' or 'general'
  const [selectedLabourerId, setSelectedLabourerId] = useState('');
  const [selectedToSupervisorId, setSelectedToSupervisorId] = useState('');
  const [otherLabourerName, setOtherLabourerName] = useState('');
  const [expenditureNote, setExpenditureNote] = useState('');
  const [expenditureDate, setExpenditureDate] = useState(() => localDateStr());

  // Admin Cash Book Forms
  const [newLabourerName, setNewLabourerName] = useState('');
  const [selectedLookupLabourerId, setSelectedLookupLabourerId] = useState('');
  const [lookupOtherSearch, setLookupOtherSearch] = useState('');
  const [lookupSupervisorFilter, setLookupSupervisorFilter] = useState('');




  const syncInProgressRef = useRef(false);
  const [failedSyncCount, setFailedSyncCount] = useState(0);

  const getAllQueuedItems = async () => {
    const [expQueue, incQueue, outflowQueue] = await Promise.all([
      getOfflineItems('offline_expenses'),
      getOfflineItems('offline_income'),
      getOfflineItems('offline_expenditures')
    ]);
    return { expQueue, incQueue, outflowQueue };
  };

  const refreshOfflineCounts = async () => {
    try {
      const { expQueue, incQueue, outflowQueue } = await getAllQueuedItems();
      const all = [...expQueue, ...incQueue, ...outflowQueue];
      setOfflineCount(all.length);
      setFailedSyncCount(all.filter(x => x.sync_error).length);
      return all;
    } catch (err) {
      console.error('Could not read offline queue:', err);
      return [];
    }
  };

  // Entries still waiting in IndexedDB, shaped like server rows so they show in lists and balances
  const loadQueuedLogs = async (supId) => {
    try {
      const { expQueue, incQueue, outflowQueue } = await getAllQueuedItems();
      const mine = (x) => x.supervisor_id === supId;
      const label = (item) => (item.sync_error ? `[Sync failed: ${item.sync_error}]` : '[Offline Pending Sync]');
      const base = (item) => ({
        id: item.id,
        supervisor_id: item.supervisor_id,
        supervisor_name: item.supervisor_name,
        amount: parseFloat(item.amount),
        date: item.date,
        note: `${label(item)} ${item.note || ''}`.trim(),
        created_at: item.created_at || '',
        verified: false,
        offline_pending: true,
        sync_error: item.sync_error || null
      });
      return {
        bills: expQueue.filter(mine).map(item => ({
          ...base(item),
          photo_url: item.fileBlob ? URL.createObjectURL(item.fileBlob) : ''
        })),
        income: incQueue.filter(mine).map(base),
        expenditures: outflowQueue.filter(mine).map(item => ({
          ...base(item),
          type: item.type,
          labourer_id: item.labourer_id || null,
          labourer_name: item.labourer_name || null,
          to_supervisor_id: item.to_supervisor_id || null,
          to_supervisor_name: item.to_supervisor_name || null
        }))
      };
    } catch (err) {
      console.error('Could not load queued entries:', err);
      return { bills: [], income: [], expenditures: [] };
    }
  };

  // Remove an entry that never reached the server (ids of queued entries start with "offline-")
  const discardQueuedItem = async (storeName, id) => {
    if (!String(id).startsWith('offline-')) return false;
    try {
      await deleteOfflineItem(storeName, id);
      const notId = (x) => x.id !== id;
      setIncomeLogs(prev => prev.filter(notId));
      setExpenditureLogs(prev => prev.filter(notId));
      setMyRecentBills(prev => prev.filter(notId));
      setExpenses(prev => prev.filter(notId));
      await refreshOfflineCounts();
      triggerNotification('success', 'Unsynced entry removed.');
    } catch (err) {
      triggerNotification('error', 'Could not remove unsynced entry.');
    } finally {
      setActionLoading(false);
    }
    return true;
  };

  // 4xx errors (bad data, settled month, ...) won't succeed by retrying
  const isPermanentFailure = (status) => status >= 400 && status < 500 && ![401, 408, 429].includes(status);

  const syncOfflineQueue = async (opts = {}) => {
    const manual = !!(opts && opts.manual);
    if (syncInProgressRef.current) return;

    const token = localStorage.getItem('sbt_session_token');
    if (!token || token === 'offline-token' || !navigator.onLine) {
      await refreshOfflineCounts();
      if (manual) {
        triggerNotification('info', navigator.onLine
          ? 'Please log out and log in again while online to sync.'
          : 'Still offline. Entries will sync when the connection is back.');
      }
      return;
    }

    syncInProgressRef.current = true;
    let successCount = 0;
    const failures = [];

    try {
      const { expQueue, incQueue, outflowQueue } = await getAllQueuedItems();
      // Automatic syncs skip entries the server already rejected; "Sync Now" retries them
      const pick = (queue) => queue.filter(item => manual || !item.sync_error);
      const incItems = pick(incQueue);
      const outItems = pick(outflowQueue);
      const billItems = pick(expQueue);
      const totalToSync = incItems.length + outItems.length + billItems.length;
      if (totalToSync === 0) return;

      setSyncingOffline(true);
      if (manual) triggerNotification('info', `Syncing ${totalToSync} offline log(s)...`);

      const sendItem = async (storeName, item, makeRequest) => {
        const res = await makeRequest(); // throws on network failure → stop, retry later
        if (res.ok) {
          await deleteOfflineItem(storeName, item.id);
          successCount++;
          return;
        }
        if (isPermanentFailure(res.status)) {
          const body = await res.json().catch(() => ({}));
          const msg = body.error || `Server rejected entry (${res.status})`;
          await saveOfflineItem(storeName, { ...item, sync_error: msg });
          failures.push(msg);
          return;
        }
        throw new Error(`Server error ${res.status}`); // 5xx / 401 → stop, retry later
      };

      // The entry's queue id doubles as client_id so the server can drop repeats
      for (const item of incItems) {
        await sendItem('offline_income', item, () => apiFetch('/api/income', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id: item.id,
            supervisor_id: item.supervisor_id,
            supervisor_name: item.supervisor_name,
            amount: item.amount,
            date: item.date,
            note: item.note
          })
        }));
      }

      for (const item of outItems) {
        await sendItem('offline_expenditures', item, () => apiFetch('/api/expenditures', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id: item.id,
            supervisor_id: item.supervisor_id,
            supervisor_name: item.supervisor_name,
            amount: item.amount,
            type: item.type,
            labourer_id: item.labourer_id,
            labourer_name: item.labourer_name,
            to_supervisor_id: item.to_supervisor_id,
            to_supervisor_name: item.to_supervisor_name,
            note: item.note,
            date: item.date
          })
        }));
      }

      for (const item of billItems) {
        await sendItem('offline_expenses', item, () => {
          const formData = new FormData();
          formData.append('client_id', item.id);
          formData.append('supervisor_id', item.supervisor_id);
          formData.append('supervisor_name', item.supervisor_name);
          formData.append('amount', item.amount);
          formData.append('note', item.note || '');
          formData.append('date', item.date);
          formData.append('file', new File([item.fileBlob], item.fileName, { type: item.fileType }));
          return apiFetch('/api/expenses', { method: 'POST', body: formData });
        });
      }
    } catch (err) {
      console.warn('Offline sync paused, will retry later:', err.message);
    } finally {
      syncInProgressRef.current = false;
      setSyncingOffline(false);
      await refreshOfflineCounts();
    }

    if (failures.length > 0) {
      triggerNotification('error', `${failures.length} offline entr${failures.length === 1 ? 'y' : 'ies'} could not be saved: ${failures[0]}`);
    } else if (successCount > 0) {
      triggerNotification('success', `Successfully synced ${successCount} record(s)!`);
    }

    if (successCount > 0 || failures.length > 0) {
      const savedRole = localStorage.getItem('sbt_session_role');
      const savedUser = localStorage.getItem('sbt_session_user');
      if (savedRole === 'supervisor' && savedUser) {
        const parsed = JSON.parse(savedUser);
        fetchSupervisorRecentBills(parsed.id);
        fetchSupervisorCashBookData(parsed.id);
      }
    }
  };

  useEffect(() => {
    refreshOfflineCounts().then(all => {
      if (all.length > 0 && navigator.onLine) {
        syncOfflineQueue();
      }
    });

    const handleOnlineStatus = () => {
      if (navigator.onLine) {
        syncOfflineQueue();
      }
    };

    // Retry periodically in case the server was briefly down
    const retryTimer = setInterval(() => {
      if (navigator.onLine) syncOfflineQueue();
    }, 2 * 60 * 1000);

    window.addEventListener('online', handleOnlineStatus);
    return () => {
      window.removeEventListener('online', handleOnlineStatus);
      clearInterval(retryTimer);
    };
  }, []);

  // Fetch initial configs on mount
  useEffect(() => {
    fetchSupervisors();
    checkAdminConfig();

    // Auto-restore session based on role
    const savedRole = localStorage.getItem('sbt_session_role');
    if (savedRole === 'supervisor') {
      const savedUser = localStorage.getItem('sbt_session_user');
      if (savedUser) {
        const parsed = JSON.parse(savedUser);
        setSupervisorUser(parsed);
        setScreen('supervisor-dashboard');
        setSupervisorTab('income');
        fetchSupervisorRecentBills(parsed.id);
        fetchSupervisorCashBookData(parsed.id);
      }
    } else if (savedRole === 'admin') {
      setScreen('admin-dashboard');
      fetchAdminCashBookData();
    }
  }, []);

  const navStateRef = useRef(null);
  const notifTimerRef = useRef(null);

  // Sync state changes to browser history
  useEffect(() => {
    // Determine the current navigation state footprint
    const currentState = {
      screen,
      selectedSupervisorExpenditureMonth,
      deletingLogId: deletingLog ? deletingLog.id : null,
      selectedSupervisorIncomeMonth,
      deletingIncLogId: deletingIncLog ? deletingIncLog.id : null,
      selectedSupervisorMonth,
      deletingBillLogId: deletingBillLog ? deletingBillLog.id : null,
      selectedAdminSupId: selectedAdminSup ? selectedAdminSup.id : null,
      selectedAdminMonth,
      selectedAdminMyMonth,
      viewingOlderSupIncome,
      viewingOlderSupExpenditure,
      viewingOlderSupBills,
      viewingOlderAdminLogs,
      viewingOlderAdminSettlements,
      viewingOlderSupSettlements,
    };

    // Initialize ref on first run to point to replaced initial state
    if (!navStateRef.current) {
      navStateRef.current = currentState;
      window.history.replaceState(currentState, '');
      return;
    }

    // Skip pushing duplicate entries
    if (JSON.stringify(navStateRef.current) === JSON.stringify(currentState)) {
      return;
    }

    const prevScreen = navStateRef.current ? navStateRef.current.screen : null;
    const isLoginTransition = prevScreen === 'role-selection' || prevScreen === 'supervisor-login' || prevScreen === 'admin-login';

    navStateRef.current = currentState;
    if (isLoginTransition || currentState.screen === 'role-selection' || currentState.screen === 'supervisor-login' || currentState.screen === 'admin-login') {
      window.history.replaceState(currentState, '');
    } else {
      window.history.pushState(currentState, '');
    }
  }, [
    screen,
    selectedSupervisorExpenditureMonth,
    deletingLog,
    selectedSupervisorIncomeMonth,
    deletingIncLog,
    selectedSupervisorMonth,
    deletingBillLog,
    selectedAdminSup,
    selectedAdminMonth,
    selectedAdminMyMonth,
    viewingOlderSupIncome,
    viewingOlderSupExpenditure,
    viewingOlderSupBills,
    viewingOlderAdminLogs,
    viewingOlderAdminSettlements,
    viewingOlderSupSettlements,
  ]);

  // Handle hardware/mobile back button presses (popstate event)
  useEffect(() => {
    const handlePopState = (event) => {
      const state = event.state;
      if (!state) return;

      const savedRole = localStorage.getItem('sbt_session_role');
      if (savedRole && (state.screen === 'role-selection' || state.screen === 'supervisor-login' || state.screen === 'admin-login')) {
        const dashboardScreen = savedRole === 'admin' ? 'admin-dashboard' : 'supervisor-dashboard';
        window.history.pushState({ ...state, screen: dashboardScreen }, '');
        setScreen(dashboardScreen);
        return;
      }

      navStateRef.current = state;

      // Restore simple screen and month variables
      setScreen(state.screen);
      setSelectedSupervisorExpenditureMonth(state.selectedSupervisorExpenditureMonth);
      setSelectedSupervisorIncomeMonth(state.selectedSupervisorIncomeMonth);
      setSelectedSupervisorMonth(state.selectedSupervisorMonth);
      setSelectedAdminMonth(state.selectedAdminMonth);
      setSelectedAdminMyMonth(state.selectedAdminMyMonth || null);
      setViewingOlderSupIncome(!!state.viewingOlderSupIncome);
      setViewingOlderSupExpenditure(!!state.viewingOlderSupExpenditure);
      setViewingOlderSupBills(!!state.viewingOlderSupBills);
      setViewingOlderAdminLogs(!!state.viewingOlderAdminLogs);
      setViewingOlderAdminSettlements(!!state.viewingOlderAdminSettlements);
      setViewingOlderSupSettlements(!!state.viewingOlderSupSettlements);

      // Restore deletingLog from loaded list if available
      if (state.deletingLogId) {
        const found = expenditureLogs.find(x => x.id === state.deletingLogId);
        setDeletingLog(found || null);
      } else {
        setDeletingLog(null);
      }

      // Restore deletingIncLog
      if (state.deletingIncLogId) {
        const found = incomeLogs.find(x => x.id === state.deletingIncLogId);
        setDeletingIncLog(found || null);
      } else {
        setDeletingIncLog(null);
      }

      // Restore deletingBillLog
      if (state.deletingBillLogId) {
        const found = myRecentBills.find(x => x.id === state.deletingBillLogId);
        setDeletingBillLog(found || null);
      } else {
        setDeletingBillLog(null);
      }

      // Restore selectedAdminSup
      if (state.selectedAdminSupId) {
        const found = supervisors.find(x => x.id === state.selectedAdminSupId);
        setSelectedAdminSup(found || null);
      } else {
        setSelectedAdminSup(null);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [expenditureLogs, incomeLogs, myRecentBills, supervisors]);

  const triggerNotification = (type, message) => {
    clearTimeout(notifTimerRef.current);
    setNotification({ show: true, type, message });
    notifTimerRef.current = setTimeout(() => {
      setNotification({ show: false, type: '', message: '' });
    }, 4000);
  };

  const checkAdminConfig = async () => {
    try {
      const res = await apiFetch('/api/admin/config');
      if (res.ok) {
        const data = await res.json();
        setAdminExists(data.exists);
      }
    } catch (err) {
      console.error('Error checking admin config:', err);
    }
  };

  const fetchSupervisors = async () => {
    try {
      const res = await apiFetch('/api/supervisors');
      if (res.ok) {
        const data = await res.json();
        setSupervisors(data);
        localStorage.setItem('sbt_supervisors', JSON.stringify(data));
      }
    } catch (err) {
      console.error('Error fetching supervisors list:', err);
      const cached = localStorage.getItem('sbt_supervisors');
      if (cached) {
        setSupervisors(JSON.parse(cached));
      }
    }
  };

  const fetchExpensesList = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/expenses');
      if (res.ok) {
        const data = await res.json();
        setExpenses(data);
      }
    } catch (err) {
      console.error('Error fetching expenses:', err);
    } finally {
      setLoading(false);
    }
  };


  const fetchLabourers = async () => {
    try {
      const res = await apiFetch('/api/labourers');
      if (res.ok) {
        const data = await res.json();
        setLabourers(data);
        localStorage.setItem('sbt_labourers', JSON.stringify(data));
      }
    } catch (err) {
      console.error('fetchLabourers error:', err);
      const cached = localStorage.getItem('sbt_labourers');
      if (cached) {
        setLabourers(JSON.parse(cached));
      }
    }
  };

  const fetchSettlements = async () => {
    try {
      const res = await apiFetch('/api/settlements');
      if (res.ok) {
        const data = await res.json();
        setSettlements(data);
      }
    } catch (err) {
      console.error('fetchSettlements error:', err);
    }
  };

  // Throws if any response failed, so callers fall back to cached data instead of showing ₹0
  const readAllJson = async (responses) => {
    const failed = responses.find(r => !r.ok);
    if (failed) throw new Error(`Server returned ${failed.status}`);
    return Promise.all(responses.map(r => r.json()));
  };

  const fetchSupervisorCashBookData = async (supId) => {
    setLoading(true);
    const queued = await loadQueuedLogs(supId);
    try {
      const responses = await Promise.all([
        apiFetch('/api/expenses'),
        apiFetch('/api/labourers'),
        apiFetch('/api/settlements'),
        apiFetch(`/api/income?supervisor_id=${supId}`),
        apiFetch(`/api/expenditures?supervisor_id=${supId}`)
      ]);
      const [expList, labs, sets, incomeData, expData] = await readAllJson(responses);

      setExpenses([...expList, ...queued.bills]);
      setLabourers(labs);
      setSettlements(sets);
      setIncomeLogs([...incomeData, ...queued.income]);
      setExpenditureLogs([...expData, ...queued.expenditures]);

      localStorage.setItem(`sbt_expenses`, JSON.stringify(expList));
      localStorage.setItem(`sbt_labourers`, JSON.stringify(labs));
      localStorage.setItem(`sbt_settlements`, JSON.stringify(sets));
      localStorage.setItem(`sbt_income_${supId}`, JSON.stringify(incomeData));
      localStorage.setItem(`sbt_expenditures_${supId}`, JSON.stringify(expData));
    } catch (err) {
      console.error('fetchSupervisorCashBookData error:', err);
      const readCache = (key) => {
        try {
          const raw = localStorage.getItem(key);
          return raw ? JSON.parse(raw) : null;
        } catch {
          return null;
        }
      };
      const cachedExpenses = readCache(`sbt_expenses`);
      const cachedLabourers = readCache(`sbt_labourers`);
      const cachedSettlements = readCache(`sbt_settlements`);
      const cachedIncome = readCache(`sbt_income_${supId}`);
      const cachedExp = readCache(`sbt_expenditures_${supId}`);

      if (cachedExpenses) setExpenses([...cachedExpenses.filter(b => b.supervisor_id === supId), ...queued.bills]);
      if (cachedLabourers) setLabourers(cachedLabourers);
      if (cachedSettlements) setSettlements(cachedSettlements);
      if (cachedIncome) setIncomeLogs([...cachedIncome, ...queued.income]);
      if (cachedExp) setExpenditureLogs([...cachedExp, ...queued.expenditures]);

      if (navigator.onLine) {
        triggerNotification('error', 'Could not load latest data. Showing last saved copy.');
      }
    } finally {
      setLoading(false);
    }
  };

  const fetchAdminCashBookData = async () => {
    setLoading(true);
    try {
      const responses = await Promise.all([
        apiFetch('/api/expenses'),
        apiFetch('/api/labourers'),
        apiFetch('/api/settlements'),
        apiFetch('/api/income'),
        apiFetch('/api/expenditures'),
        apiFetch('/api/admin/logs')
      ]);
      const [expList, labs, sets, incomeData, expData, adminLogsData] = await readAllJson(responses);

      setExpenses(expList);
      setLabourers(labs);
      setSettlements(sets);
      setIncomeLogs(incomeData);
      setExpenditureLogs(expData);
      setAdminUnifiedLogs(adminLogsData);
    } catch (err) {
      // Keep whatever was already on screen rather than replacing it with empty lists
      console.error('fetchAdminCashBookData error:', err);
      triggerNotification('error', 'Could not load latest data. Please refresh before verifying or settling.');
    } finally {
      setLoading(false);
    }
  };

  const getAdminUnifiedMonthlyStats = (section) => {
    const secLogs = adminUnifiedLogs.filter(l => (l.category || 'company') === section);

    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];

    const getMonthName = (dateStr) => {
      if (!dateStr) return null;
      const parts = dateStr.split('-');
      if (parts.length < 2) return null;
      const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
      return dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    };

    const parseMonthYearString = (myStr) => {
      const parts = myStr.split(' ');
      const mIndex = monthNames.indexOf(parts[0]);
      const year = parseInt(parts[1], 10);
      return new Date(year, mIndex, 1);
    };

    const allMonthsSet = new Set();
    secLogs.forEach(l => { const m = getMonthName(l.date); if (m) allMonthsSet.add(m); });
    const nowMonth = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' });
    allMonthsSet.add(nowMonth);

    const sortedMonths = Array.from(allMonthsSet).sort((a, b) => {
      return parseMonthYearString(a).getTime() - parseMonthYearString(b).getTime();
    });

    let runningOpeningBalance = 0;
    const monthlyReports = [];

    for (const monthStr of sortedMonths) {
      const monthItems = secLogs.filter(l => getMonthName(l.date) === monthStr);
      const totalIn = monthItems.filter(l => l.entry_type === 'in').reduce((s, l) => s + (parseFloat(l.amount) || 0), 0);
      const totalOut = monthItems.filter(l => l.entry_type === 'out').reduce((s, l) => s + (parseFloat(l.amount) || 0), 0);
      const closingBalance = runningOpeningBalance + totalIn - totalOut;

      monthlyReports.push({
        month: monthStr,
        openingBalance: runningOpeningBalance,
        totalIn,
        totalOut,
        balance: closingBalance,
        count: monthItems.length
      });

      runningOpeningBalance = closingBalance;
    }

    return { monthlyReports, currentBalance: runningOpeningBalance };
  };

  const handleAdminLogFileChange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setLoading(true);
    try {
      const compressed = await compressImage(file);
      setAdminLogRawFile(compressed);
      const reader = new FileReader();
      reader.onloadend = () => {
        setAdminLogPreviewUrl(reader.result);
      };
      reader.readAsDataURL(compressed);
    } catch (err) {
      console.error('Image compression failed:', err);
      triggerNotification('error', 'Could not compress image.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminLogSubmit = async (e) => {
    e.preventDefault();
    if (!adminLogAmount || parseFloat(adminLogAmount) <= 0) {
      triggerNotification('error', 'Please enter a valid amount.');
      return;
    }

    // Resolve names for tagging (stored in YOUR log only — never touches their accounts)
    let labourerName = null;
    if (adminSection === 'company' && adminEntryType === 'out' && adminLogSubType === 'labour') {
      labourerName = adminLogLabourerName.trim() || null;
    }

    let toSupName = null;
    if (adminSection === 'company' && adminEntryType === 'out' && adminLogSubType === 'supervisor') {
      if (!adminLogSupervisorId) {
        triggerNotification('error', 'Please select a supervisor.');
        return;
      }
      const sup = supervisors.find(s => s.id === adminLogSupervisorId);
      toSupName = sup ? sup.name : null;
    }

    setActionLoading(true);
    try {
      const formData = new FormData();
      formData.append('category', adminSection);
      formData.append('entry_type', adminEntryType);
      formData.append('amount', adminLogAmount);
      formData.append('date', adminLogDate);
      formData.append('note', adminLogNote);
      formData.append('sub_type', adminSection === 'company' && adminEntryType === 'out' ? adminLogSubType : 'general');
      if (labourerName) formData.append('labourer_name', labourerName);
      if (adminLogSupervisorId) formData.append('to_supervisor_id', adminLogSupervisorId);
      if (toSupName) formData.append('to_supervisor_name', toSupName);
      if (adminLogRawFile) {
        formData.append('file', adminLogRawFile);
      }

      const res = await apiFetch('/api/admin/logs', {
        method: 'POST',
        body: formData
      });

      if (res.ok) {
        const newRecord = await res.json();
        setAdminUnifiedLogs(prev => [newRecord, ...prev]);
        setAdminLogAmount('');
        setAdminLogNote('');
        setAdminLogLabourerId('');
        setAdminLogLabourerName('');
        setAdminLogSupervisorId('');
        setAdminLogRawFile(null);
        setAdminLogPreviewUrl('');
        triggerNotification('success', 'Log entry saved.');
      } else {
        const err = await res.json().catch(() => ({}));
        triggerNotification('error', err.error || 'Failed to save log.');
      }
    } catch (err) {
      triggerNotification('error', 'Network error.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleAdminDeleteUnifiedLog = async (id) => {
    setActionLoading(true);
    try {
      const res = await apiFetch(`/api/admin/logs/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setAdminUnifiedLogs(prev => prev.filter(x => x.id !== id));
        setAdminMyDeleteLog(null);
        triggerNotification('success', 'Log entry deleted.');
      } else {
        triggerNotification('error', 'Failed to delete log.');
      }
    } catch (err) {
      triggerNotification('error', 'Network error.');
    } finally {
      setActionLoading(false);
    }
  };
  const getSupervisorMonthlySettlements = (supId, includeOlder = false) => {
    if (!supId) return { monthlyReports: [], currentInHandBalance: 0 };

    // If includeOlder is true, include logs on or before CUTOFF_DATE; otherwise only fresh logs after CUTOFF_DATE
    const supIncome = incomeLogs.filter(i => i.supervisor_id === supId && matchesCutoff(i, includeOlder));
    const supExpenditure = expenditureLogs.filter(e => e.supervisor_id === supId && matchesCutoff(e, includeOlder));
    const allBillsList = expenses.length > 0 ? expenses : myRecentBills;
    const supBills = allBillsList.filter(b => (b.supervisor_id === supId || (!b.supervisor_id && supervisorUser && supervisorUser.id === supId)) && matchesCutoff(b, includeOlder));
    const supSettlements = settlements.filter(s => s.supervisor_id === supId);

    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];

    const getMonthName = (dateStr) => {
      if (!dateStr) return null;
      const parts = dateStr.split('-');
      if (parts.length < 2) return null;
      const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
      return dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    };

    const parseMonthYearString = (myStr) => {
      const parts = myStr.split(' ');
      const mIndex = monthNames.indexOf(parts[0]);
      const year = parseInt(parts[1], 10);
      return new Date(year, mIndex, 1);
    };

    // Collect all unique months
    const allMonthsSet = new Set();
    supIncome.forEach(i => { const m = getMonthName(i.date); if (m) allMonthsSet.add(m); });
    supExpenditure.forEach(e => { const m = getMonthName(e.date); if (m) allMonthsSet.add(m); });
    supBills.forEach(b => { const m = getMonthName(b.date); if (m) allMonthsSet.add(m); });
    if (includeOlder) {
      supSettlements.forEach(s => { if (s.month) allMonthsSet.add(s.month); });
    }

    const sortedMonths = Array.from(allMonthsSet).sort((a, b) => {
      return parseMonthYearString(a).getTime() - parseMonthYearString(b).getTime();
    });

    let runningOpeningBalance = 0;
    const monthlyReports = [];

    for (const monthStr of sortedMonths) {
      const monthlyInflow = supIncome
        .filter(i => getMonthName(i.date) === monthStr)
        .reduce((sum, i) => sum + parseFloat(i.amount || 0), 0);

      const monthlyOutflowExpendList = supExpenditure.filter(e => getMonthName(e.date) === monthStr);
      const monthlyOutflowBillsList = supBills.filter(b => getMonthName(b.date) === monthStr);

      const monthlyOutflowExpend = monthlyOutflowExpendList.reduce((sum, e) => sum + parseFloat(e.amount || 0), 0);
      const monthlyOutflowBills = monthlyOutflowBillsList.reduce((sum, b) => sum + parseFloat(b.amount || 0), 0);

      const unverifiedExpenditures = monthlyOutflowExpendList.filter(e => !e.verified).length;
      const unverifiedBills = monthlyOutflowBillsList.filter(b => !b.verified).length;

      const totalSpent = monthlyOutflowExpend + monthlyOutflowBills;
      const closingBalance = runningOpeningBalance + monthlyInflow - totalSpent;

      const settlementRecord = (includeOlder && monthStr === 'November 2026')
        ? null
        : supSettlements.find(s => s.month === monthStr);
      const isSettled = !!settlementRecord;
      const salary = settlementRecord ? parseFloat(settlementRecord.salary) : 0;
      const netSalary = isSettled ? (closingBalance - salary) : 0;
      const amountReceived = !!(settlementRecord && settlementRecord.amount_received);

      monthlyReports.push({
        month: monthStr,
        openingBalance: runningOpeningBalance,
        inflow: monthlyInflow,
        outflowExpenditures: monthlyOutflowExpend,
        outflowBills: monthlyOutflowBills,
        outflowTotal: totalSpent,
        unverifiedExpenditures,
        unverifiedBills,
        cashLeft: closingBalance,
        isSettled,
        salary,
        netSalary,
        amountReceived,
        settlementRecord
      });

      if (isSettled) {
        runningOpeningBalance = Math.max(0, closingBalance - salary);
      } else {
        runningOpeningBalance = closingBalance;
      }
    }

    const totalIn = supIncome.reduce((sum, i) => sum + parseFloat(i.amount || 0), 0);
    const totalExpend = supExpenditure.reduce((sum, e) => sum + parseFloat(e.amount || 0), 0);
    const totalBills = supBills.reduce((sum, b) => sum + parseFloat(b.amount || 0), 0);
    const totalSettledSalaries = supSettlements.reduce((sum, s) => sum + parseFloat(s.salary || 0), 0);
    
    const lastReport = monthlyReports[monthlyReports.length - 1];
    const currentInHandBalance = lastReport ? (lastReport.isSettled ? Math.max(0, lastReport.cashLeft - lastReport.salary) : lastReport.cashLeft) : 0;

    return {
      monthlyReports,
      currentInHandBalance
    };
  };

  const fetchSupervisorRecentBills = async (supervisorId) => {
    try {
      const res = await apiFetch(`/api/expenses?supervisor_id=${supervisorId}`);
      if (!res.ok) throw new Error(`Server returned ${res.status}`);
      const data = await res.json();
      const queued = await loadQueuedLogs(supervisorId);
      setMyRecentBills([...queued.bills, ...data]);
      localStorage.setItem(`sbt_recent_bills_${supervisorId}`, JSON.stringify(data));
    } catch (err) {
      console.error('Error fetching recent bills:', err);
      const cached = localStorage.getItem(`sbt_recent_bills_${supervisorId}`);
      if (cached) {
        const queued = await loadQueuedLogs(supervisorId);
        setMyRecentBills([...queued.bills, ...JSON.parse(cached)]);
      }
    }
  };

  // Logouts
  const handleLogout = () => {
    setSupervisorUser(null);
    localStorage.removeItem('sbt_session_user');
    localStorage.removeItem('sbt_session_role');
    localStorage.removeItem('sbt_session_token');
    setScreen('role-select');
    // Clear forms
    setSelectedSupId('');
    setSupPin('');
    setAdminPin('');
    setConfirmAdminPin('');
    setSelectedAdminSup(null);
    setFilterDate('');
    setFilterStatus('all');
    setSelectedAdminMonth(null);
    setSelectedSupervisorMonth(null);
    setSelectedSupervisorIncomeMonth(null);
    setSelectedSupervisorExpenditureMonth(null);
    setSupervisorTab('income');
    setAdminLogsTab('income');
    setLabourers([]);
    setIncomeLogs([]);
    setExpenditureLogs([]);
    setIncomeAmount('');
    setIncomeNote('');
    setExpenditureAmount('');
    setExpenditureNote('');
    setNewLabourerName('');
    setSelectedLookupLabourerId('');
  };

  // -------------------------------------------------------------
  // HANDLERS
  // -------------------------------------------------------------

  // Admin PIN setup
  const handleAdminSetup = async (e) => {
    e.preventDefault();
    if (adminPin !== confirmAdminPin) {
      triggerNotification('error', 'PINs do not match.');
      return;
    }
    if (adminPin.length < 4) {
      triggerNotification('error', 'PIN must be at least 4 digits.');
      return;
    }
    setActionLoading(true);
    try {
      const res = await apiFetch('/api/admin/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPin })
      });
      if (res.ok) {
        triggerNotification('success', 'Admin PIN set successfully!');
        setAdminExists(true);
        setAdminPin('');
        setConfirmAdminPin('');
      } else {
        const err = await res.json().catch(() => ({}));
        triggerNotification('error', err.error || 'Setup failed.');
      }
    } catch (err) {
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  // Admin PIN login
  const handleAdminLogin = async (e) => {
    e.preventDefault();
    setActionLoading(true);
    try {
      const res = await apiFetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPin })
      });
      if (res.ok) {
        const data = await res.json();
        localStorage.setItem('sbt_session_role', 'admin');
        localStorage.setItem('sbt_session_token', data.token);
        setScreen('admin-dashboard');
        fetchAdminCashBookData();
        triggerNotification('success', 'Admin logged in.');
      } else {
        triggerNotification('error', 'Invalid Admin PIN.');
      }
    } catch (err) {
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  // Supervisor PIN login
  const handleSupervisorLogin = async (e) => {
    e.preventDefault();
    if (!selectedSupId || !supPin) {
      triggerNotification('error', 'Please select a supervisor and enter PIN.');
      return;
    }
    const sup = supervisors.find(s => s.id === selectedSupId);
    if (!sup) return;

    setActionLoading(true);

    const isOffline = !navigator.onLine;

    if (isOffline) {
      try {
        const pinHash = await sha256(supPin);
        const cachedHash = localStorage.getItem(`sbt_offline_pin_${sup.id}`);
        
        if (cachedHash && cachedHash === pinHash) {
          setSupervisorUser(sup);
          localStorage.setItem('sbt_session_role', 'supervisor');
          localStorage.setItem('sbt_session_user', JSON.stringify(sup));
          localStorage.setItem('sbt_session_token', 'offline-token');
          setScreen('supervisor-dashboard');
          setSupervisorTab('income');
          
          fetchSupervisorRecentBills(sup.id);
          fetchSupervisorCashBookData(sup.id);
          
          triggerNotification('success', `Welcome back, ${sup.name}! (Offline mode)`);
        } else {
          triggerNotification('error', 'Invalid PIN.');
        }
      } catch (err) {
        console.error('Offline authentication error:', err);
        triggerNotification('error', 'Verification failed.');
      } finally {
        setActionLoading(false);
      }
      return;
    }

    try {
      const res = await apiFetch('/api/supervisors/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: sup.name, pin: supPin })
      });
      if (res.ok) {
        const data = await res.json();
        setSupervisorUser(data.supervisor);
        localStorage.setItem('sbt_session_role', 'supervisor');
        localStorage.setItem('sbt_session_user', JSON.stringify(data.supervisor));
        localStorage.setItem('sbt_session_token', data.token);
        
        // Cache the PIN hash locally for offline login
        const pinHash = await sha256(supPin);
        localStorage.setItem(`sbt_offline_pin_${data.supervisor.id}`, pinHash);

        setScreen('supervisor-dashboard');
        setSupervisorTab('income');
        fetchSupervisorRecentBills(data.supervisor.id);
        fetchSupervisorCashBookData(data.supervisor.id);
        triggerNotification('success', `Welcome back, ${data.supervisor.name}!`);
        syncOfflineQueue();
      } else {
        triggerNotification('error', 'Invalid PIN.');
      }
    } catch (err) {
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  // File Change & Compress
  const handleFileChange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setLoading(true);
    try {
      // Compress immediately using browser canvas utility
      const compressed = await compressImage(file);
      setRawFile(compressed);

      // Load thumbnail preview
      const reader = new FileReader();
      reader.onloadend = () => {
        setPreviewUrl(reader.result);
      };
      reader.readAsDataURL(compressed);
    } catch (err) {
      console.error('Image compression failed:', err);
      triggerNotification('error', 'Could not compress image.');
    } finally {
      setLoading(false);
    }
  };

  // Submit expense record
  const handleExpenseSubmit = async (e) => {
    e.preventDefault();
    if (!rawFile) {
      triggerNotification('error', 'Please snap a bill photo.');
      return;
    }
    if (!amount || parseFloat(amount) <= 0) {
      triggerNotification('error', 'Please enter a valid amount.');
      return;
    }

    setActionLoading(true);
    
    const clientId = newClientId();
    const isOffline = !navigator.onLine;

    if (isOffline) {
      try {
        const offlineItem = {
          id: clientId,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: amount,
          note: note,
          date: date,
          fileName: rawFile.name || 'photo.jpg',
          fileType: rawFile.type || 'image/jpeg',
          fileBlob: rawFile
        };
        
        await saveOfflineItem('offline_expenses', offlineItem);
        
        const mockLog = {
          id: offlineItem.id,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: parseFloat(amount),
          note: `[Offline Pending Sync] ${note}`,
          date: date,
          photo_url: previewUrl || '',
          verified: false,
          offline_pending: true
        };
        setMyRecentBills(prev => [mockLog, ...prev]);
        setExpenses(prev => [mockLog, ...prev]);

        triggerNotification('info', 'Saved offline! Will sync automatically when connection restores.');
        setOfflineCount(prev => prev + 1);

        // Reset form
        setAmount('');
        setNote('');
        setRawFile(null);
        setPreviewUrl('');
      } catch (err) {
        console.error('Failed to save offline chit:', err);
        triggerNotification('error', 'Could not save offline data.');
      } finally {
        setActionLoading(false);
      }
      return;
    }

    try {
      const formData = new FormData();
      formData.append('supervisor_id', supervisorUser.id);
      formData.append('supervisor_name', supervisorUser.name);
      formData.append('amount', amount);
      formData.append('note', note);
      formData.append('date', date);
      formData.append('file', rawFile);
      formData.append('client_id', clientId);

      const res = await apiFetch('/api/expenses', {
        method: 'POST',
        body: formData
      });

      if (res.ok) {
        triggerNotification('success', 'Bill synced successfully.');
        // Reset form
        setAmount('');
        setNote('');
        setRawFile(null);
        setPreviewUrl('');
        // Refresh list
        fetchSupervisorRecentBills(supervisorUser.id);
      } else {
        const err = await res.json().catch(() => ({}));
        triggerNotification('error', err.error || 'Failed to upload expense.');
      }
    } catch (err) {
      console.warn('Network request failed, falling back to offline saving:', err);
      try {
        const offlineItem = {
          id: clientId,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: amount,
          note: note,
          date: date,
          fileName: rawFile.name || 'photo.jpg',
          fileType: rawFile.type || 'image/jpeg',
          fileBlob: rawFile
        };
        await saveOfflineItem('offline_expenses', offlineItem);
        
        const mockLog = {
          id: offlineItem.id,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: parseFloat(amount),
          note: `[Offline Pending Sync] ${note}`,
          date: date,
          photo_url: previewUrl || '',
          verified: false,
          offline_pending: true
        };
        setMyRecentBills(prev => [mockLog, ...prev]);
        setExpenses(prev => [mockLog, ...prev]);

        triggerNotification('info', 'Network issue. Saved offline for background sync.');
        setOfflineCount(prev => prev + 1);

        // Reset form
        setAmount('');
        setNote('');
        setRawFile(null);
        setPreviewUrl('');
      } catch (e) {
        triggerNotification('error', 'Network error. Failed to save offline.');
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Admin verify toggle
  const handleToggleVerify = async (expense) => {
    setActionLoading(true);
    const newVerified = !expense.verified;
    try {
      const res = await apiFetch(`/api/expenses/${expense.id}/toggle`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verified: newVerified })
      });
      if (res.ok) {
        const updated = await res.json();
        // Update list
        setExpenses(prev => prev.map(e => e.id === expense.id ? updated : e));
        triggerNotification('success', newVerified ? 'Receipt marked VERIFIED.' : 'Receipt marked PENDING.');
      } else {
        triggerNotification('error', 'Failed to toggle verification.');
      }
    } catch (err) {
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  // Admin verify toggle for expenditure
  const handleToggleVerifyExpenditure = async (exp) => {
    setActionLoading(true);
    const newVerified = !exp.verified;
    try {
      const res = await apiFetch(`/api/expenditures/${exp.id}/toggle`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verified: newVerified })
      });
      if (res.ok) {
        const updated = await res.json();
        // Update list
        setExpenditureLogs(prev => prev.map(e => e.id === exp.id ? updated : e));
        triggerNotification('success', newVerified ? 'Expenditure marked VERIFIED.' : 'Expenditure marked PENDING.');
      } else {
        triggerNotification('error', 'Failed to toggle verification.');
      }
    } catch (err) {
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteExpenditure = async (id) => {
    setActionLoading(true);
    if (await discardQueuedItem('offline_expenditures', id)) {
      setDeletingLog(null);
      setIsDeleteMode(false);
      return;
    }
    try {
      const res = await apiFetch(`/api/expenditures/${id}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        triggerNotification('success', 'Outflow record deleted successfully.');
        await fetchSupervisorCashBookData(supervisorUser.id);
        setDeletingLog(null);
        setIsDeleteMode(false);
      } else {
        const errData = await res.json().catch(() => ({}));
        triggerNotification('error', errData.error || 'Failed to delete record.');
      }
    } catch (err) {
      console.error('Delete expenditure error:', err);
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteIncome = async (id) => {
    setActionLoading(true);
    if (await discardQueuedItem('offline_income', id)) {
      setDeletingIncLog(null);
      setIsIncDeleteMode(false);
      return;
    }
    try {
      const res = await apiFetch(`/api/income/${id}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        triggerNotification('success', 'Cash received record deleted successfully.');
        await fetchSupervisorCashBookData(supervisorUser.id);
        setDeletingIncLog(null);
        setIsIncDeleteMode(false);
      } else {
        const errData = await res.json().catch(() => ({}));
        triggerNotification('error', errData.error || 'Failed to delete record.');
      }
    } catch (err) {
      console.error('Delete income error:', err);
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteBill = async (id) => {
    setActionLoading(true);
    if (await discardQueuedItem('offline_expenses', id)) {
      setDeletingBillLog(null);
      setIsBillDeleteMode(false);
      return;
    }
    try {
      const res = await apiFetch(`/api/expenses/${id}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        triggerNotification('success', 'Bill chit deleted successfully.');
        await fetchSupervisorRecentBills(supervisorUser.id);
        setDeletingBillLog(null);
        setIsBillDeleteMode(false);
      } else {
        const errData = await res.json().catch(() => ({}));
        triggerNotification('error', errData.error || 'Failed to delete bill.');
      }
    } catch (err) {
      console.error('Delete bill error:', err);
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleIncomeSubmit = async (e) => {
    e.preventDefault();
    if (!incomeAmount || !incomeDate) {
      triggerNotification('error', 'Please enter amount and date.');
      return;
    }
    
    setActionLoading(true);

    const clientId = newClientId();
    const isOffline = !navigator.onLine;
    if (isOffline) {
      try {
        const offlineItem = {
          id: clientId,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: parseFloat(incomeAmount),
          date: incomeDate,
          note: incomeNote,
          created_at: new Date().toISOString()
        };
        await saveOfflineItem('offline_income', offlineItem);
        
        const mockLog = {
          id: offlineItem.id,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: parseFloat(incomeAmount),
          date: incomeDate,
          note: `[Offline Pending Sync] ${incomeNote}`,
          created_at: new Date().toISOString(),
          offline_pending: true
        };
        setIncomeLogs(prev => [mockLog, ...prev]);

        triggerNotification('info', 'Saved offline! Will sync automatically when connection restores.');
        
        const [expQueue, incQueue, outflowQueue] = await Promise.all([
          getOfflineItems('offline_expenses'),
          getOfflineItems('offline_income'),
          getOfflineItems('offline_expenditures')
        ]);
        setOfflineCount(expQueue.length + incQueue.length + outflowQueue.length);

        setIncomeAmount('');
        setIncomeNote('');
      } catch (err) {
        console.error('Failed to save offline income:', err);
        triggerNotification('error', 'Could not save offline data.');
      } finally {
        setActionLoading(false);
      }
      return;
    }

    try {
      const res = await apiFetch('/api/income', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: parseFloat(incomeAmount),
          date: incomeDate,
          note: incomeNote
        })
      });
      if (res.ok) {
        triggerNotification('success', 'Income logged successfully!');
        setIncomeAmount('');
        setIncomeNote('');
        fetchSupervisorCashBookData(supervisorUser.id);
      } else {
        const errData = await res.json().catch(() => ({}));
        triggerNotification('error', errData.error || 'Failed to log income.');
      }
    } catch (err) {
      console.warn('Network request failed, falling back to offline saving for income:', err);
      try {
        const offlineItem = {
          id: clientId,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: parseFloat(incomeAmount),
          date: incomeDate,
          note: incomeNote,
          created_at: new Date().toISOString()
        };
        await saveOfflineItem('offline_income', offlineItem);
        
        const mockLog = {
          id: offlineItem.id,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: parseFloat(incomeAmount),
          date: incomeDate,
          note: `[Offline Pending Sync] ${incomeNote}`,
          created_at: new Date().toISOString(),
          offline_pending: true
        };
        setIncomeLogs(prev => [mockLog, ...prev]);

        triggerNotification('info', 'Network issue. Saved offline for background sync.');
        
        const [expQueue, incQueue, outflowQueue] = await Promise.all([
          getOfflineItems('offline_expenses'),
          getOfflineItems('offline_income'),
          getOfflineItems('offline_expenditures')
        ]);
        setOfflineCount(expQueue.length + incQueue.length + outflowQueue.length);

        setIncomeAmount('');
        setIncomeNote('');
      } catch (e) {
        triggerNotification('error', 'Network error. Failed to save offline.');
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleExpenditureSubmit = async (e) => {
    e.preventDefault();
    if (!expenditureAmount || !expenditureDate) {
      triggerNotification('error', 'Please enter amount and date.');
      return;
    }

    let labourer_id = null;
    let labourer_name = null;
    let to_supervisor_id = null;
    let to_supervisor_name = null;

    if (expenditureType === 'labour') {
      if (!otherLabourerName.trim()) {
        triggerNotification('error', 'Please enter a labourer name.');
        return;
      }
      labourer_id = null;
      labourer_name = otherLabourerName.trim();
    } else if (expenditureType === 'supervisor') {
      if (!selectedToSupervisorId) {
        triggerNotification('error', 'Please select a supervisor.');
        return;
      }
      const sup = supervisors.find(s => s.id === selectedToSupervisorId);
      if (sup) {
        to_supervisor_id = sup.id;
        to_supervisor_name = sup.name;
      }
    }

    setActionLoading(true);

    const clientId = newClientId();
    const isOffline = !navigator.onLine;
    if (isOffline) {
      try {
        const offlineItem = {
          id: clientId,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: parseFloat(expenditureAmount),
          type: expenditureType,
          labourer_id,
          labourer_name,
          to_supervisor_id,
          to_supervisor_name,
          note: expenditureNote,
          date: expenditureDate
        };
        await saveOfflineItem('offline_expenditures', offlineItem);
        
        const mockLog = {
          id: offlineItem.id,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: parseFloat(expenditureAmount),
          type: expenditureType,
          labourer_id,
          labourer_name,
          to_supervisor_id,
          to_supervisor_name,
          note: `[Offline Pending Sync] ${expenditureNote}`,
          date: expenditureDate,
          created_at: new Date().toISOString(),
          offline_pending: true
        };
        setExpenditureLogs(prev => [mockLog, ...prev]);

        triggerNotification('info', 'Saved offline! Will sync automatically when connection restores.');
        
        const [expQueue, incQueue, outflowQueue] = await Promise.all([
          getOfflineItems('offline_expenses'),
          getOfflineItems('offline_income'),
          getOfflineItems('offline_expenditures')
        ]);
        setOfflineCount(expQueue.length + incQueue.length + outflowQueue.length);

        setExpenditureAmount('');
        setExpenditureNote('');
        setSelectedLabourerId('');
        setOtherLabourerName('');
      } catch (err) {
        console.error('Failed to save offline expenditure:', err);
        triggerNotification('error', 'Could not save offline data.');
      } finally {
        setActionLoading(false);
      }
      return;
    }

    try {
      const res = await apiFetch('/api/expenditures', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: parseFloat(expenditureAmount),
          type: expenditureType,
          labourer_id,
          labourer_name,
          to_supervisor_id,
          to_supervisor_name,
          note: expenditureNote,
          date: expenditureDate
        })
      });
      if (res.ok) {
        triggerNotification('success', 'Expenditure logged successfully!');
        setExpenditureAmount('');
        setExpenditureNote('');
        setSelectedLabourerId('');
        setOtherLabourerName('');
        fetchSupervisorCashBookData(supervisorUser.id);
      } else {
        const errData = await res.json().catch(() => ({}));
        triggerNotification('error', errData.error || 'Failed to log expenditure.');
      }
    } catch (err) {
      console.warn('Network request failed, falling back to offline saving for expenditure:', err);
      try {
        const offlineItem = {
          id: clientId,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: parseFloat(expenditureAmount),
          type: expenditureType,
          labourer_id,
          labourer_name,
          to_supervisor_id,
          to_supervisor_name,
          note: expenditureNote,
          date: expenditureDate
        };
        await saveOfflineItem('offline_expenditures', offlineItem);
        
        const mockLog = {
          id: offlineItem.id,
          supervisor_id: supervisorUser.id,
          supervisor_name: supervisorUser.name,
          amount: parseFloat(expenditureAmount),
          type: expenditureType,
          labourer_id,
          labourer_name,
          to_supervisor_id,
          to_supervisor_name,
          note: `[Offline Pending Sync] ${expenditureNote}`,
          date: expenditureDate,
          created_at: new Date().toISOString(),
          offline_pending: true
        };
        setExpenditureLogs(prev => [mockLog, ...prev]);

        triggerNotification('info', 'Network issue. Saved offline for background sync.');
        
        const [expQueue, incQueue, outflowQueue] = await Promise.all([
          getOfflineItems('offline_expenses'),
          getOfflineItems('offline_income'),
          getOfflineItems('offline_expenditures')
        ]);
        setOfflineCount(expQueue.length + incQueue.length + outflowQueue.length);

        setExpenditureAmount('');
        setExpenditureNote('');
        setSelectedLabourerId('');
        setOtherLabourerName('');
      } catch (e) {
        triggerNotification('error', 'Network error. Failed to save offline.');
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleAddLabourer = async (e) => {
    e.preventDefault();
    if (!newLabourerName.trim()) return;
    setActionLoading(true);
    try {
      const res = await apiFetch('/api/labourers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newLabourerName.trim() })
      });
      if (res.ok) {
        triggerNotification('success', 'Labourer added successfully!');
        setNewLabourerName('');
        fetchLabourers();
      } else {
        const errData = await res.json().catch(() => ({}));
        triggerNotification('error', errData.error || 'Failed to add labourer.');
      }
    } catch (err) {
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteLabourer = async (id, name) => {
    setConfirmModal({
      message: `Are you sure you want to remove ${name}?`,
      isDanger: true,
      confirmText: 'Remove',
      onConfirm: async () => {
        setConfirmModal(null);
        setActionLoading(true);
        try {
          const res = await apiFetch(`/api/labourers/${id}`, {
            method: 'DELETE'
          });
          if (res.ok) {
            triggerNotification('success', 'Labourer removed.');
            fetchLabourers();
          } else {
            triggerNotification('error', 'Failed to remove labourer.');
          }
        } catch (err) {
          triggerNotification('error', 'Connection error.');
        } finally {
          setActionLoading(false);
        }
      }
    });
  };

  // Admin add supervisor
  const handleAddSupervisor = async (e) => {
    e.preventDefault();
    if (!newSupName || !newSupPin || newSupPin.length < 4) {
      triggerNotification('error', 'Name and a 4-digit PIN are required.');
      return;
    }
    setActionLoading(true);
    try {
      const res = await apiFetch('/api/supervisors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newSupName, pin: newSupPin })
      });
      if (res.ok) {
        triggerNotification('success', `Added supervisor ${newSupName}.`);
        setNewSupName('');
        setNewSupPin('');
        fetchSupervisors();
      } else {
        const err = await res.json().catch(() => ({}));
        triggerNotification('error', err.error || 'Failed to add supervisor.');
      }
    } catch (err) {
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  // Admin edit supervisor PIN
  const handleEditSupervisorPin = async (id) => {
    if (!newSupervisorPinForEdit || newSupervisorPinForEdit.length < 4) {
      triggerNotification('error', 'A 4-digit PIN is required.');
      return;
    }
    setActionLoading(true);
    try {
      const res = await apiFetch(`/api/supervisors/${id}/pin`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: newSupervisorPinForEdit })
      });
      if (res.ok) {
        triggerNotification('success', `PIN updated successfully.`);
        setEditingSupervisorPinId(null);
        setNewSupervisorPinForEdit('');
      } else {
        const err = await res.json().catch(() => ({}));
        triggerNotification('error', err.error || 'Failed to update PIN.');
      }
    } catch (err) {
      triggerNotification('error', 'Connection error.');
    } finally {
      setActionLoading(false);
    }
  };

  // Admin delete supervisor
  const handleDeleteSupervisor = async (id, name) => {
    setConfirmModal({
      message: `Permanently remove supervisor "${name}"?`,
      isDanger: true,
      confirmText: 'Remove',
      onConfirm: async () => {
        setConfirmModal(null);
        setActionLoading(true);
        try {
          const res = await apiFetch(`/api/supervisors/${id}`, {
            method: 'DELETE'
          });
          if (res.ok) {
            triggerNotification('success', `Removed supervisor.`);
            fetchSupervisors();
          } else {
            triggerNotification('error', 'Failed to remove supervisor.');
          }
        } catch (err) {
          triggerNotification('error', 'Connection error.');
        } finally {
          setActionLoading(false);
        }
      }
    });
  };

  // -------------------------------------------------------------
  // RENDERS
  // -------------------------------------------------------------

  // Pre-calculate statistics for each supervisor card (for the main Grid view)
  const supervisorsWithStats = supervisors.map(sup => {
    const supExpenses = expenses.filter(e => e.supervisor_id === sup.id || e.supervisor_name === sup.name);
    return {
      ...sup,
      pendingCount: supExpenses.filter(e => !e.verified).length,
      verifiedCount: supExpenses.filter(e => e.verified).length,
      totalAmount: supExpenses.reduce((sum, e) => sum + parseFloat(e.amount), 0)
    };
  });





  // Helper to format date from yyyy-mm-dd to dd/mm/yyyy
  const formatDate = (dateStr) => {
    if (!dateStr) return '';
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return dateStr;
  };

  // Helper to get array of months with totals and counts
  const getMonthsWithStats = (expensesList) => {
    const monthsMap = {};
    const uniqueMonths = [];
    expensesList.forEach(exp => {
      if (!exp.date) return;
      const parts = exp.date.split('-');
      if (parts.length < 2) return;
      const year = parts[0];
      const month = parts[1];
      const dateObj = new Date(parseInt(year, 10), parseInt(month, 10) - 1, 1);
      const monthName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });

      if (!monthsMap[monthName]) {
        monthsMap[monthName] = {
          name: monthName,
          count: 0,
          amount: 0,
          pendingCount: 0
        };
        uniqueMonths.push(monthName);
      }

      monthsMap[monthName].count += 1;
      monthsMap[monthName].amount += parseFloat(exp.amount) || 0;
      if (!exp.verified) {
        monthsMap[monthName].pendingCount += 1;
      }
    });

    return uniqueMonths.map(name => monthsMap[name]);
  };

  // Helper to extract unique labourer names from logs (case-insensitive deduplication, alphabetically sorted)
  const getUniqueLabourerNames = (logs) => {
    const map = new Map();
    (logs || []).forEach(item => {
      if (item && item.type === 'labour' && item.labourer_name) {
        const trimmed = item.labourer_name.trim();
        if (trimmed) {
          const lower = trimmed.toLowerCase();
          if (!map.has(lower)) {
            map.set(lower, trimmed);
          }
        }
      }
    });
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>

      {/* Global Notification Toast - Fixed absolute positioning, rendered only when triggered */}
      {notification.show && (
        <div className={`notification ${notification.type} show`}>
          <span className="notification-icon">{notification.type === 'success' ? '✓ ' : ''}</span>
          <span>{notification.message}</span>
        </div>
      )}

      {/* Global Loading Spinner */}
      {loading && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(255, 255, 255, 0.75)',
          backdropFilter: 'blur(2px)',
          zIndex: 99999,
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          flexDirection: 'column',
          gap: '0.75rem'
        }}>
          <div style={{
            border: '3px solid #e2e8f0',
            borderTopColor: '#f97316',
            borderRadius: '50%',
            width: '40px',
            height: '40px',
            animation: 'spin 1s linear infinite'
          }}></div>
          <span style={{ fontSize: '13px', color: '#64748b', fontWeight: 600 }}>Loading Portal Data...</span>
        </div>
      )}

      {/* Header */}
      <header>
        <div className="logo-section">
          <span className="logo-badge">SBT</span>
          <span className="logo-text">Site Bill Tracker</span>
        </div>
        {screen !== 'role-select' && screen !== 'supervisor-login' && screen !== 'admin-login' && (
          <button className="btn btn-secondary btn-sm" onClick={handleLogout}>
            Logout
          </button>
        )}
      </header>

      {/* 1. SCREEN: ROLE SELECT */}
      {screen === 'role-select' && (
        <div className="app-container" style={{ margin: 'auto', display: 'flex', flexDirection: 'column', gap: '1.25rem', textAlign: 'center', justifyContent: 'center' }}>
          <div style={{ padding: '0.75rem 0' }}>
            <h2 style={{ fontSize: '1.75rem', marginBottom: '0.4rem', color: 'var(--bg-charcoal)' }}>Select Profile</h2>
            <p style={{ color: 'var(--text-muted)', fontSize: '14px' }}>Select a portal to log chits or reconcile logs.</p>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <button className="btn btn-primary" style={{ padding: '1rem' }} onClick={() => setScreen('supervisor-login')}>
              I'm a Site Supervisor
            </button>

            <button className="btn btn-outline" style={{ padding: '1rem' }} onClick={() => setScreen('admin-login')}>
              I'm the Office Admin
            </button>
          </div>
        </div>
      )}

      {/* 2. SCREEN: SUPERVISOR LOGIN */}
      {screen === 'supervisor-login' && (
        <div className="app-container" style={{ margin: 'auto', maxWidth: '380px' }}>
          <div style={{ marginBottom: '1.25rem' }}>
            <button className="btn btn-outline btn-sm" onClick={() => setScreen('role-select')}>Back</button>
            <h2 style={{ marginTop: '0.75rem' }}>Supervisor Login</h2>
          </div>

          <form onSubmit={handleSupervisorLogin} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div className="form-group">
              <label className="form-label">Select Your Name</label>
              <select
                className="form-control"
                value={selectedSupId}
                onChange={(e) => setSelectedSupId(e.target.value)}
                required
              >
                <option value="" disabled>-- Select Name --</option>
                {supervisors.map(s => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">Enter 4-Digit PIN</label>
              <input
                type="password"
                className="form-control mono"
                placeholder="••••"
                pattern="[0-9]*"
                inputMode="numeric"
                maxLength="4"
                value={supPin}
                onChange={(e) => setSupPin(e.target.value)}
                required
              />
            </div>

            <button type="submit" className="btn btn-primary" disabled={actionLoading}>
              {actionLoading ? 'Verifying...' : 'Unlock Portal'}
            </button>
          </form>
        </div>
      )}

      {/* 3. SCREEN: ADMIN SETUP OR LOGIN */}
      {screen === 'admin-login' && (
        <div className="app-container" style={{ margin: 'auto', maxWidth: '380px' }}>
          <div style={{ marginBottom: '1.25rem' }}>
            <button className="btn btn-outline btn-sm" onClick={() => setScreen('role-select')}>Back</button>
            <h2 style={{ marginTop: '0.75rem' }}>Admin Access</h2>
          </div>

          {!adminExists ? (
            // SETUP ADMIN PIN
            <form onSubmit={handleAdminSetup} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                No Admin PIN configured yet. Set one now to initialize the system.
              </p>

              <div className="form-group">
                <label className="form-label">Set Admin PIN (min 4 digits)</label>
                <input
                  type="password"
                  className="form-control mono"
                  placeholder="••••"
                  pattern="[0-9]*"
                  inputMode="numeric"
                  value={adminPin}
                  onChange={(e) => setAdminPin(e.target.value)}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label">Confirm Admin PIN</label>
                <input
                  type="password"
                  className="form-control mono"
                  placeholder="••••"
                  pattern="[0-9]*"
                  inputMode="numeric"
                  value={confirmAdminPin}
                  onChange={(e) => setConfirmAdminPin(e.target.value)}
                  required
                />
              </div>

              <button type="submit" className="btn btn-primary" disabled={actionLoading}>
                {actionLoading ? 'Setting PIN...' : 'Save & Initialize'}
              </button>
            </form>
          ) : (
            // LOGIN ADMIN
            <form onSubmit={handleAdminLogin} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div className="form-group">
                <label className="form-label">Enter Admin Security PIN</label>
                <input
                  type="password"
                  className="form-control mono"
                  placeholder="••••"
                  pattern="[0-9]*"
                  inputMode="numeric"
                  value={adminPin}
                  onChange={(e) => setAdminPin(e.target.value)}
                  required
                />
              </div>

              <button type="submit" className="btn btn-primary" disabled={actionLoading}>
                {actionLoading ? 'Verifying...' : 'Unlock Dashboard'}
              </button>
            </form>
          )}
        </div>
      )}

      {/* 4. SCREEN: SUPERVISOR PORTAL DASHBOARD */}
      {screen === 'supervisor-dashboard' && supervisorUser && (
        <div className="app-container">

          {selectedSupervisorExpenditureMonth ? (
            deletingLog ? (
              /* Confirmation Page */
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                {/* Header */}
                <div>
                  <h2 style={{ fontSize: '1.5rem', margin: '0.25rem 0 0 0', color: 'var(--color-danger)' }}>
                    Confirm Deletion
                  </h2>
                  <p style={{ color: 'var(--text-muted)', fontSize: '13px', margin: 0 }}>
                    Please review the transaction details below before deleting.
                  </p>
                </div>

                {/* Complete Row Details Card */}
                <div className="card" style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                  <h3 style={{ fontSize: '13px', margin: 0, borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem', textTransform: 'uppercase' }}>
                    Payout Outflow Log Details
                  </h3>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', fontSize: '14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Date:</span>
                      <strong className="mono">{formatDate(deletingLog.date)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Payout Type:</span>
                      <strong>{deletingLog.type === 'labour' ? 'Daily Labourer' : 'General Site Expense'}</strong>
                    </div>
                    {deletingLog.type === 'labour' && (
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Labourer:</span>
                        <strong>{deletingLog.labourer_name}</strong>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Amount Paid:</span>
                      <strong style={{ color: 'var(--color-danger)' }}>₹{parseFloat(deletingLog.amount).toFixed(2)}</strong>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Description / Remarks:</span>
                      <div style={{ background: 'var(--bg-paper)', padding: '0.5rem', borderRadius: '4px', fontStyle: deletingLog.note ? 'normal' : 'italic', fontSize: '13px' }}>
                        {deletingLog.note || 'No remarks provided'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Verification Status:</span>
                      <span className="badge-pending" style={{ fontSize: '11px' }}>Pending</span>
                    </div>
                  </div>
                </div>

                {/* Confirmation Box */}
                <div className="card" style={{ border: '1.5px solid var(--color-danger)', backgroundColor: '#fff5f5', padding: '0.8rem', textAlign: 'center' }}>
                  <p style={{ color: 'var(--color-danger)', fontWeight: 'bold', fontSize: '14px', margin: 0 }}>
                    Are you sure you want to permanently delete this cash payout record?
                  </p>
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '0.25rem 0 0 0' }}>
                    This action cannot be undone.
                  </p>
                </div>

                {/* Actions */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                  <button
                    className="btn btn-danger"
                    onClick={() => handleDeleteExpenditure(deletingLog.id)}
                    disabled={actionLoading}
                    style={{ padding: '0.8rem' }}
                  >
                    {actionLoading ? 'Deleting...' : 'Yes, Confirm Delete'}
                  </button>
                  <button
                    className="btn btn-outline"
                    onClick={() => setDeletingLog(null)}
                    disabled={actionLoading}
                    style={{ padding: '0.8rem' }}
                  >
                    No, Cancel
                  </button>
                </div>
              </div>
            ) : (
              /* Month Outflow Details page */
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {/* Back to Dashboard Navigation */}
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      setSelectedSupervisorExpenditureMonth(null);
                      setSupExpFilterLabourerId('all');
                      setSupExpFilterStatus('all');
                      setSupExpFilterDate('');
                      setIsDeleteMode(false);
                      setDeletingLog(null);
                    }}
                    style={{ width: 'auto', display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.4rem 0.6rem' }}
                  >
                    ← Back to Dashboard
                  </button>
                </div>

                {/* Title & Delete Mode Toggle */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <h2 style={{ fontSize: '1.5rem', margin: '0.25rem 0 0 0', color: 'var(--bg-charcoal)' }}>
                      {selectedSupervisorExpenditureMonth} Outflow{viewingOlderSupExpenditure ? ' (Older Logs)' : ''}
                    </h2>
                    <span className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      Supervisor: <strong>{supervisorUser.name}</strong>
                    </span>
                  </div>
                  <button
                    className={`btn btn-sm ${isDeleteMode ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setIsDeleteMode(!isDeleteMode)}
                    style={{
                      width: 'auto',
                      padding: '0.4rem 0.6rem',
                      fontSize: '12px',
                      backgroundColor: isDeleteMode ? 'var(--color-danger)' : 'transparent',
                      borderColor: isDeleteMode ? 'var(--color-danger)' : 'var(--bg-charcoal)',
                      color: isDeleteMode ? '#fff' : 'var(--bg-charcoal)'
                    }}
                  >
                    {isDeleteMode ? 'Exit Delete' : 'Delete Logs'}
                  </button>
                </div>

                {/* Stats Summary Panel */}
                {(() => {
                  const monthLogs = expenditureLogs.filter(log => {
                    if (!log.date || !matchesCutoff(log, viewingOlderSupExpenditure)) return false;
                    const parts = log.date.split('-');
                    if (parts.length < 2) return false;
                    const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                    const mName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
                    return mName === selectedSupervisorExpenditureMonth;
                  });

                  const totalAmount = monthLogs.reduce((sum, log) => sum + (parseFloat(log.amount) || 0), 0);
                  const verifiedAmount = monthLogs.filter(log => log.verified).reduce((sum, log) => sum + (parseFloat(log.amount) || 0), 0);
                  const pendingAmount = monthLogs.filter(log => !log.verified).reduce((sum, log) => sum + (parseFloat(log.amount) || 0), 0);

                  return (
                    <div className="card" style={{ display: 'flex', justifyContent: 'space-around', padding: '0.6rem 0.4rem', backgroundColor: 'var(--bg-charcoal)', color: 'var(--text-light)', border: 'none' }}>
                      <div style={{ textAlign: 'center', flex: 1 }}>
                        <div style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Total Outflow</div>
                        <div style={{ fontSize: '15px', fontWeight: 'bold', color: 'var(--color-orange)' }}>₹{totalAmount.toFixed(2)}</div>
                      </div>
                      <div style={{ borderLeft: '1px solid #444', height: '30px', alignSelf: 'center' }}></div>
                      <div style={{ textAlign: 'center', flex: 1 }}>
                        <div style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Verified</div>
                        <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#51cf66' }}>₹{verifiedAmount.toFixed(2)}</div>
                      </div>
                      <div style={{ borderLeft: '1px solid #444', height: '30px', alignSelf: 'center' }}></div>
                      <div style={{ textAlign: 'center', flex: 1 }}>
                        <div style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Pending</div>
                        <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#ff922b' }}>₹{pendingAmount.toFixed(2)}</div>
                      </div>
                    </div>
                  );
                })()}

                {/* Filters Card */}
                {(() => {
                  const monthLogsForLabour = expenditureLogs.filter(log => {
                    if (!log.date || !matchesCutoff(log, viewingOlderSupExpenditure)) return false;
                    const parts = log.date.split('-');
                    if (parts.length < 2) return false;
                    const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                    const mName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
                    return mName === selectedSupervisorExpenditureMonth;
                  });
                  const supMonthLabourers = getUniqueLabourerNames(monthLogsForLabour);
                  const supAllLabourers = getUniqueLabourerNames(expenditureLogs.filter(log => matchesCutoff(log, viewingOlderSupExpenditure)));
                  const supOtherLabourers = supAllLabourers.filter(name => !supMonthLabourers.some(m => m.toLowerCase() === name.toLowerCase()));

                  return (
                    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', padding: '0.75rem' }}>
                      <h4 style={{ fontSize: '12px', margin: 0, color: 'var(--bg-charcoal)' }}>Filters & Search</h4>

                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <div className="form-group" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
                          <label className="form-label" style={{ fontSize: '10px' }}>Filter by Labourer</label>
                          <select
                            className="form-control"
                            value={supExpFilterLabourerId}
                            onChange={(e) => {
                              setSupExpFilterLabourerId(e.target.value);
                              if (e.target.value !== 'labourers') {
                                setSupExpFilterOtherSearch('');
                              }
                            }}
                            style={{ fontSize: '13px', padding: '0.4rem' }}
                          >
                            <option value="all">All Outflows</option>
                            <option value="general">General Site Expenses</option>
                            <option value="supervisor">Payments to Supervisors</option>
                            <option value="labourers">Labourers</option>
                          </select>
                        </div>

                        {supExpFilterLabourerId === 'labourers' && (
                          <div className="form-group" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
                            <label className="form-label" style={{ fontSize: '10px' }}>Labourer Name</label>
                            <select
                              className="form-control"
                              value={supExpFilterOtherSearch}
                              onChange={(e) => setSupExpFilterOtherSearch(e.target.value)}
                              style={{ fontSize: '13px', padding: '0.4rem' }}
                            >
                              <option value="">All Labourers</option>
                              {supMonthLabourers.map(name => (
                                <option key={name} value={name}>{name}</option>
                              ))}
                              {supOtherLabourers.length > 0 && (
                                <optgroup label="Other Months">
                                  {supOtherLabourers.map(name => (
                                    <option key={name} value={name}>{name}</option>
                                  ))}
                                </optgroup>
                              )}
                            </select>
                          </div>
                        )}

                        <div className="form-group" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
                          <label className="form-label" style={{ fontSize: '10px' }}>Filter Status</label>
                          <select
                            className="form-control"
                            value={supExpFilterStatus}
                            onChange={(e) => setSupExpFilterStatus(e.target.value)}
                            style={{ fontSize: '13px', padding: '0.4rem' }}
                          >
                            <option value="all">All Statuses</option>
                            <option value="pending">Pending Only</option>
                            <option value="verified">Verified Only</option>
                          </select>
                        </div>
                      </div>

                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label" style={{ fontSize: '10px' }}>Filter by Date</label>
                        <input
                          type="date"
                          className="form-control"
                          value={supExpFilterDate}
                          onChange={(e) => setSupExpFilterDate(e.target.value)}
                          style={{ fontSize: '13px', padding: '0.4rem' }}
                        />
                      </div>

                      {(supExpFilterLabourerId !== 'all' || supExpFilterStatus !== 'all' || supExpFilterDate !== '' || supExpFilterOtherSearch !== '') && (
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={() => {
                            setSupExpFilterLabourerId('all');
                            setSupExpFilterStatus('all');
                            setSupExpFilterDate('');
                            setSupExpFilterOtherSearch('');
                          }}
                          style={{ alignSelf: 'flex-start', padding: '0.2rem 0.5rem', fontSize: '11px', textTransform: 'none', width: 'auto', marginTop: '0.25rem' }}
                        >
                          Clear Filters
                        </button>
                      )}
                    </div>
                  );
                })()}

                {/* Table Card */}
                <div className="card card-table-container">
                  {(() => {
                    const filteredLogs = expenditureLogs
                      .filter(log => {
                        if (!log.date || !matchesCutoff(log, viewingOlderSupExpenditure)) return false;
                        const parts = log.date.split('-');
                        if (parts.length < 2) return false;
                        const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                        const mName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
                        return mName === selectedSupervisorExpenditureMonth;
                      })
                      .filter(log => {
                        const matchesLabourer =
                          supExpFilterLabourerId === 'all' ||
                          (supExpFilterLabourerId === 'general' && log.type === 'general') ||
                          (supExpFilterLabourerId === 'supervisor' && log.type === 'supervisor') ||
                          (supExpFilterLabourerId === 'labourers' && log.type === 'labour' && (!supExpFilterOtherSearch || (log.labourer_name && log.labourer_name.trim().toLowerCase() === supExpFilterOtherSearch.trim().toLowerCase())));

                        const matchesStatus =
                          supExpFilterStatus === 'all' ||
                          (supExpFilterStatus === 'verified' && log.verified) ||
                          (supExpFilterStatus === 'pending' && !log.verified);

                        const matchesDate =
                          !supExpFilterDate ||
                          log.date === supExpFilterDate;

                        return matchesLabourer && matchesStatus && matchesDate;
                      });

                    if (filteredLogs.length === 0) {
                      return (
                        <div style={{ textAlign: 'center', padding: '1.5rem 0' }}>
                          <p style={{ color: 'var(--text-muted)', fontSize: '13px', marginBottom: '0.5rem' }}>No payout records match the active filters.</p>
                          {(supExpFilterLabourerId !== 'all' || supExpFilterStatus !== 'all' || supExpFilterDate !== '' || supExpFilterOtherSearch !== '') && (
                            <button
                              className="btn btn-outline btn-sm"
                              onClick={() => {
                                setSupExpFilterLabourerId('all');
                                setSupExpFilterStatus('all');
                                setSupExpFilterDate('');
                                setSupExpFilterOtherSearch('');
                              }}
                              style={{ width: 'auto', display: 'inline-flex', padding: '0.2rem 0.5rem', fontSize: '11px', textTransform: 'none' }}
                            >
                              Clear Filters
                            </button>
                          )}
                        </div>
                      );
                    }

                    return (
                      <table className="ledger-table exp-table">
                        <thead>
                          <tr>
                            <th className="col-date">DATE</th>
                            <th className="col-desc">ITEM</th>
                            <th className="col-amount">AMOUNT</th>
                            <th className="col-status">{isDeleteMode ? 'DELETE' : 'VERIFY'}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredLogs.map(log => (
                            <tr key={log.id}>
                              <td style={{ whiteSpace: 'nowrap' }}>{formatDate(log.date)}</td>
                              <td>
                                {log.type === 'labour' ? (
                                  <span><strong>Labour:</strong> {log.labourer_name} {log.note && ` (${log.note})`}</span>
                                ) : log.type === 'supervisor' ? (
                                  <span><strong>To Supervisor:</strong> {log.to_supervisor_name} {log.note && ` (${log.note})`}</span>
                                ) : (
                                  <span><strong>General:</strong> {log.note || 'Site expense'}</span>
                                )}
                              </td>
                              <td style={{ textAlign: 'right', fontWeight: 'bold', color: 'var(--color-danger)', whiteSpace: 'nowrap' }}>
                                ₹{parseFloat(log.amount).toFixed(2)}
                              </td>
                              <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                                {isDeleteMode ? (
                                  log.verified ? (
                                    <span className="badge-verified" style={{ fontSize: '11px', opacity: 0.6 }}>Verified</span>
                                  ) : (
                                    <button
                                      className="btn btn-danger btn-sm"
                                      onClick={() => setDeletingLog(log)}
                                      style={{ padding: '0.15rem 0.4rem', fontSize: '11px', textTransform: 'none', width: 'auto' }}
                                    >
                                      Delete
                                    </button>
                                  )
                                ) : (
                                  <span className={log.verified ? "badge-verified" : "badge-pending"} style={{ fontSize: '11px' }}>
                                    {log.verified ? 'Verified' : 'Pending'}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    );
                  })()}
                </div>
              </div>
            )
          ) : selectedSupervisorIncomeMonth ? (
            deletingIncLog ? (
              /* Income Delete Confirmation Page */
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                <div>
                  <h2 style={{ fontSize: '1.5rem', margin: '0.25rem 0 0 0', color: 'var(--color-danger)' }}>
                    Confirm Deletion
                  </h2>
                  <p style={{ color: 'var(--text-muted)', fontSize: '13px', margin: 0 }}>
                    Please review the transaction details below before deleting.
                  </p>
                </div>

                <div className="card" style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                  <h3 style={{ fontSize: '13px', margin: 0, borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem', textTransform: 'uppercase' }}>
                    Cash Income Record Details
                  </h3>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', fontSize: '14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Date Received:</span>
                      <strong className="mono">{formatDate(deletingIncLog.date)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Amount Received:</span>
                      <strong style={{ color: 'var(--color-success)' }}>₹{parseFloat(deletingIncLog.amount).toFixed(2)}</strong>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Remarks / Sources:</span>
                      <div style={{ background: 'var(--bg-paper)', padding: '0.5rem', borderRadius: '4px', fontStyle: deletingIncLog.note ? 'normal' : 'italic', fontSize: '13px' }}>
                        {deletingIncLog.note || 'Office Admin'}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="card" style={{ border: '1.5px solid var(--color-danger)', backgroundColor: '#fff5f5', padding: '0.8rem', textAlign: 'center' }}>
                  <p style={{ color: 'var(--color-danger)', fontWeight: 'bold', fontSize: '14px', margin: 0 }}>
                    Are you sure you want to permanently delete this cash received record?
                  </p>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                  <button
                    className="btn btn-danger"
                    onClick={() => handleDeleteIncome(deletingIncLog.id)}
                    disabled={actionLoading}
                    style={{ padding: '0.8rem' }}
                  >
                    {actionLoading ? 'Deleting...' : 'Yes, Confirm Delete'}
                  </button>
                  <button
                    className="btn btn-outline"
                    onClick={() => setDeletingIncLog(null)}
                    disabled={actionLoading}
                    style={{ padding: '0.8rem' }}
                  >
                    No, Cancel
                  </button>
                </div>
              </div>
            ) : (
              /* Income Month Page details */
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      setSelectedSupervisorIncomeMonth(null);
                      setSupIncFilterSearch('');
                      setIsIncDeleteMode(false);
                      setDeletingIncLog(null);
                    }}
                    style={{ width: 'auto', display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.4rem 0.6rem' }}
                  >
                    ← Back to Dashboard
                  </button>
                </div>

                {/* Title & Delete Mode Toggle */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <div>
                    <h2 style={{ fontSize: '1.5rem', margin: '0.25rem 0 0 0', color: 'var(--bg-charcoal)' }}>
                      {selectedSupervisorIncomeMonth} Inflow{viewingOlderSupIncome ? ' (Older Logs)' : ''}
                    </h2>
                    <span className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      Supervisor: <strong>{supervisorUser.name}</strong>
                    </span>
                  </div>
                  <button
                    className={`btn btn-sm ${isIncDeleteMode ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setIsIncDeleteMode(!isIncDeleteMode)}
                    style={{
                      width: 'auto',
                      padding: '0.4rem 0.6rem',
                      fontSize: '12px',
                      backgroundColor: isIncDeleteMode ? 'var(--color-danger)' : 'transparent',
                      borderColor: isIncDeleteMode ? 'var(--color-danger)' : 'var(--bg-charcoal)',
                      color: isIncDeleteMode ? '#fff' : 'var(--bg-charcoal)'
                    }}
                  >
                    {isIncDeleteMode ? 'Exit Delete' : 'Delete Logs'}
                  </button>
                </div>

                {/* Stats Summary Panel */}
                {(() => {
                  const monthLogs = incomeLogs.filter(log => {
                    if (!log.date || !matchesCutoff(log, viewingOlderSupIncome)) return false;
                    const parts = log.date.split('-');
                    if (parts.length < 2) return false;
                    const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                    const mName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
                    return mName === selectedSupervisorIncomeMonth;
                  });

                  const totalAmount = monthLogs.reduce((sum, log) => sum + (parseFloat(log.amount) || 0), 0);

                  return (
                    <div className="card" style={{ display: 'flex', justifyContent: 'center', padding: '0.6rem 0.4rem', backgroundColor: 'var(--bg-charcoal)', color: 'var(--text-light)', border: 'none' }}>
                      <div style={{ textAlign: 'center', flex: 1 }}>
                        <div style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Total Cash Inflow</div>
                        <div style={{ fontSize: '15px', fontWeight: 'bold', color: 'var(--color-orange)' }}>₹{totalAmount.toFixed(2)}</div>
                      </div>
                    </div>
                  );
                })()}

                {/* Filters Card */}
                <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', padding: '0.75rem' }}>
                  <h4 style={{ fontSize: '12px', margin: 0, color: 'var(--bg-charcoal)' }}>Filters & Search</h4>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" style={{ fontSize: '10px' }}>Search Remarks / Amount</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Search remarks, amount, date..."
                      value={supIncFilterSearch}
                      onChange={(e) => setSupIncFilterSearch(e.target.value)}
                      style={{ fontSize: '13px', padding: '0.4rem' }}
                    />
                  </div>

                  {supIncFilterSearch !== '' && (
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => setSupIncFilterSearch('')}
                      style={{ alignSelf: 'flex-start', padding: '0.2rem 0.5rem', fontSize: '11px', textTransform: 'none', width: 'auto', marginTop: '0.25rem' }}
                    >
                      Clear Filters
                    </button>
                  )}
                </div>

                {/* Table Card */}
                <div className="card card-table-container">
                  {(() => {
                    const filteredLogs = incomeLogs
                      .filter(log => {
                        if (!log.date || !matchesCutoff(log, viewingOlderSupIncome)) return false;
                        const parts = log.date.split('-');
                        if (parts.length < 2) return false;
                        const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                        const mName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
                        return mName === selectedSupervisorIncomeMonth;
                      })
                      .filter(log => {
                        const matchesSearch =
                          !supIncFilterSearch ||
                          (log.note && log.note.toLowerCase().includes(supIncFilterSearch.toLowerCase())) ||
                          (log.amount && log.amount.toString().includes(supIncFilterSearch)) ||
                          (log.date && formatDate(log.date).toLowerCase().includes(supIncFilterSearch.toLowerCase()));

                        return matchesSearch;
                      });

                    if (filteredLogs.length === 0) {
                      return (
                        <div style={{ textAlign: 'center', padding: '1.5rem 0' }}>
                          <p style={{ color: 'var(--text-muted)', fontSize: '13px', marginBottom: '0.5rem' }}>No cash records match the active filters.</p>
                          {supIncFilterSearch !== '' && (
                            <button
                              className="btn btn-outline btn-sm"
                              onClick={() => setSupIncFilterSearch('')}
                              style={{ width: 'auto', display: 'inline-flex', padding: '0.2rem 0.5rem', fontSize: '11px', textTransform: 'none' }}
                            >
                              Clear Filters
                            </button>
                          )}
                        </div>
                      );
                    }

                    return (
                      <table className="ledger-table inc-table">
                        <thead>
                          <tr>
                            <th className="col-date">DATE</th>
                            <th className="col-desc">FROM</th>
                            <th className="col-amount">AMOUNT</th>
                            {isIncDeleteMode && <th className="col-status">DELETE</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {filteredLogs.map(log => (
                            <tr key={log.id}>
                              <td style={{ whiteSpace: 'nowrap' }}>{formatDate(log.date)}</td>
                              <td>{log.note || 'Office Admin'}</td>
                              <td style={{ textAlign: 'right', fontWeight: 'bold', color: 'var(--color-success)', whiteSpace: 'nowrap' }}>
                                ₹{parseFloat(log.amount).toFixed(2)}
                              </td>
                              {isIncDeleteMode && (
                                <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                                  <button
                                    className="btn btn-danger btn-sm"
                                    onClick={() => setDeletingIncLog(log)}
                                    style={{ padding: '0.15rem 0.4rem', fontSize: '11px', textTransform: 'none', width: 'auto' }}
                                  >
                                    Delete
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    );
                  })()}
                </div>
              </div>
            )
          ) : selectedSupervisorMonth ? (
            deletingBillLog ? (
              /* Bill Delete Confirmation Page */
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                <div>
                  <h2 style={{ fontSize: '1.5rem', margin: '0.25rem 0 0 0', color: 'var(--color-danger)' }}>
                    Confirm Deletion
                  </h2>
                  <p style={{ color: 'var(--text-muted)', fontSize: '13px', margin: 0 }}>
                    Please review the bill details below before deleting.
                  </p>
                </div>

                <div className="card" style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                  <h3 style={{ fontSize: '13px', margin: 0, borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem', textTransform: 'uppercase' }}>
                    Bill Chit Record Details
                  </h3>

                  {deletingBillLog.photo_url && (
                    <div style={{ display: 'flex', justifyContent: 'center' }}>
                      <img
                        src={deletingBillLog.photo_url}
                        alt="Receipt Chit Preview"
                        style={{ maxHeight: '180px', objectFit: 'contain', border: '1px solid var(--border-color)', borderRadius: '4px' }}
                      />
                    </div>
                  )}

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', fontSize: '14px', marginTop: '0.4rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Date Logged:</span>
                      <strong className="mono">{formatDate(deletingBillLog.date)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Amount Paid:</span>
                      <strong style={{ color: 'var(--color-danger)' }}>₹{parseFloat(deletingBillLog.amount).toFixed(2)}</strong>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Note / Remarks:</span>
                      <div style={{ background: 'var(--bg-paper)', padding: '0.5rem', borderRadius: '4px', fontStyle: deletingBillLog.note ? 'normal' : 'italic', fontSize: '13px' }}>
                        {deletingBillLog.note || 'No description provided'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Verification Status:</span>
                      <span className="badge-pending" style={{ fontSize: '11px' }}>Pending</span>
                    </div>
                  </div>
                </div>

                <div className="card" style={{ border: '1.5px solid var(--color-danger)', backgroundColor: '#fff5f5', padding: '0.8rem', textAlign: 'center' }}>
                  <p style={{ color: 'var(--color-danger)', fontWeight: 'bold', fontSize: '14px', margin: 0 }}>
                    Are you sure you want to permanently delete this receipt bill chit?
                  </p>
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '0.25rem 0 0 0' }}>
                    The uploaded image file will also be deleted from storage.
                  </p>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                  <button
                    className="btn btn-danger"
                    onClick={() => handleDeleteBill(deletingBillLog.id)}
                    disabled={actionLoading}
                    style={{ padding: '0.8rem' }}
                  >
                    {actionLoading ? 'Deleting...' : 'Yes, Confirm Delete'}
                  </button>
                  <button
                    className="btn btn-outline"
                    onClick={() => setDeletingBillLog(null)}
                    disabled={actionLoading}
                    style={{ padding: '0.8rem' }}
                  >
                    No, Cancel
                  </button>
                </div>
              </div>
            ) : (
              /* Bills Month Page details */
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      setSelectedSupervisorMonth(null);
                      setSupBillFilterStatus('all');
                      setSupBillFilterSearch('');
                      setIsBillDeleteMode(false);
                      setDeletingBillLog(null);
                    }}
                    style={{ width: 'auto', display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.4rem 0.6rem' }}
                  >
                    ← Back to Dashboard
                  </button>
                </div>

                {/* Title & Delete Mode Toggle */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <h2 style={{ fontSize: '1.5rem', margin: '0.25rem 0 0 0', color: 'var(--bg-charcoal)' }}>
                      {selectedSupervisorMonth} Bills{viewingOlderSupBills ? ' (Older Logs)' : ''}
                    </h2>
                    <span className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      Supervisor: <strong>{supervisorUser.name}</strong>
                    </span>
                  </div>
                  <button
                    className={`btn btn-sm ${isBillDeleteMode ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setIsBillDeleteMode(!isBillDeleteMode)}
                    style={{
                      width: 'auto',
                      padding: '0.4rem 0.6rem',
                      fontSize: '12px',
                      backgroundColor: isBillDeleteMode ? 'var(--color-danger)' : 'transparent',
                      borderColor: isBillDeleteMode ? 'var(--color-danger)' : 'var(--bg-charcoal)',
                      color: isBillDeleteMode ? '#fff' : 'var(--bg-charcoal)'
                    }}
                  >
                    {isBillDeleteMode ? 'Exit Delete' : 'Delete Logs'}
                  </button>
                </div>

                {/* Stats Summary Panel */}
                {(() => {
                  const monthLogs = myRecentBills.filter(bill => {
                    if (!bill.date || !matchesCutoff(bill, viewingOlderSupBills)) return false;
                    const parts = bill.date.split('-');
                    if (parts.length < 2) return false;
                    const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                    const mName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
                    return mName === selectedSupervisorMonth;
                  });

                  const totalAmount = monthLogs.reduce((sum, bill) => sum + (parseFloat(bill.amount) || 0), 0);
                  const verifiedAmount = monthLogs.filter(bill => bill.verified).reduce((sum, bill) => sum + (parseFloat(bill.amount) || 0), 0);
                  const pendingAmount = monthLogs.filter(bill => !bill.verified).reduce((sum, bill) => sum + (parseFloat(bill.amount) || 0), 0);

                  return (
                    <div className="card" style={{ display: 'flex', justifyContent: 'space-around', padding: '0.6rem 0.4rem', backgroundColor: 'var(--bg-charcoal)', color: 'var(--text-light)', border: 'none' }}>
                      <div style={{ textAlign: 'center', flex: 1 }}>
                        <div style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Total Amount</div>
                        <div style={{ fontSize: '15px', fontWeight: 'bold', color: 'var(--color-orange)' }}>₹{totalAmount.toFixed(2)}</div>
                      </div>
                      <div style={{ borderLeft: '1px solid #444', height: '30px', alignSelf: 'center' }}></div>
                      <div style={{ textAlign: 'center', flex: 1 }}>
                        <div style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Verified</div>
                        <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#51cf66' }}>₹{verifiedAmount.toFixed(2)}</div>
                      </div>
                      <div style={{ borderLeft: '1px solid #444', height: '30px', alignSelf: 'center' }}></div>
                      <div style={{ textAlign: 'center', flex: 1 }}>
                        <div style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Pending</div>
                        <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#ff922b' }}>₹{pendingAmount.toFixed(2)}</div>
                      </div>
                    </div>
                  );
                })()}

                {/* Filters Card */}
                <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', padding: '0.75rem' }}>
                  <h4 style={{ fontSize: '12px', margin: 0, color: 'var(--bg-charcoal)' }}>Filters & Search</h4>

                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div className="form-group" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
                      <label className="form-label" style={{ fontSize: '10px' }}>Filter Status</label>
                      <select
                        className="form-control"
                        value={supBillFilterStatus}
                        onChange={(e) => setSupBillFilterStatus(e.target.value)}
                        style={{ fontSize: '13px', padding: '0.4rem' }}
                      >
                        <option value="all">All Statuses</option>
                        <option value="pending">Pending Only</option>
                        <option value="verified">Verified Only</option>
                      </select>
                    </div>

                    <div className="form-group" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
                      <label className="form-label" style={{ fontSize: '10px' }}>Search Notes / Amount</label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Search notes, amount, date..."
                        value={supBillFilterSearch}
                        onChange={(e) => setSupBillFilterSearch(e.target.value)}
                        style={{ fontSize: '13px', padding: '0.4rem' }}
                      />
                    </div>
                  </div>

                  {(supBillFilterStatus !== 'all' || supBillFilterSearch !== '') && (
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        setSupBillFilterStatus('all');
                        setSupBillFilterSearch('');
                      }}
                      style={{ alignSelf: 'flex-start', padding: '0.2rem 0.5rem', fontSize: '11px', textTransform: 'none', width: 'auto', marginTop: '0.25rem' }}
                    >
                      Clear Filters
                    </button>
                  )}
                </div>

                {/* Table Card */}
                <div className="card card-table-container">
                  {(() => {
                    const filteredLogs = myRecentBills
                      .filter(bill => {
                        if (!bill.date || !matchesCutoff(bill, viewingOlderSupBills)) return false;
                        const parts = bill.date.split('-');
                        if (parts.length < 2) return false;
                        const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                        const mName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
                        return mName === selectedSupervisorMonth;
                      })
                      .filter(bill => {
                        const matchesStatus =
                          supBillFilterStatus === 'all' ||
                          (supBillFilterStatus === 'verified' && bill.verified) ||
                          (supBillFilterStatus === 'pending' && !bill.verified);

                        const matchesSearch =
                          !supBillFilterSearch ||
                          (bill.note && bill.note.toLowerCase().includes(supBillFilterSearch.toLowerCase())) ||
                          (bill.amount && bill.amount.toString().includes(supBillFilterSearch)) ||
                          (bill.date && formatDate(bill.date).toLowerCase().includes(supBillFilterSearch.toLowerCase()));

                        return matchesStatus && matchesSearch;
                      });

                    if (filteredLogs.length === 0) {
                      return (
                        <div style={{ textAlign: 'center', padding: '1.5rem 0' }}>
                          <p style={{ color: 'var(--text-muted)', fontSize: '13px', marginBottom: '0.5rem' }}>No bills match the active filters.</p>
                          {(supBillFilterStatus !== 'all' || supBillFilterSearch !== '') && (
                            <button
                              className="btn btn-outline btn-sm"
                              onClick={() => {
                                setSupBillFilterStatus('all');
                                setSupBillFilterSearch('');
                              }}
                              style={{ width: 'auto', display: 'inline-flex', padding: '0.2rem 0.5rem', fontSize: '11px', textTransform: 'none' }}
                            >
                              Clear Filters
                            </button>
                          )}
                        </div>
                      );
                    }

                    return (
                      <table className="ledger-table bills-table">
                        <thead>
                          <tr>
                            <th className="col-date">DATE</th>
                            <th className="col-desc">ITEM</th>
                            <th className="col-amount">AMOUNT</th>
                            <th className="col-status">{isBillDeleteMode ? 'DELETE' : 'VERIFY'}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredLogs.map(bill => (
                            <tr key={bill.id}>
                              <td style={{ whiteSpace: 'nowrap' }}>{formatDate(bill.date)}</td>
                              <td style={{ verticalAlign: 'middle' }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                                  <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>{bill.note || 'No description'}</span>
                                  {bill.photo_url && (
                                    <img
                                      src={bill.photo_url}
                                      alt="Receipt Chit"
                                      onClick={() => setSelectedPhoto(bill.photo_url)}
                                      className="ledger-bill-thumb"
                                      style={{ flexShrink: 0 }}
                                    />
                                  )}
                                </div>
                              </td>
                              <td style={{ textAlign: 'right', fontWeight: 'bold', whiteSpace: 'nowrap' }}>
                                ₹{parseFloat(bill.amount).toFixed(2)}
                              </td>
                              <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                                {isBillDeleteMode ? (
                                  bill.verified ? (
                                    <span className="badge-verified" style={{ fontSize: '11px', opacity: 0.6 }}>Verified</span>
                                  ) : (
                                    <button
                                      className="btn btn-danger btn-sm"
                                      onClick={() => setDeletingBillLog(bill)}
                                      style={{ padding: '0.15rem 0.4rem', fontSize: '11px', textTransform: 'none', width: 'auto' }}
                                    >
                                      Delete
                                    </button>
                                  )
                                ) : (
                                  <span className={bill.verified ? "badge-verified" : "badge-pending"} style={{ fontSize: '11px' }}>
                                    {bill.verified ? 'Verified' : 'Pending'}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    );
                  })()}
                </div>
              </div>
            )
          ) : (
            <>
              {/* Supervisor Identity Header */}
              <div className="site-project-header">
                <h2 className="project-title" style={{ textTransform: 'capitalize' }}>
                  Hi {supervisorUser.name}
                </h2>
              </div>

              {/* Summary Current Month Card */}
              {(() => {
                const { monthlyReports, currentInHandBalance } = getSupervisorMonthlySettlements(supervisorUser.id);
                const currentReport = monthlyReports.length > 0 ? monthlyReports[monthlyReports.length - 1] : null;
                const displayMonthName = currentReport ? currentReport.month : new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' });
                const inflow = currentReport ? currentReport.inflow : 0;
                const outflowExp = currentReport ? currentReport.outflowExpenditures : 0;
                const outflowBills = currentReport ? currentReport.outflowBills : 0;
                const inHand = currentReport ? currentReport.cashLeft : currentInHandBalance;
                const openingBal = currentReport ? currentReport.openingBalance : 0;

                return (
                  <div className="current-month-summary-card">
                    <div className="summary-card-header">
                      <div className="summary-card-title">
                        <span className="month-badge-dot"></span>
                        <span>{displayMonthName} Summary</span>
                      </div>
                      <div className="summary-opening-tag">
                        Opening Bal: ₹{openingBal.toFixed(2)}
                      </div>
                    </div>

                    <div className="summary-grid-2x2">
                      <div className="summary-stat-box">
                        <span className="stat-label">Cash Received (Inflow)</span>
                        <span className="stat-value text-success">₹{inflow.toFixed(2)}</span>
                      </div>
                      <div className="summary-stat-box">
                        <span className="stat-label">Outflows (Payouts)</span>
                        <span className="stat-value text-danger">₹{outflowExp.toFixed(2)}</span>
                      </div>
                      <div className="summary-stat-box">
                        <span className="stat-label">Bills (Receipts)</span>
                        <span className="stat-value text-danger">₹{outflowBills.toFixed(2)}</span>
                      </div>
                      <div className="summary-stat-box summary-stat-inhand">
                        <span className="stat-label">In Hand Balance</span>
                        <span className="stat-value text-dark">₹{inHand.toFixed(2)}</span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Segmented Sub-Tab Navigation Bar */}
              <div className="segmented-nav">
                <button
                  className={`segmented-nav-btn ${supervisorTab === 'income' ? 'active' : ''}`}
                  onClick={() => {
                    setSupervisorTab('income');
                    setSelectedSupervisorIncomeMonth(null);
                    setIsDeleteMode(false);
                    setDeletingLog(null);
                    setIsIncDeleteMode(false);
                    setDeletingIncLog(null);
                    setIsBillDeleteMode(false);
                    setDeletingBillLog(null);
                    setViewingOlderSupIncome(false);
                  }}
                >
                  Income
                </button>
                <button
                  className={`segmented-nav-btn ${supervisorTab === 'expenditure' ? 'active' : ''}`}
                  onClick={() => {
                    setSupervisorTab('expenditure');
                    setSelectedSupervisorExpenditureMonth(null);
                    setSupExpFilterLabourerId('all');
                    setSupExpFilterStatus('all');
                    setSupExpFilterDate('');
                    setIsDeleteMode(false);
                    setDeletingLog(null);
                    setIsIncDeleteMode(false);
                    setDeletingIncLog(null);
                    setIsBillDeleteMode(false);
                    setDeletingBillLog(null);
                    setViewingOlderSupExpenditure(false);
                  }}
                >
                  Expenditure
                </button>
                <button
                  className={`segmented-nav-btn ${supervisorTab === 'bills' ? 'active' : ''}`}
                  onClick={() => {
                    setSupervisorTab('bills');
                    setSelectedSupervisorMonth(null);
                    setIsDeleteMode(false);
                    setDeletingLog(null);
                    setIsIncDeleteMode(false);
                    setDeletingIncLog(null);
                    setIsBillDeleteMode(false);
                    setDeletingBillLog(null);
                    setViewingOlderSupBills(false);
                  }}
                >
                  Bills
                </button>
                <button
                  className={`segmented-nav-btn ${supervisorTab === 'settlement' ? 'active' : ''}`}
                  onClick={() => {
                    setSupervisorTab('settlement');
                    setIsDeleteMode(false);
                    setDeletingLog(null);
                    setIsIncDeleteMode(false);
                    setDeletingIncLog(null);
                    setIsBillDeleteMode(false);
                    setDeletingBillLog(null);
                    setViewingOlderSupSettlements(false);
                  }}
                >
                  Settlement
                </button>
              </div>

              {/* Offline Sync Status Badge */}
              {offlineCount > 0 && (
                <div style={{
                  backgroundColor: '#fffbeb',
                  border: '1px solid #fef3c7',
                  borderRadius: '6px',
                  padding: '0.5rem 0.75rem',
                  marginBottom: '1rem',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '12px',
                  color: '#b45309',
                  fontWeight: 600
                }}>
                  <span>⏳ {offlineCount} entr{offlineCount === 1 ? 'y' : 'ies'} waiting to sync{failedSyncCount > 0 ? ` (${failedSyncCount} rejected — tap Sync Now to retry, or delete it)` : ''}</span>
                  <button 
                    type="button"
                    className="btn btn-secondary btn-sm" 
                    onClick={() => syncOfflineQueue({ manual: true })} 
                    disabled={syncingOffline}
                    style={{ padding: '2px 8px', fontSize: '11px', margin: 0, height: 'auto', minHeight: 'unset' }}
                  >
                    {syncingOffline ? 'Syncing...' : 'Sync Now'}
                  </button>
                </div>
              )}

              {supervisorTab === 'income' && (
                /* TAB A: INCOME LOGS (CASH INFLOW) */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {/* Form */}
                  <form onSubmit={handleIncomeSubmit} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <h3 style={{ fontSize: '14px', margin: 0 }}>Record Received Cash</h3>

                    <div className="form-group">
                      <label className="form-label">CASH AMOUNT (₹)</label>
                      <input
                        type="number"
                        className="form-control"
                        placeholder="0.00"
                        step="0.01"
                        min="1"
                        value={incomeAmount}
                        onChange={(e) => setIncomeAmount(e.target.value)}
                        required
                        style={{ fontSize: '1.2rem', fontWeight: 'bold', color: 'var(--color-orange)' }}
                      />
                    </div>

                    <div className="form-group">
                      <label className="form-label">LOG DATE</label>
                      <input
                        type="date"
                        className="form-control"
                        value={incomeDate}
                        onChange={(e) => setIncomeDate(e.target.value)}
                        max={todayStr}
                        required
                      />
                    </div>

                    <div className="form-group">
                      <label className="form-label">NOTES / REMARKS</label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="E.g., Received from Amit at head office"
                        value={incomeNote}
                        onChange={(e) => setIncomeNote(e.target.value)}
                      />
                    </div>

                    <button type="submit" className="btn btn-primary" disabled={actionLoading}>
                      {actionLoading ? 'Syncing...' : 'Log Cash Received'}
                    </button>
                  </form>

                  {/* History */}
                  <div className="card" style={{ padding: '0.75rem', overflowX: 'auto' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        {viewingOlderSupIncome && (
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() => setViewingOlderSupIncome(false)}
                            style={{ padding: '0.2rem 0.5rem', fontSize: '11px', width: 'auto' }}
                          >
                            ← Back to Current Logs
                          </button>
                        )}
                        <h3 style={{ fontSize: '14px', margin: 0 }}>
                          {viewingOlderSupIncome ? 'Older Logs (Till 7 Nov 2026) - Inflow' : 'Inflow History'}
                        </h3>
                      </div>
                    </div>
                    {(() => {
                      const olderIncome = incomeLogs.filter(i => i.date && i.date <= CUTOFF_DATE);
                      const freshIncome = incomeLogs.filter(i => !i.date || i.date > CUTOFF_DATE);

                      if (viewingOlderSupIncome) {
                        const olderMonths = getMonthsWithStats(olderIncome);
                        if (olderMonths.length === 0) {
                          return <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '1rem' }}>No older records found.</p>;
                        }
                        return (
                          <div className="month-list">
                            {olderMonths.map(m => (
                              <div key={m.name} className="month-list-row" onClick={() => setSelectedSupervisorIncomeMonth(m.name)}>
                                <div className="month-row-left">
                                  <div className="month-row-folder-icon">📁</div>
                                  <span className="month-row-name">{m.name}</span>
                                </div>
                                <div className="month-row-badges">
                                </div>
                              </div>
                            ))}
                          </div>
                        );
                      }

                      const freshMonths = getMonthsWithStats(freshIncome);

                      return (
                        <div className="month-list">
                          {/* Folder for older logs bundle if present */}
                          {olderIncome.length > 0 && (
                            <div
                              className="month-list-row"
                              onClick={() => setViewingOlderSupIncome(true)}
                              style={{ backgroundColor: '#fff9db', borderColor: '#fcc419' }}
                            >
                              <div className="month-row-left">
                                <div className="month-row-folder-icon" style={{ backgroundColor: '#fcc419', color: '#212529' }}>🗄️</div>
                                <span className="month-row-name" style={{ fontWeight: 700, color: '#d9480f' }}>
                                  Older Logs (Till 7 Nov 2026)
                                </span>
                              </div>
                              <div className="month-row-badges">
                                <span className="badge-verified" style={{ backgroundColor: '#fff3bf', color: '#d9480f', border: '1px solid #ffd43b', fontSize: '11px' }}>
                                  {olderIncome.length} Logs Archived
                                </span>
                              </div>
                            </div>
                          )}

                          {freshMonths.map(m => (
                            <div key={m.name} className="month-list-row" onClick={() => setSelectedSupervisorIncomeMonth(m.name)}>
                              <div className="month-row-left">
                                <div className="month-row-folder-icon">📁</div>
                                <span className="month-row-name">{m.name}</span>
                              </div>
                              <div className="month-row-badges">
                              </div>
                            </div>
                          ))}

                          {freshMonths.length === 0 && olderIncome.length === 0 && (
                            <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '1rem' }}>No cash records found.</p>
                          )}
                          {freshMonths.length === 0 && olderIncome.length > 0 && (
                            <p style={{ color: 'var(--text-muted)', fontSize: '12px', textAlign: 'center', padding: '0.75rem', fontStyle: 'italic' }}>
                              All previous logs bundled into the Older Logs folder above. Fresh logs will appear here.
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {supervisorTab === 'expenditure' && (
                /* TAB B: EXPENDITURE LOGS (CASH OUTFLOW) */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {/* Form */}
                  <form onSubmit={handleExpenditureSubmit} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <h3 style={{ fontSize: '14px', margin: 0 }}>Record Outgoing Cash Payout</h3>
                    <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: '-0.4rem 0 0.25rem 0', fontStyle: 'italic' }}>
                      💡 Only record cash payouts here (e.g. wages, small items without bills). If you have a bill/receipt photo, log it under the **Bills** tab instead.
                    </p>

                    {/* Outflow type selector */}
                    <div className="form-group">
                      <label className="form-label">PAYOUT TYPE</label>
                      <div className="segmented-nav" style={{ marginBottom: 0 }}>
                        <button
                          type="button"
                          className={`segmented-nav-btn ${expenditureType === 'labour' ? 'active' : ''}`}
                          onClick={() => setExpenditureType('labour')}
                        >
                          Labourer Wages
                        </button>
                        <button
                          type="button"
                          className={`segmented-nav-btn ${expenditureType === 'general' ? 'active' : ''}`}
                          onClick={() => setExpenditureType('general')}
                        >
                          Site Expense
                        </button>
                        <button
                          type="button"
                          className={`segmented-nav-btn ${expenditureType === 'supervisor' ? 'active' : ''}`}
                          onClick={() => setExpenditureType('supervisor')}
                        >
                          To Supervisors
                        </button>
                      </div>
                    </div>

                    <div className="form-group">
                      <label className="form-label">AMOUNT PAID (₹)</label>
                      <input
                        type="number"
                        className="form-control"
                        placeholder="0.00"
                        step="0.01"
                        min="1"
                        value={expenditureAmount}
                        onChange={(e) => setExpenditureAmount(e.target.value)}
                        required
                        style={{ fontSize: '1.2rem', fontWeight: 'bold', color: 'var(--color-orange)' }}
                      />
                    </div>

                    {expenditureType === 'labour' && (
                      <div className="form-group">
                        <label className="form-label">LABOURER NAME</label>
                        <input
                          type="text"
                          className="form-control"
                          placeholder="E.g., Ramesh Kumar"
                          value={otherLabourerName}
                          onChange={(e) => setOtherLabourerName(e.target.value)}
                          list="recent-labourers-list"
                          required
                        />
                        <datalist id="recent-labourers-list">
                          {getUniqueLabourerNames(expenditureLogs).map(name => (
                            <option key={name} value={name} />
                          ))}
                        </datalist>
                      </div>
                    )}

                    {expenditureType === 'supervisor' && (
                      <div className="form-group">
                        <label className="form-label">SELECT SUPERVISOR</label>
                        <select
                          className="form-control"
                          value={selectedToSupervisorId}
                          onChange={(e) => setSelectedToSupervisorId(e.target.value)}
                          required
                        >
                          <option value="" disabled>-- Choose Supervisor --</option>
                          {supervisors
                            .filter(s => s.id !== supervisorUser.id)
                            .map(s => (
                              <option key={s.id} value={s.id}>{s.name}</option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="form-group">
                      <label className="form-label">LOG DATE</label>
                      <input
                        type="date"
                        className="form-control"
                        value={expenditureDate}
                        onChange={(e) => setExpenditureDate(e.target.value)}
                        max={todayStr}
                        required
                      />
                    </div>

                    <div className="form-group">
                      <label className="form-label">DESCRIPTION / REMARK <span style={{ textTransform: 'none', color: 'var(--text-muted)', fontSize: '10px' }}>(Optional)</span></label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder={expenditureType === 'supervisor' ? "E.g., advance, settlement" : (expenditureType === 'labour' ? "E.g., Excavator support helper wage" : "E.g., Fuel excavator, tea for workers, etc...")}
                        value={expenditureNote}
                        onChange={(e) => setExpenditureNote(e.target.value)}
                      />
                    </div>

                    <button type="submit" className="btn btn-primary" disabled={actionLoading}>
                      {actionLoading ? 'Syncing...' : 'Log Payout Outflow'}
                    </button>
                  </form>

                  {/* History */}
                  <div className="card" style={{ padding: '0.75rem', overflowX: 'auto' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        {viewingOlderSupExpenditure && (
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() => setViewingOlderSupExpenditure(false)}
                            style={{ padding: '0.2rem 0.5rem', fontSize: '11px', width: 'auto' }}
                          >
                            ← Back to Current Logs
                          </button>
                        )}
                        <h3 style={{ fontSize: '14px', margin: 0 }}>
                          {viewingOlderSupExpenditure ? 'Older Logs (Till 7 Nov 2026) - Outflow' : 'Outflow History'}
                        </h3>
                      </div>
                    </div>
                    {(() => {
                      const olderExp = expenditureLogs.filter(e => e.date && e.date <= CUTOFF_DATE);
                      const freshExp = expenditureLogs.filter(e => !e.date || e.date > CUTOFF_DATE);

                      if (viewingOlderSupExpenditure) {
                        const olderMonths = getMonthsWithStats(olderExp);
                        if (olderMonths.length === 0) {
                          return <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '1rem' }}>No older payout records found.</p>;
                        }
                        return (
                          <div className="month-list">
                            {olderMonths.map(m => (
                              <div key={m.name} className="month-list-row" onClick={() => setSelectedSupervisorExpenditureMonth(m.name)}>
                                <div className="month-row-left">
                                  <div className="month-row-folder-icon">📁</div>
                                  <span className="month-row-name">{m.name}</span>
                                </div>
                                <div className="month-row-badges">
                                  {m.pendingCount > 0 && <span className="badge-pending">{m.pendingCount} Pending</span>}
                                </div>
                              </div>
                            ))}
                          </div>
                        );
                      }

                      const freshMonths = getMonthsWithStats(freshExp);

                      return (
                        <div className="month-list">
                          {/* Folder for older logs bundle if present */}
                          {olderExp.length > 0 && (
                            <div
                              className="month-list-row"
                              onClick={() => setViewingOlderSupExpenditure(true)}
                              style={{ backgroundColor: '#fff9db', borderColor: '#fcc419' }}
                            >
                              <div className="month-row-left">
                                <div className="month-row-folder-icon" style={{ backgroundColor: '#fcc419', color: '#212529' }}>🗄️</div>
                                <span className="month-row-name" style={{ fontWeight: 700, color: '#d9480f' }}>
                                  Older Logs (Till 7 Nov 2026)
                                </span>
                              </div>
                              <div className="month-row-badges">
                                <span className="badge-verified" style={{ backgroundColor: '#fff3bf', color: '#d9480f', border: '1px solid #ffd43b', fontSize: '11px' }}>
                                  {olderExp.length} Logs Archived
                                </span>
                              </div>
                            </div>
                          )}

                          {freshMonths.map(m => (
                            <div key={m.name} className="month-list-row" onClick={() => setSelectedSupervisorExpenditureMonth(m.name)}>
                              <div className="month-row-left">
                                <div className="month-row-folder-icon">📁</div>
                                <span className="month-row-name">{m.name}</span>
                              </div>
                              <div className="month-row-badges">
                                {m.pendingCount > 0 && <span className="badge-pending">{m.pendingCount} Pending</span>}
                              </div>
                            </div>
                          ))}

                          {freshMonths.length === 0 && olderExp.length === 0 && (
                            <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '1rem' }}>No payout records found.</p>
                          )}
                          {freshMonths.length === 0 && olderExp.length > 0 && (
                            <p style={{ color: 'var(--text-muted)', fontSize: '12px', textAlign: 'center', padding: '0.75rem', fontStyle: 'italic' }}>
                              All previous payouts bundled into the Older Logs folder above. Fresh logs will appear here.
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {supervisorTab === 'bills' && (
                /* TAB C: BILLS (EXISTING RECEIPT UPLOADS) */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <form onSubmit={handleExpenseSubmit} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <h3 style={{ fontSize: '14px', margin: 0 }}>Upload Material Receipt Bill</h3>
                    <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: '-0.4rem 0 0.25rem 0', fontStyle: 'italic' }}>
                      💡 Do not log this bill under Cash Expenditures. Logging it here is sufficient and unique.
                    </p>

                    {/* Amount input */}
                    <div className="form-group">
                      <label className="form-label">BILL AMOUNT (₹)</label>
                      <input
                        type="number"
                        className="form-control"
                        placeholder="0.00"
                        step="0.01"
                        min="0.01"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        required
                        style={{ fontSize: '1.2rem', fontWeight: 'bold', color: 'var(--color-orange)' }}
                      />
                    </div>

                    {/* Photo Capture widget */}
                    <div className="form-group">
                      <label className="form-label">ATTACH BILL RECEIPT PHOTO</label>

                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        id="receipt-photo-camera"
                        onChange={handleFileChange}
                        style={{ display: 'none' }}
                      />
                      <input
                        type="file"
                        accept="image/*"
                        id="receipt-photo-gallery"
                        onChange={handleFileChange}
                        style={{ display: 'none' }}
                      />

                      {loading ? (
                        <div className="camera-card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.4rem', padding: '1.5rem', border: '2px dashed var(--border-color)', borderRadius: '6px' }}>
                          <div className="loader" style={{ color: 'var(--color-orange)' }}></div>
                          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Compressing Image...</span>
                        </div>
                      ) : previewUrl ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', alignItems: 'center', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '0.75rem', backgroundColor: '#f8fafc' }}>
                          <img src={previewUrl} alt="Compressed preview" style={{ maxWidth: '100%', maxHeight: '180px', borderRadius: '4px', objectFit: 'contain' }} />
                          <span style={{ fontSize: '12px', color: 'var(--color-success)', fontWeight: '600' }}>
                            ✓ Compressed under 150KB
                          </span>
                          <div style={{ display: 'flex', gap: '0.5rem', width: '100%', marginTop: '0.25rem' }}>
                            <label htmlFor="receipt-photo-camera" className="btn btn-secondary btn-sm" style={{ flex: 1, display: 'inline-flex', justifyContent: 'center', alignItems: 'center', gap: '0.2rem', cursor: 'pointer', fontSize: '12px', padding: '0.35rem 0.5rem', margin: 0 }}>
                              📷 Retake
                            </label>
                            <label htmlFor="receipt-photo-gallery" className="btn btn-secondary btn-sm" style={{ flex: 1, display: 'inline-flex', justifyContent: 'center', alignItems: 'center', gap: '0.2rem', cursor: 'pointer', fontSize: '12px', padding: '0.35rem 0.5rem', margin: 0 }}>
                              🖼️ Gallery
                            </label>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <label
                            htmlFor="receipt-photo-camera"
                            className="camera-card"
                            style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', border: '2px dashed var(--border-color)', borderRadius: '6px', padding: '1.25rem 0.5rem', cursor: 'pointer', textAlign: 'center', gap: '0.25rem' }}
                          >
                            <span style={{ fontSize: '24px' }}>📷</span>
                            <span style={{ fontSize: '13px', fontWeight: '600' }}>Take Photo</span>
                            <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Open Camera</span>
                          </label>

                          <label
                            htmlFor="receipt-photo-gallery"
                            className="camera-card"
                            style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', border: '2px dashed var(--border-color)', borderRadius: '6px', padding: '1.25rem 0.5rem', cursor: 'pointer', textAlign: 'center', gap: '0.25rem' }}
                          >
                            <span style={{ fontSize: '24px' }}>🖼️</span>
                            <span style={{ fontSize: '13px', fontWeight: '600' }}>Photo Gallery</span>
                            <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Choose Image</span>
                          </label>
                        </div>
                      )}
                    </div>

                    {/* Note input */}
                    <div className="form-group">
                      <label className="form-label">NOTE / DESCRIPTION</label>
                      <textarea
                        className="form-control"
                        rows="2"
                        placeholder="Fuel excavator, tea for workers, etc..."
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </div>

                    {/* Date selector */}
                    <div className="form-group">
                      <label className="form-label">LOG DATE</label>
                      <input
                        type="date"
                        className="form-control"
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                        max={todayStr}
                        required
                      />
                    </div>

                    <button type="submit" className="btn btn-primary btn-submit-chit" disabled={actionLoading || loading}>
                      {actionLoading ? 'Syncing...' : 'Send Chit to Office'}
                    </button>
                  </form>

                  {/* Supervisor Recent Bills list */}
                  <div className="card" style={{ padding: '0.75rem', overflowX: 'auto' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        {viewingOlderSupBills && (
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={() => setViewingOlderSupBills(false)}
                            style={{ padding: '0.2rem 0.5rem', fontSize: '11px', width: 'auto' }}
                          >
                            ← Back to Current Logs
                          </button>
                        )}
                        <h3 style={{ fontSize: '1.1rem', margin: 0 }}>
                          {viewingOlderSupBills ? 'Older Logs (Till 7 Nov 2026) - Bills' : 'My Recent Bills'}
                        </h3>
                      </div>
                    </div>

                    {(() => {
                      const olderBills = myRecentBills.filter(b => b.date && b.date <= CUTOFF_DATE);
                      const freshBills = myRecentBills.filter(b => !b.date || b.date > CUTOFF_DATE);

                      if (viewingOlderSupBills) {
                        const olderMonths = getMonthsWithStats(olderBills);
                        if (olderMonths.length === 0) {
                          return <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-muted)', fontSize: '13px' }}>No older bills found.</div>;
                        }
                        return (
                          <div className="month-list">
                            {olderMonths.map(m => (
                              <div key={m.name} className="month-list-row" onClick={() => setSelectedSupervisorMonth(m.name)}>
                                <div className="month-row-left">
                                  <div className="month-row-folder-icon">📁</div>
                                  <span className="month-row-name">{m.name}</span>
                                </div>
                                <div className="month-row-badges">
                                  {m.pendingCount > 0 && <span className="badge-pending">{m.pendingCount} Pending</span>}
                                </div>
                              </div>
                            ))}
                          </div>
                        );
                      }

                      const freshMonths = getMonthsWithStats(freshBills);

                      return (
                        <div className="month-list">
                          {/* Folder for older bills bundle if present */}
                          {olderBills.length > 0 && (
                            <div
                              className="month-list-row"
                              onClick={() => setViewingOlderSupBills(true)}
                              style={{ backgroundColor: '#fff9db', borderColor: '#fcc419' }}
                            >
                              <div className="month-row-left">
                                <div className="month-row-folder-icon" style={{ backgroundColor: '#fcc419', color: '#212529' }}>🗄️</div>
                                <span className="month-row-name" style={{ fontWeight: 700, color: '#d9480f' }}>
                                  Older Logs (Till 7 Nov 2026)
                                </span>
                              </div>
                              <div className="month-row-badges">
                                <span className="badge-verified" style={{ backgroundColor: '#fff3bf', color: '#d9480f', border: '1px solid #ffd43b', fontSize: '11px' }}>
                                  {olderBills.length} Bills Archived
                                </span>
                              </div>
                            </div>
                          )}

                          {freshMonths.map(m => (
                            <div key={m.name} className="month-list-row" onClick={() => setSelectedSupervisorMonth(m.name)}>
                              <div className="month-row-left">
                                <div className="month-row-folder-icon">📁</div>
                                <span className="month-row-name">{m.name}</span>
                              </div>
                              <div className="month-row-badges">
                                {m.pendingCount > 0 && <span className="badge-pending">{m.pendingCount} Pending</span>}
                              </div>
                            </div>
                          ))}

                          {freshMonths.length === 0 && olderBills.length === 0 && (
                            <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-muted)', fontSize: '13px' }}>
                              No bills synced yet.
                            </div>
                          )}
                          {freshMonths.length === 0 && olderBills.length > 0 && (
                            <div style={{ textAlign: 'center', padding: '0.75rem', color: 'var(--text-muted)', fontSize: '12px', fontStyle: 'italic' }}>
                              All previous bills bundled into the Older Logs folder above. Fresh bills will appear here.
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {supervisorTab === 'settlement' && (
                <div className="card" style={{ padding: '0.75rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      {viewingOlderSupSettlements && (
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={() => setViewingOlderSupSettlements(false)}
                          style={{ padding: '0.2rem 0.5rem', fontSize: '11px', width: 'auto' }}
                        >
                          ← Back to Current Settlements
                        </button>
                      )}
                      <h3 style={{ fontSize: '14px', margin: 0 }}>
                        {viewingOlderSupSettlements ? 'Older Settlements (Till 7 Nov 2026)' : 'My Monthly Settlements'}
                      </h3>
                    </div>
                  </div>
                  {(() => {
                    const { monthlyReports: freshReports } = getSupervisorMonthlySettlements(supervisorUser.id, false);
                    const { monthlyReports: olderReports } = getSupervisorMonthlySettlements(supervisorUser.id, true);

                    const reportsToDisplay = viewingOlderSupSettlements ? olderReports : freshReports;

                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        {/* Folder to view older settlements if not already viewing them and older settlements exist */}
                        {!viewingOlderSupSettlements && olderReports.length > 0 && (
                          <div
                            className="month-list-row"
                            onClick={() => setViewingOlderSupSettlements(true)}
                            style={{ backgroundColor: '#fff9db', borderColor: '#fcc419' }}
                          >
                            <div className="month-row-left">
                              <div className="month-row-folder-icon" style={{ backgroundColor: '#fcc419', color: '#212529' }}>🗄️</div>
                              <span className="month-row-name" style={{ fontWeight: 700, color: '#d9480f' }}>
                                Older Settlements (Till 7 Nov 2026)
                              </span>
                            </div>
                            <div className="month-row-badges">
                              <span className="badge-verified" style={{ backgroundColor: '#fff3bf', color: '#d9480f', border: '1px solid #ffd43b', fontSize: '11px' }}>
                                {olderReports.length} Months Archived
                              </span>
                            </div>
                          </div>
                        )}

                        {reportsToDisplay.length === 0 && (
                          <p style={{ color: 'var(--text-muted)', fontSize: '13px', padding: '1rem', textAlign: 'center' }}>
                            {viewingOlderSupSettlements ? 'No older settlements on record.' : 'No fresh settlements yet.'}
                          </p>
                        )}

                        {reportsToDisplay.slice().reverse().map(report => (
                          <div
                            key={report.month}
                            className={`settlement-card ${report.isSettled ? 'settled' : 'pending'}`}
                          >
                            <div className="settlement-header">
                              <div className="settlement-header-main">
                                <span className="settlement-month">
                                  {report.month}{viewingOlderSupSettlements && report.month === 'November 2026' ? ' (Till 7 Nov)' : ''}
                                </span>
                                <span className={`settlement-status-pill ${report.isSettled ? 'settled' : 'pending'}`}>
                                  {viewingOlderSupSettlements && report.month === 'November 2026' ? '🗄️ Archived' : (report.isSettled ? '✓ Settled' : 'Pending')}
                                </span>
                              </div>
                              <div className="settlement-opening-bal">
                                <span className="bal-label">Opening Bal</span>
                                <span className="bal-amount">₹{report.openingBalance.toFixed(2)}</span>
                              </div>
                            </div>

                            <div className="settlement-metrics-grid">
                              <div className="metric-box inflow-box">
                                <span className="metric-label">Cash Received</span>
                                <span className="metric-value">₹{report.inflow.toFixed(2)}</span>
                              </div>
                              <div className="metric-box payout-box">
                                <span className="metric-label">Payouts Outflow</span>
                                <span className="metric-value">₹{report.outflowExpenditures.toFixed(2)}</span>
                              </div>
                              <div className="metric-box bills-box">
                                <span className="metric-label">Bills (Receipts)</span>
                                <span className="metric-value">₹{report.outflowBills.toFixed(2)}</span>
                              </div>
                              <div className="metric-box inhand-box">
                                <span className="metric-label">In Hand (Month End)</span>
                                <span className="metric-value">₹{report.cashLeft.toFixed(2)}</span>
                              </div>
                            </div>

                            {report.isSettled && (
                              <>
                                <div className="settlement-calc-section">
                                  <div className="salary-input-wrapper">
                                    <span className="salary-label">Monthly Salary</span>
                                    <span style={{ fontSize: '15px', fontWeight: '700', fontFamily: 'var(--font-mono)', color: '#0f172a' }}>
                                      ₹{report.salary.toFixed(2)}
                                    </span>
                                  </div>
                                  <div className={`calc-result-box ${report.netSalary < 0 ? 'owes' : 'excess'}`}>
                                    <span className="calc-label">
                                      {report.netSalary < 0 ? 'Company Owes' : (report.netSalary > 0 ? 'Excess Cash Carried' : 'Balance')}
                                    </span>
                                    <span className="calc-value">
                                      ₹{Math.abs(report.netSalary).toFixed(2)}
                                    </span>
                                  </div>
                                </div>
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    padding: '0.5rem 0.75rem',
                                    borderRadius: '8px',
                                    border: `1px solid ${report.amountReceived ? '#b2f2bb' : '#e2e8f0'}`,
                                    backgroundColor: report.amountReceived ? '#ebfbee' : '#f8fafc',
                                    fontSize: '12px',
                                    fontWeight: '600',
                                    color: report.amountReceived ? '#2b8a3e' : '#64748b'
                                  }}
                                >
                                  <span>Settlement Balance Status</span>
                                  <span>{report.amountReceived ? '✓ Amount Received' : '⏳ Not Received Yet'}</span>
                                </div>
                              </>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              )}

            </>
          )}
        </div>
      )}

      {/* 5. SCREEN: OFFICE ADMIN DASHBOARD */}
      {screen === 'admin-dashboard' && (
        <div className="admin-container">

          {/* Admin Tabs */}
          {selectedAdminSup === null && (
            <div className="segmented-nav">
              <button
                className={`segmented-nav-btn ${activeTab === 'logs' ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab('logs');
                  setExpFilterLabourerId('all');
                  setExpFilterStatus('all');
                  setFilterDate('');
                  setFilterStatus('all');
                  setSelectedLookupLabourerId('');
                  setNewLabourerName('');
                  setNewSupName('');
                  setNewSupPin('');
                  setSelectedAdminMonth(null);
                  setSelectedAdminSup(null);
                }}
              >
                <span className="desktop-only">Supervisor </span>Logs
              </button>
              <button
                className={`segmented-nav-btn ${activeTab === 'admin-logs' ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab('admin-logs');
                  setSelectedAdminMyMonth(null);
                  setAdminMyDeleteLog(null);
                  setExpFilterLabourerId('all');
                  setExpFilterStatus('all');
                  setFilterDate('');
                  setFilterStatus('all');
                  setSelectedLookupLabourerId('');
                  setNewLabourerName('');
                  setNewSupName('');
                  setNewSupPin('');
                  setSelectedAdminMonth(null);
                  setSelectedAdminSup(null);
                }}
              >
                My Logs
              </button>
              <button
                className={`segmented-nav-btn ${activeTab === 'supervisors' ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab('supervisors');
                  setExpFilterLabourerId('all');
                  setExpFilterStatus('all');
                  setFilterDate('');
                  setFilterStatus('all');
                  setSelectedLookupLabourerId('');
                  setNewLabourerName('');
                  setNewSupName('');
                  setNewSupPin('');
                  setSelectedAdminMonth(null);
                  setSelectedAdminSup(null);
                }}
              >
                <span className="desktop-only">Manage </span>Supervisors
              </button>
              <button
                className={`segmented-nav-btn ${activeTab === 'labourers' ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab('labourers');
                  setExpFilterLabourerId('all');
                  setExpFilterStatus('all');
                  setFilterDate('');
                  setFilterStatus('all');
                  setSelectedLookupLabourerId('');
                  setNewLabourerName('');
                  setNewSupName('');
                  setNewSupPin('');
                  setSelectedAdminMonth(null);
                  setSelectedAdminSup(null);
                }}
              >
                <span className="desktop-only">Manage </span>Labourers
              </button>
            </div>
          )}

          {/* TAB 1: SUPERVISOR LOGS */}
          {activeTab === 'logs' && (
            <div>
              {selectedAdminSup === null ? (
                // A. MAIN FLAT LIST VIEW: SHOW ALL SUPERVISORS
                <div>
                  <div style={{ marginBottom: '1rem' }}>
                    <h2 style={{ fontSize: '1.4rem' }}>Select Supervisor to Verify</h2>
                    <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>
                      Click on a site supervisor to view their logged receipt chits and verify details.
                    </p>
                  </div>

                  {supervisors.length === 0 ? (
                    <div className="card" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)', fontSize: '13px' }}>
                      No supervisors configured in the system. Go to "Manage Supervisors" to add one.
                    </div>
                  ) : (
                    <div className="supervisor-grid">
                      {supervisorsWithStats.map(sup => {
                        // Extract first two letters for avatar initials
                        const initials = sup.name
                          .split(' ')
                          .map(w => w[0])
                          .join('')
                          .substring(0, 2);

                        // Select a background color dynamically based on initials
                        const colors = ['#e8590c', '#1c7ed6', '#37b24d', '#7048e8', '#f59f00', '#1098ad', '#ae3ec9'];
                        const colorIndex = sup.name.charCodeAt(0) % colors.length;
                        const avatarBg = colors[colorIndex];

                        return (
                          <div
                            key={sup.id}
                            className="supervisor-cube-card"
                            onClick={() => {
                              setSelectedAdminSup(sup);
                              setFilterDate(''); // Clear date filter when entering a new supervisor
                              setFilterStatus('all'); // Reset status filter
                              setExpFilterLabourerId('all'); // Reset expenditure filters
                              setExpFilterStatus('all');
                              setSelectedAdminMonth(null); // Clear selected month folder
                              setAdminLogsTab('income'); // Reset sub-tab to income
                              setViewingOlderAdminLogs(false);
                              setViewingOlderAdminSettlements(false);
                            }}
                          >
                            <div className="supervisor-avatar" style={{ backgroundColor: avatarBg }}>
                              {initials}
                            </div>
                            <h3 className="supervisor-name">{sup.name}</h3>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                // B. DRILL-DOWN VIEW: SHOW DETAILED LOGS FOR THE SELECTED SUPERVISOR
                <div>

                  {/* Top nav bar inside drill-down */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      {selectedAdminMonth && adminLogsTab === 'bills' ? (
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={() => setSelectedAdminMonth(null)}
                          style={{ padding: '0.25rem 0.5rem' }}
                        >
                          Back to Months
                        </button>
                      ) : (
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={() => {
                            setSelectedAdminSup(null);
                            setSelectedAdminMonth(null);
                            setExpFilterLabourerId('all');
                            setExpFilterStatus('all');
                            setFilterDate('');
                            setFilterStatus('all');
                          }}
                          style={{ padding: '0.25rem 0.5rem' }}
                        >
                          Back to List
                        </button>
                      )}
                      <h2 style={{ fontSize: '1.25rem', margin: 0 }}>
                        {selectedAdminSup.name} {selectedAdminMonth && adminLogsTab === 'bills' ? `/ ${selectedAdminMonth}` : ''}
                      </h2>
                    </div>
                  </div>

                  {/* Summary Current Month Card */}
                  {(() => {
                    const { monthlyReports, currentInHandBalance } = getSupervisorMonthlySettlements(selectedAdminSup.id);
                    const currentReport = monthlyReports.length > 0 ? monthlyReports[monthlyReports.length - 1] : null;
                    const displayMonthName = currentReport ? currentReport.month : new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' });
                    const inflow = currentReport ? currentReport.inflow : 0;
                    const outflowExp = currentReport ? currentReport.outflowExpenditures : 0;
                    const outflowBills = currentReport ? currentReport.outflowBills : 0;
                    const inHand = currentReport ? currentReport.cashLeft : currentInHandBalance;
                    const openingBal = currentReport ? currentReport.openingBalance : 0;

                    return (
                      <div className="current-month-summary-card">
                        <div className="summary-card-header">
                          <div className="summary-card-title">
                            <span className="month-badge-dot"></span>
                            <span>{displayMonthName} Summary</span>
                          </div>
                          <div className="summary-opening-tag">
                            Opening Bal: ₹{openingBal.toFixed(2)}
                          </div>
                        </div>

                        <div className="summary-grid-2x2">
                          <div className="summary-stat-box">
                            <span className="stat-label">Cash Received (Inflow)</span>
                            <span className="stat-value text-success">₹{inflow.toFixed(2)}</span>
                          </div>
                          <div className="summary-stat-box">
                            <span className="stat-label">Outflows (Payouts)</span>
                            <span className="stat-value text-danger">₹{outflowExp.toFixed(2)}</span>
                          </div>
                          <div className="summary-stat-box">
                            <span className="stat-label">Bills (Receipts)</span>
                            <span className="stat-value text-danger">₹{outflowBills.toFixed(2)}</span>
                          </div>
                          <div className="summary-stat-box summary-stat-inhand">
                            <span className="stat-label">In Hand Balance</span>
                            <span className="stat-value text-dark">₹{inHand.toFixed(2)}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Segmented Sub-Tab Navigation Bar */}
                  <div className="segmented-nav">
                    <button
                      className={`segmented-nav-btn ${adminLogsTab === 'income' ? 'active' : ''}`}
                      onClick={() => {
                        setAdminLogsTab('income');
                        setSelectedAdminMonth(null);
                        setExpFilterLabourerId('all');
                        setExpFilterStatus('all');
                        setFilterDate('');
                        setFilterStatus('all');
                        setViewingOlderAdminLogs(false);
                      }}
                    >
                      Income
                    </button>
                    <button
                      className={`segmented-nav-btn ${adminLogsTab === 'expenditure' ? 'active' : ''}`}
                      onClick={() => {
                        setAdminLogsTab('expenditure');
                        setSelectedAdminMonth(null);
                        setExpFilterLabourerId('all');
                        setExpFilterStatus('all');
                        setFilterDate('');
                        setFilterStatus('all');
                        setViewingOlderAdminLogs(false);
                      }}
                    >
                      Expenditure
                    </button>
                    <button
                      className={`segmented-nav-btn ${adminLogsTab === 'bills' ? 'active' : ''}`}
                      onClick={() => {
                        setAdminLogsTab('bills');
                        setSelectedAdminMonth(null);
                        setExpFilterLabourerId('all');
                        setExpFilterStatus('all');
                        setFilterDate('');
                        setFilterStatus('all');
                        setViewingOlderAdminLogs(false);
                      }}
                    >
                      Bills
                    </button>
                    <button
                      className={`segmented-nav-btn ${adminLogsTab === 'settlement' ? 'active' : ''}`}
                      onClick={() => {
                        setAdminLogsTab('settlement');
                        setSelectedAdminMonth(null);
                        setViewingOlderAdminSettlements(false);
                      }}
                    >
                      Settlement
                    </button>
                  </div>

                  {/* Sub-tab 1: INCOME HISTORY */}
                  {adminLogsTab === 'income' && (
                    <div>
                      {selectedAdminMonth === null ? (
                        // Month Folders for Income
                        <div className="card" style={{ padding: '0.75rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              {viewingOlderAdminLogs && (
                                <button
                                  className="btn btn-outline btn-sm"
                                  onClick={() => setViewingOlderAdminLogs(false)}
                                  style={{ padding: '0.2rem 0.5rem', fontSize: '11px', width: 'auto' }}
                                >
                                  ← Back to Current Logs
                                </button>
                              )}
                              <h3 style={{ fontSize: '14px', margin: 0 }}>
                                {viewingOlderAdminLogs ? 'Older Logs (Till 7 Nov 2026) - Inflow' : 'Monthly Inflow Folders'}
                              </h3>
                            </div>
                          </div>
                          {(() => {
                            const allSupIncome = incomeLogs.filter(i => i.supervisor_id === selectedAdminSup.id);
                            const olderIncome = allSupIncome.filter(i => i.date && i.date <= CUTOFF_DATE);
                            const freshIncome = allSupIncome.filter(i => !i.date || i.date > CUTOFF_DATE);

                            if (viewingOlderAdminLogs) {
                              const olderMonths = getMonthsWithStats(olderIncome);
                              if (olderMonths.length === 0) {
                                return <p style={{ color: 'var(--text-muted)', fontSize: '13px', padding: '1rem', textAlign: 'center' }}>No older cash records found for this supervisor.</p>;
                              }
                              return (
                                <div className="month-list">
                                  {olderMonths.map(m => (
                                    <div key={m.name} className="month-list-row" onClick={() => setSelectedAdminMonth(m.name)}>
                                      <div className="month-row-left">
                                        <div className="month-row-folder-icon">📁</div>
                                        <span className="month-row-name">{m.name}</span>
                                      </div>
                                      <div className="month-row-badges">
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              );
                            }

                            const freshMonths = getMonthsWithStats(freshIncome);

                            return (
                              <div className="month-list">
                                {/* Older logs bundle folder */}
                                {olderIncome.length > 0 && (
                                  <div
                                    className="month-list-row"
                                    onClick={() => setViewingOlderAdminLogs(true)}
                                    style={{ backgroundColor: '#fff9db', borderColor: '#fcc419' }}
                                  >
                                    <div className="month-row-left">
                                      <div className="month-row-folder-icon" style={{ backgroundColor: '#fcc419', color: '#212529' }}>🗄️</div>
                                      <span className="month-row-name" style={{ fontWeight: 700, color: '#d9480f' }}>
                                        Older Logs (Till 7 Nov 2026)
                                      </span>
                                    </div>
                                    <div className="month-row-badges">
                                      <span className="badge-verified" style={{ backgroundColor: '#fff3bf', color: '#d9480f', border: '1px solid #ffd43b', fontSize: '11px' }}>
                                        {olderIncome.length} Logs Archived
                                      </span>
                                    </div>
                                  </div>
                                )}

                                {freshMonths.map(m => (
                                  <div key={m.name} className="month-list-row" onClick={() => setSelectedAdminMonth(m.name)}>
                                    <div className="month-row-left">
                                      <div className="month-row-folder-icon">📁</div>
                                      <span className="month-row-name">{m.name}</span>
                                    </div>
                                    <div className="month-row-badges">
                                    </div>
                                  </div>
                                ))}

                                {freshMonths.length === 0 && olderIncome.length === 0 && (
                                  <p style={{ color: 'var(--text-muted)', fontSize: '13px', padding: '1rem', textAlign: 'center' }}>No cash records found for this supervisor.</p>
                                )}
                                {freshMonths.length === 0 && olderIncome.length > 0 && (
                                  <p style={{ color: 'var(--text-muted)', fontSize: '12px', textAlign: 'center', padding: '0.75rem', fontStyle: 'italic' }}>
                                    All previous logs bundled into the Older Logs folder above. Fresh logs will appear here.
                                  </p>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      ) : (
                        // Table Ledger for selected month
                        <div className="card card-table-container">
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                            <h3 style={{ fontSize: '14px', margin: 0 }}>Cash Received (Income) - {selectedAdminMonth}{viewingOlderAdminLogs ? ' (Older Logs)' : ''}</h3>
                            <button
                              className="btn btn-outline btn-sm"
                              onClick={() => setSelectedAdminMonth(null)}
                              style={{ width: 'auto', padding: '0.2rem 0.5rem', fontSize: '12px' }}
                            >
                              ← Back to Months
                            </button>
                          </div>
                          {(() => {
                            const filteredIncome = incomeLogs.filter(i => {
                              const matchesSup = i.supervisor_id === selectedAdminSup.id;
                              if (!matchesSup || !i.date || !matchesCutoff(i, viewingOlderAdminLogs)) return false;

                              const parts = i.date.split('-');
                              if (parts.length < 2) return false;
                              const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                              const mName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
                              return mName === selectedAdminMonth;
                            });

                            if (filteredIncome.length === 0) {
                              return <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '1rem' }}>No cash records found for this month.</p>;
                            }

                            return (
                              <table className="ledger-table inc-table">
                                <thead>
                                  <tr>
                                    <th className="col-date">DATE</th>
                                    <th className="col-desc">FROM</th>
                                    <th className="col-amount">AMOUNT</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {filteredIncome.map(log => (
                                    <tr key={log.id}>
                                      <td style={{ whiteSpace: 'nowrap' }}>{formatDate(log.date)}</td>
                                      <td>{log.note || 'Office Admin'}</td>
                                      <td style={{ textAlign: 'right', fontWeight: 'bold', color: 'var(--color-success)', whiteSpace: 'nowrap' }}>
                                        ₹{parseFloat(log.amount).toFixed(2)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Sub-tab 2: EXPENDITURE HISTORY */}
                  {adminLogsTab === 'expenditure' && (
                    <div>
                      {selectedAdminMonth === null ? (
                        // Month Folders for Expenditure
                        <div className="card" style={{ padding: '0.75rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              {viewingOlderAdminLogs && (
                                <button
                                  className="btn btn-outline btn-sm"
                                  onClick={() => setViewingOlderAdminLogs(false)}
                                  style={{ padding: '0.2rem 0.5rem', fontSize: '11px', width: 'auto' }}
                                >
                                  ← Back to Current Logs
                                </button>
                              )}
                              <h3 style={{ fontSize: '14px', margin: 0 }}>
                                {viewingOlderAdminLogs ? 'Older Logs (Till 7 Nov 2026) - Outflow' : 'Monthly Outflow Folders'}
                              </h3>
                            </div>
                          </div>
                          {(() => {
                            const allSupExp = expenditureLogs.filter(e => e.supervisor_id === selectedAdminSup.id);
                            const olderExp = allSupExp.filter(e => e.date && e.date <= CUTOFF_DATE);
                            const freshExp = allSupExp.filter(e => !e.date || e.date > CUTOFF_DATE);

                            if (viewingOlderAdminLogs) {
                              const olderMonths = getMonthsWithStats(olderExp);
                              if (olderMonths.length === 0) {
                                return <p style={{ color: 'var(--text-muted)', fontSize: '13px', padding: '1rem', textAlign: 'center' }}>No older payout records found for this supervisor.</p>;
                              }
                              return (
                                <div className="month-list">
                                  {olderMonths.map(m => (
                                    <div key={m.name} className="month-list-row" onClick={() => setSelectedAdminMonth(m.name)}>
                                      <div className="month-row-left">
                                        <div className="month-row-folder-icon">📁</div>
                                        <span className="month-row-name">{m.name}</span>
                                      </div>
                                      <div className="month-row-badges">
                                        {m.pendingCount > 0 && <span className="badge-pending">{m.pendingCount} Pending</span>}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              );
                            }

                            const freshMonths = getMonthsWithStats(freshExp);

                            return (
                              <div className="month-list">
                                {/* Older logs bundle folder */}
                                {olderExp.length > 0 && (
                                  <div
                                    className="month-list-row"
                                    onClick={() => setViewingOlderAdminLogs(true)}
                                    style={{ backgroundColor: '#fff9db', borderColor: '#fcc419' }}
                                  >
                                    <div className="month-row-left">
                                      <div className="month-row-folder-icon" style={{ backgroundColor: '#fcc419', color: '#212529' }}>🗄️</div>
                                      <span className="month-row-name" style={{ fontWeight: 700, color: '#d9480f' }}>
                                        Older Logs (Till 7 Nov 2026)
                                      </span>
                                    </div>
                                    <div className="month-row-badges">
                                      <span className="badge-verified" style={{ backgroundColor: '#fff3bf', color: '#d9480f', border: '1px solid #ffd43b', fontSize: '11px' }}>
                                        {olderExp.length} Logs Archived
                                      </span>
                                    </div>
                                  </div>
                                )}

                                {freshMonths.map(m => (
                                  <div key={m.name} className="month-list-row" onClick={() => setSelectedAdminMonth(m.name)}>
                                    <div className="month-row-left">
                                      <div className="month-row-folder-icon">📁</div>
                                      <span className="month-row-name">{m.name}</span>
                                    </div>
                                    <div className="month-row-badges">
                                      {m.pendingCount > 0 && <span className="badge-pending">{m.pendingCount} Pending</span>}
                                    </div>
                                  </div>
                                ))}

                                {freshMonths.length === 0 && olderExp.length === 0 && (
                                  <p style={{ color: 'var(--text-muted)', fontSize: '13px', padding: '1rem', textAlign: 'center' }}>No payout records found for this supervisor.</p>
                                )}
                                {freshMonths.length === 0 && olderExp.length > 0 && (
                                  <p style={{ color: 'var(--text-muted)', fontSize: '12px', textAlign: 'center', padding: '0.75rem', fontStyle: 'italic' }}>
                                    All previous payouts bundled into the Older Logs folder above. Fresh logs will appear here.
                                  </p>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      ) : (
                        // Table Ledger for selected month (with filters)
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>

                          {/* Filters & Back Button Row */}
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                            <button
                              className="btn btn-outline btn-sm"
                              onClick={() => {
                                setSelectedAdminMonth(null);
                                setExpFilterLabourerId('all');
                                setExpFilterStatus('all');
                                setExpFilterOtherSearch('');
                              }}
                              style={{ width: 'auto', padding: '0.2rem 0.5rem', fontSize: '12px' }}
                            >
                              ← Back to Months
                            </button>
                            <h3 style={{ fontSize: '14px', margin: 0 }}>Cash Spent (Expenditure) - {selectedAdminMonth}{viewingOlderAdminLogs ? ' (Older Logs)' : ''}</h3>
                          </div>

                          {/* Filters: Labourer Selector + Status Dropdown */}
                          {(() => {
                            const adminMonthLogs = expenditureLogs.filter(e => {
                              if (!selectedAdminSup || e.supervisor_id !== selectedAdminSup.id) return false;
                              if (!e.date || !matchesCutoff(e, viewingOlderAdminLogs)) return false;
                              const parts = e.date.split('-');
                              if (parts.length < 2) return false;
                              const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                              const mName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
                              return mName === selectedAdminMonth;
                            });
                            const adminMonthLabourers = getUniqueLabourerNames(adminMonthLogs);
                            const adminAllLabourers = getUniqueLabourerNames(expenditureLogs.filter(e => selectedAdminSup && e.supervisor_id === selectedAdminSup.id && matchesCutoff(e, viewingOlderAdminLogs)));
                            const adminOtherLabourers = adminAllLabourers.filter(name => !adminMonthLabourers.some(m => m.toLowerCase() === name.toLowerCase()));

                            return (
                              <div className="card admin-filter-row" style={{ padding: '0.5rem', display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                                <div className="form-group" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
                                  <label className="form-label" style={{ fontSize: '10px' }}>FILTER BY LABOURER</label>
                                  <select
                                    className="form-control"
                                    value={expFilterLabourerId}
                                    onChange={(e) => {
                                      setExpFilterLabourerId(e.target.value);
                                      if (e.target.value !== 'labourers') {
                                        setExpFilterOtherSearch('');
                                      }
                                    }}
                                    style={{ padding: '0.35rem 0.5rem', fontSize: '13px' }}
                                  >
                                    <option value="all">All Payouts</option>
                                    <option value="general">General Site Expenses Only</option>
                                    <option value="supervisor">Payments to Supervisors</option>
                                    <option value="labourers">Labourers</option>
                                  </select>
                                </div>

                                {expFilterLabourerId === 'labourers' && (
                                  <div className="form-group" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
                                    <label className="form-label" style={{ fontSize: '10px' }}>LABOURER NAME</label>
                                    <select
                                      className="form-control"
                                      value={expFilterOtherSearch}
                                      onChange={(e) => setExpFilterOtherSearch(e.target.value)}
                                      style={{ padding: '0.35rem 0.5rem', fontSize: '13px' }}
                                    >
                                      <option value="">All Labourers</option>
                                      {adminMonthLabourers.map(name => (
                                        <option key={name} value={name}>{name}</option>
                                      ))}
                                      {adminOtherLabourers.length > 0 && (
                                        <optgroup label="Other Months">
                                          {adminOtherLabourers.map(name => (
                                            <option key={name} value={name}>{name}</option>
                                          ))}
                                        </optgroup>
                                      )}
                                    </select>
                                  </div>
                                )}

                                <div className="form-group" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
                                  <label className="form-label" style={{ fontSize: '10px' }}>FILTER STATUS</label>
                                  <select
                                    className="form-control"
                                    value={expFilterStatus}
                                    onChange={(e) => setExpFilterStatus(e.target.value)}
                                    style={{ padding: '0.35rem 0.5rem', fontSize: '13px' }}
                                  >
                                    <option value="all">All Logs</option>
                                    <option value="pending">Pending Only</option>
                                    <option value="verified">Verified Only</option>
                                  </select>
                                </div>
                              </div>
                            );
                          })()}

                          {/* Table container */}
                          <div className="card card-table-container">
                            {(() => {
                              const filteredExp = expenditureLogs.filter(e => {
                                const matchesSup = e.supervisor_id === selectedAdminSup.id;
                                if (!matchesSup || !e.date || !matchesCutoff(e, viewingOlderAdminLogs)) return false;

                                const parts = e.date.split('-');
                                if (parts.length < 2) return false;
                                const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                                const mName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
                                if (mName !== selectedAdminMonth) return false;

                                const matchesLabourer =
                                  expFilterLabourerId === 'all' ||
                                  (expFilterLabourerId === 'general' && e.type === 'general') ||
                                  (expFilterLabourerId === 'supervisor' && e.type === 'supervisor') ||
                                  (expFilterLabourerId === 'labourers' && e.type === 'labour' && (!expFilterOtherSearch || (e.labourer_name && e.labourer_name.trim().toLowerCase() === expFilterOtherSearch.trim().toLowerCase())));
                                const matchesStatus =
                                  expFilterStatus === 'all' ||
                                  (expFilterStatus === 'verified' && e.verified) ||
                                  (expFilterStatus === 'pending' && !e.verified);
                                return matchesLabourer && matchesStatus;
                              });

                              if (filteredExp.length === 0) {
                                return <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '1rem' }}>No payout records match the selected filters.</p>;
                              }

                              return (
                                <table className="ledger-table exp-table">
                                  <thead>
                                    <tr>
                                      <th className="col-date">DATE</th>
                                      <th className="col-desc">ITEM</th>
                                      <th className="col-amount">AMOUNT</th>
                                      <th className="col-status">VERIFY</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {filteredExp.map(log => (
                                      <tr key={log.id}>
                                        <td style={{ whiteSpace: 'nowrap' }}>{formatDate(log.date)}</td>
                                        <td>
                                          {log.type === 'labour' ? (
                                            <span><strong>Labour:</strong> {log.labourer_name} {log.note && `(${log.note})`}</span>
                                          ) : log.type === 'supervisor' ? (
                                            <span><strong>To Supervisor:</strong> {log.to_supervisor_name} {log.note && `(${log.note})`}</span>
                                          ) : (
                                            <span><strong>General:</strong> {log.note || 'Site expense'}</span>
                                          )}
                                        </td>
                                        <td style={{ textAlign: 'right', fontWeight: 'bold', color: 'var(--color-danger)', whiteSpace: 'nowrap' }}>
                                          ₹{parseFloat(log.amount).toFixed(2)}
                                        </td>
                                        <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                                          <label style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', gap: '0.2rem', margin: 0 }}>
                                            <input
                                              type="checkbox"
                                              checked={!!log.verified}
                                              onChange={() => handleToggleVerifyExpenditure(log)}
                                              disabled={actionLoading}
                                              style={{ width: '15px', height: '15px', accentColor: '#ea580c', cursor: 'pointer' }}
                                            />
                                          </label>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              );
                            })()}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Sub-tab 3: BILLS */}
                  {adminLogsTab === 'bills' && (
                    <div>
                      {selectedAdminMonth === null ? (
                        // Month Folders for Bills
                        <div className="card" style={{ padding: '0.75rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              {viewingOlderAdminLogs && (
                                <button
                                  className="btn btn-outline btn-sm"
                                  onClick={() => setViewingOlderAdminLogs(false)}
                                  style={{ padding: '0.2rem 0.5rem', fontSize: '11px', width: 'auto' }}
                                >
                                  ← Back to Current Logs
                                </button>
                              )}
                              <h3 style={{ fontSize: '14px', margin: 0 }}>
                                {viewingOlderAdminLogs ? 'Older Logs (Till 7 Nov 2026) - Bills' : 'Monthly Log Folders'}
                              </h3>
                            </div>
                          </div>
                          {(() => {
                            const allSupExpenses = expenses.filter(exp => exp.supervisor_id === selectedAdminSup.id || exp.supervisor_name === selectedAdminSup.name);
                            const olderExpenses = allSupExpenses.filter(exp => exp.date && exp.date <= CUTOFF_DATE);
                            const freshExpenses = allSupExpenses.filter(exp => !exp.date || exp.date > CUTOFF_DATE);

                            if (viewingOlderAdminLogs) {
                              const olderMonths = getMonthsWithStats(olderExpenses);
                              if (olderMonths.length === 0) {
                                return <p style={{ color: 'var(--text-muted)', fontSize: '13px', padding: '1rem', textAlign: 'center' }}>No older bills found for this supervisor.</p>;
                              }
                              return (
                                <div className="month-list">
                                  {olderMonths.map(m => (
                                    <div key={m.name} className="month-list-row" onClick={() => setSelectedAdminMonth(m.name)}>
                                      <div className="month-row-left">
                                        <div className="month-row-folder-icon">📁</div>
                                        <span className="month-row-name">{m.name}</span>
                                      </div>
                                      <div className="month-row-badges">
                                        {m.pendingCount > 0 && <span className="badge-pending">{m.pendingCount} Pending</span>}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              );
                            }

                            const freshMonths = getMonthsWithStats(freshExpenses);

                            return (
                              <div className="month-list">
                                {/* Older logs bundle folder */}
                                {olderExpenses.length > 0 && (
                                  <div
                                    className="month-list-row"
                                    onClick={() => setViewingOlderAdminLogs(true)}
                                    style={{ backgroundColor: '#fff9db', borderColor: '#fcc419' }}
                                  >
                                    <div className="month-row-left">
                                      <div className="month-row-folder-icon" style={{ backgroundColor: '#fcc419', color: '#212529' }}>🗄️</div>
                                      <span className="month-row-name" style={{ fontWeight: 700, color: '#d9480f' }}>
                                        Older Logs (Till 7 Nov 2026)
                                      </span>
                                    </div>
                                    <div className="month-row-badges">
                                      <span className="badge-verified" style={{ backgroundColor: '#fff3bf', color: '#d9480f', border: '1px solid #ffd43b', fontSize: '11px' }}>
                                        {olderExpenses.length} Bills Archived
                                      </span>
                                    </div>
                                  </div>
                                )}

                                {freshMonths.map(m => (
                                  <div key={m.name} className="month-list-row" onClick={() => setSelectedAdminMonth(m.name)}>
                                    <div className="month-row-left">
                                      <div className="month-row-folder-icon">📁</div>
                                      <span className="month-row-name">{m.name}</span>
                                    </div>
                                    <div className="month-row-badges">
                                      {m.pendingCount > 0 && <span className="badge-pending">{m.pendingCount} Pending</span>}
                                    </div>
                                  </div>
                                ))}

                                {freshMonths.length === 0 && olderExpenses.length === 0 && (
                                  <p style={{ color: 'var(--text-muted)', fontSize: '13px', padding: '1rem', textAlign: 'center' }}>No logs found for this supervisor.</p>
                                )}
                                {freshMonths.length === 0 && olderExpenses.length > 0 && (
                                  <p style={{ color: 'var(--text-muted)', fontSize: '12px', textAlign: 'center', padding: '0.75rem', fontStyle: 'italic' }}>
                                    All previous bills bundled into the Older Logs folder above. Fresh logs will appear here.
                                  </p>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      ) : (
                        // Table Ledger for selected month (with filters)
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>

                          {/* Filters & Back Button Row */}
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                            <button
                              className="btn btn-outline btn-sm"
                              onClick={() => {
                                setSelectedAdminMonth(null);
                                setFilterDate('');
                                setFilterStatus('all');
                              }}
                              style={{ width: 'auto', padding: '0.2rem 0.5rem', fontSize: '12px' }}
                            >
                              ← Back to Months
                            </button>
                            <h3 style={{ fontSize: '14px', margin: 0 }}>Receipt Bills (Verify Chits) - {selectedAdminMonth}{viewingOlderAdminLogs ? ' (Older Logs)' : ''}</h3>
                          </div>

                          {/* Filters: Date Selector + Status Dropdown */}
                          <div className="card admin-filter-row" style={{ padding: '0.5rem', display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                            <div className="form-group" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
                              <label className="form-label" style={{ fontSize: '10px' }}>FILTER BY DATE</label>
                              <div style={{ display: 'flex', gap: '0.25rem' }}>
                                <input
                                  type="date"
                                  className="form-control"
                                  value={filterDate}
                                  onChange={(e) => setFilterDate(e.target.value)}
                                  style={{ padding: '0.35rem 0.5rem', fontSize: '13px' }}
                                />
                                {filterDate && (
                                  <button
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => setFilterDate('')}
                                    style={{ padding: '0.35rem 0.5rem', width: 'auto' }}
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="form-group" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
                              <label className="form-label" style={{ fontSize: '10px' }}>FILTER STATUS</label>
                              <select
                                className="form-control"
                                value={filterStatus}
                                onChange={(e) => setFilterStatus(e.target.value)}
                                style={{ padding: '0.35rem 0.5rem', fontSize: '13px' }}
                              >
                                <option value="all">All Logs</option>
                                <option value="pending">Pending Only</option>
                                <option value="verified">Verified Only</option>
                              </select>
                            </div>
                          </div>

                          {/* Bills Ledger Table */}
                          <div className="card card-table-container">
                            {(() => {
                              const filteredExpenses = expenses.filter(exp => {
                                const matchesSupervisor = exp.supervisor_id === selectedAdminSup.id || exp.supervisor_name === selectedAdminSup.name;
                                if (!matchesSupervisor || !exp.date || !matchesCutoff(exp, viewingOlderAdminLogs)) return false;

                                const parts = exp.date.split('-');
                                if (parts.length < 2) return false;
                                const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                                const mName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
                                if (mName !== selectedAdminMonth) return false;

                                const matchesStatus =
                                  filterStatus === 'all' ||
                                  (filterStatus === 'verified' && exp.verified) ||
                                  (filterStatus === 'pending' && !exp.verified);
                                const matchesDate = !filterDate || exp.date === filterDate;
                                return matchesStatus && matchesDate;
                              });

                              if (filteredExpenses.length === 0) {
                                return <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '1rem' }}>No bills match the selected filters.</p>;
                              }

                              return (
                                <table className="ledger-table bills-table">
                                  <thead>
                                    <tr>
                                      <th className="col-date">DATE</th>
                                      <th className="col-desc">ITEM</th>
                                      <th className="col-amount">AMOUNT</th>
                                      <th className="col-status">VERIFY</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {filteredExpenses.map(exp => (
                                      <tr key={exp.id}>
                                        <td style={{ whiteSpace: 'nowrap' }}>{formatDate(exp.date)}</td>
                                        <td style={{ verticalAlign: 'middle' }}>
                                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                                            <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>{exp.note || 'No description'}</span>
                                            {exp.photo_url && (
                                              <img
                                                src={exp.photo_url}
                                                alt="Chit Thumbnail"
                                                className="ledger-bill-thumb"
                                                onClick={() => setSelectedPhoto(exp.photo_url)}
                                                style={{ flexShrink: 0 }}
                                              />
                                            )}
                                          </div>
                                        </td>
                                        <td style={{ textAlign: 'right', fontWeight: 'bold', whiteSpace: 'nowrap' }}>
                                          ₹{parseFloat(exp.amount).toFixed(2)}
                                        </td>
                                        <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                                          <label style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', gap: '0.2rem', margin: 0 }}>
                                            <input
                                              type="checkbox"
                                              checked={!!exp.verified}
                                              onChange={() => handleToggleVerify(exp)}
                                              disabled={actionLoading}
                                              style={{ width: '15px', height: '15px', accentColor: '#ea580c', cursor: 'pointer' }}
                                            />
                                          </label>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              );
                            })()}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {adminLogsTab === 'settlement' && (
                    <div className="card" style={{ padding: '0.75rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          {viewingOlderAdminSettlements && (
                            <button
                              className="btn btn-outline btn-sm"
                              onClick={() => setViewingOlderAdminSettlements(false)}
                              style={{ padding: '0.2rem 0.5rem', fontSize: '11px', width: 'auto' }}
                            >
                              ← Back to Current Settlements
                            </button>
                          )}
                          <h3 style={{ fontSize: '14px', margin: 0 }}>
                            {viewingOlderAdminSettlements ? 'Older Settlements (Till 7 Nov 2026)' : 'Monthly Cash Settlements'}
                          </h3>
                        </div>
                      </div>
                      {(() => {
                        const { monthlyReports: freshReports } = getSupervisorMonthlySettlements(selectedAdminSup.id, false);
                        const { monthlyReports: olderReports } = getSupervisorMonthlySettlements(selectedAdminSup.id, true);

                        const reportsToDisplay = viewingOlderAdminSettlements ? olderReports : freshReports;

                        return (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                            {/* Older settlements bundle folder if available */}
                            {!viewingOlderAdminSettlements && olderReports.length > 0 && (
                              <div
                                className="month-list-row"
                                onClick={() => setViewingOlderAdminSettlements(true)}
                                style={{ backgroundColor: '#fff9db', borderColor: '#fcc419' }}
                              >
                                <div className="month-row-left">
                                  <div className="month-row-folder-icon" style={{ backgroundColor: '#fcc419', color: '#212529' }}>🗄️</div>
                                  <span className="month-row-name" style={{ fontWeight: 700, color: '#d9480f' }}>
                                    Older Settlements (Till 7 Nov 2026)
                                  </span>
                                </div>
                                <div className="month-row-badges">
                                  <span className="badge-verified" style={{ backgroundColor: '#fff3bf', color: '#d9480f', border: '1px solid #ffd43b', fontSize: '11px' }}>
                                    {olderReports.length} Months Archived
                                  </span>
                                </div>
                              </div>
                            )}

                            {reportsToDisplay.length === 0 && (
                              <p style={{ color: 'var(--text-muted)', fontSize: '13px', padding: '1rem', textAlign: 'center' }}>
                                {viewingOlderAdminSettlements ? 'No older settlements on record.' : 'No fresh logs or history available for settlement.'}
                              </p>
                            )}

                            {reportsToDisplay.slice().reverse().map((report, idx, arr) => {
                              const prevChronologicalMonth = arr[idx + 1];
                              const isPrevMonthPending = prevChronologicalMonth && !prevChronologicalMonth.isSettled;
                              const hasUnverifiedItems = report.unverifiedExpenditures > 0 || report.unverifiedBills > 0;

                              const inputKey = `${selectedAdminSup.id}-${report.month}`;
                              const currentVal = salaryInputs[inputKey] !== undefined
                                ? salaryInputs[inputKey]
                                : (report.isSettled ? report.salary.toString() : '');

                              const numericSalary = parseFloat(currentVal || 0);
                              const calculatedNet = report.isSettled
                                ? report.netSalary
                                : (report.cashLeft - numericSalary);

                              return (
                                <div
                                  key={report.month}
                                  className={`settlement-card ${report.isSettled ? 'settled' : 'pending'}`}
                                >
                                  {/* Header */}
                                  <div className="settlement-header">
                                    <div className="settlement-header-main">
                                      <span className="settlement-month">
                                        {report.month}{viewingOlderAdminSettlements && report.month === 'November 2026' ? ' (Till 7 Nov)' : ''}
                                      </span>
                                      <span className={`settlement-status-pill ${report.isSettled ? 'settled' : 'pending'}`}>
                                        {viewingOlderAdminSettlements && report.month === 'November 2026' ? '🗄️ Archived' : (report.isSettled ? '✓ Settled' : 'Pending')}
                                      </span>
                                    </div>
                                    <div className="settlement-opening-bal">
                                      <span className="bal-label">Opening Bal</span>
                                      <span className="bal-amount">₹{report.openingBalance.toFixed(2)}</span>
                                    </div>
                                  </div>

                                  {/* Verification alert bar */}
                                  {!report.isSettled && (
                                    <div className={`settlement-verify-bar ${hasUnverifiedItems ? 'warning' : 'success'}`}>
                                      {hasUnverifiedItems ? (
                                        <>
                                          <span>⚠️</span>
                                          <span><strong>{report.unverifiedExpenditures + report.unverifiedBills}</strong> Unverified Item{report.unverifiedExpenditures + report.unverifiedBills > 1 ? 's' : ''} Pending Approval</span>
                                        </>
                                      ) : (
                                        <>
                                          <span>✓</span>
                                          <span>All Monthly Items Verified & Approved</span>
                                        </>
                                      )}
                                    </div>
                                  )}

                                  {/* 2x2 Metrics Grid */}
                                  <div className="settlement-metrics-grid">
                                    <div className="metric-box inflow-box">
                                      <span className="metric-label">Cash Received (Inflow)</span>
                                      <span className="metric-value">₹{report.inflow.toFixed(2)}</span>
                                    </div>
                                    <div className="metric-box payout-box">
                                      <span className="metric-label">Cash Spent (Payouts)</span>
                                      <span className="metric-value">₹{report.outflowExpenditures.toFixed(2)}</span>
                                    </div>
                                    <div className="metric-box bills-box">
                                      <span className="metric-label">Bills (Receipts)</span>
                                      <span className="metric-value">₹{report.outflowBills.toFixed(2)}</span>
                                    </div>
                                    <div className="metric-box inhand-box">
                                      <span className="metric-label">In Hand (Month End)</span>
                                      <span className="metric-value">₹{report.cashLeft.toFixed(2)}</span>
                                    </div>
                                  </div>

                                  {/* Salary Calculation Section */}
                                  <div className="settlement-calc-section">
                                    <div className="salary-input-wrapper">
                                      <label className="salary-label">Monthly Salary</label>
                                      <div className="input-with-symbol">
                                        <span className="currency-symbol">₹</span>
                                        <input
                                          type="number"
                                          className="salary-input"
                                          placeholder="E.g. 30000"
                                          value={currentVal}
                                          disabled={report.isSettled || actionLoading}
                                          onChange={(e) => setSalaryInputs(prev => ({ ...prev, [inputKey]: e.target.value }))}
                                        />
                                      </div>
                                    </div>
                                    <div className={`calc-result-box ${calculatedNet < 0 ? 'owes' : 'excess'}`}>
                                      <span className="calc-label">
                                        {calculatedNet < 0 ? 'Company Owes' : (calculatedNet > 0 ? 'Excess Cash' : 'Balance Amount')}
                                      </span>
                                      <span className="calc-value">
                                        ₹{Math.abs(calculatedNet).toFixed(2)}
                                      </span>
                                    </div>
                                  </div>

                                  {/* Action Buttons */}
                                  {viewingOlderAdminSettlements && report.month === 'November 2026' ? (
                                    <button
                                      className="settlement-btn btn-disabled"
                                      disabled
                                    >
                                      🗄️ Archived (Till 7 Nov)
                                    </button>
                                  ) : !report.isSettled ? (
                                    <button
                                      className={`settlement-btn ${!currentVal || actionLoading || isPrevMonthPending ? 'btn-disabled' : 'btn-active'}`}
                                      disabled={!currentVal || actionLoading || isPrevMonthPending}
                                      onClick={() => {
                                        setSettlementModalData({
                                          report,
                                          numericSalary,
                                          calculatedNet,
                                          supervisorId: selectedAdminSup.id,
                                          supervisorName: selectedAdminSup.name
                                        });
                                      }}
                                    >
                                      {isPrevMonthPending ? (
                                        <>🔒 Previous Month Pending</>
                                      ) : (
                                        <>✓ Mark as Settled</>
                                      )}
                                    </button>
                                  ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                                      <button
                                        type="button"
                                        disabled={actionLoading}
                                        onClick={() => handleToggleSettlementAmountReceived(selectedAdminSup.id, report.month, !report.amountReceived)}
                                        style={{
                                          width: '100%',
                                          padding: '0.6rem 0.85rem',
                                          borderRadius: '8px',
                                          border: `1.5px solid ${report.amountReceived ? '#40c057' : '#cbd5e1'}`,
                                          backgroundColor: report.amountReceived ? '#ebfbee' : '#f8fafc',
                                          color: report.amountReceived ? '#2b8a3e' : '#334155',
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'space-between',
                                          cursor: actionLoading ? 'not-allowed' : 'pointer',
                                          fontSize: '13px',
                                          fontWeight: '700',
                                          transition: 'all 0.15s ease'
                                        }}
                                      >
                                        <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                          <input
                                            type="checkbox"
                                            checked={report.amountReceived}
                                            readOnly
                                            style={{ width: '16px', height: '16px', accentColor: '#2b8a3e', cursor: 'pointer', pointerEvents: 'none', margin: 0 }}
                                          />
                                          <span>Amount Received</span>
                                        </span>
                                        <span
                                          style={{
                                            fontSize: '11px',
                                            fontWeight: '700',
                                            padding: '0.15rem 0.5rem',
                                            borderRadius: '999px',
                                            backgroundColor: report.amountReceived ? '#d3f9d8' : '#e2e8f0',
                                            color: report.amountReceived ? '#2b8a3e' : '#475569'
                                          }}
                                        >
                                          {report.amountReceived ? '✓ Received' : 'Not Received'}
                                        </span>
                                      </button>
                                      <button
                                        className="settlement-btn btn-unsettle"
                                        disabled={actionLoading}
                                        onClick={() => {
                                          setConfirmModal({
                                            message: `Unsettle ${report.month}?\n\nThis will delete the settlement record and make this month active again.`,
                                            isDanger: true,
                                            confirmText: 'Unsettle',
                                            onConfirm: async () => {
                                              setConfirmModal(null);
                                              setActionLoading(true);
                                              try {
                                                const res = await apiFetch('/api/settlements/unsettle', {
                                                  method: 'POST',
                                                  headers: { 'Content-Type': 'application/json' },
                                                  body: JSON.stringify({
                                                    supervisor_id: selectedAdminSup.id,
                                                    month: report.month
                                                  })
                                                });
                                                if (res.ok) {
                                                  triggerNotification('success', `Unsettled ${report.month}!`);
                                                  await fetchSettlements();
                                                } else {
                                                  triggerNotification('error', 'Failed to revert settlement.');
                                                }
                                              } catch (err) {
                                                triggerNotification('error', 'Connection error.');
                                              } finally {
                                                setActionLoading(false);
                                              }
                                            }
                                          });
                                        }}
                                      >
                                        🔄 Unsettle (Revert to Pending)
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB: MY LOGS (COMPANY & PERSONAL) - MATCHING SUPERVISOR TEMPLATE */}
          {activeTab === 'admin-logs' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Deletion Confirmation Modal */}
              {adminMyDeleteLog && (
                <div className="card" style={{ border: '1.5px solid var(--color-danger)', backgroundColor: '#fff5f5', padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 style={{ color: 'var(--color-danger)', margin: 0, fontSize: '1rem', fontWeight: 700 }}>
                      ⚠️ Confirm Deletion
                    </h3>
                    <button
                      type="button"
                      onClick={() => setAdminMyDeleteLog(null)}
                      style={{ background: 'none', border: 'none', fontSize: '18px', cursor: 'pointer', color: 'var(--text-muted)' }}
                    >
                      ✕
                    </button>
                  </div>
                  <p style={{ fontSize: '12.5px', color: '#4b5563', margin: 0 }}>
                    Are you sure you want to permanently delete this log entry?
                  </p>
                  <div style={{ backgroundColor: '#ffffff', border: '1px solid #fed7d7', borderRadius: '6px', padding: '0.6rem 0.75rem', fontSize: '12.5px', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Date:</span>
                      <strong className="mono">{formatDate(adminMyDeleteLog.date)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Type:</span>
                      <strong style={{ color: adminMyDeleteLog.entry_type === 'in' ? 'var(--color-success)' : 'var(--color-danger)' }}>
                        {adminMyDeleteLog.entry_type === 'in' ? 'Money In (Received)' : 'Money Out (Spent)'}
                      </strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Amount:</span>
                      <strong style={{ color: adminMyDeleteLog.entry_type === 'in' ? 'var(--color-success)' : 'var(--color-danger)', fontSize: '14px' }}>
                        ₹{parseFloat(adminMyDeleteLog.amount || 0).toFixed(2)}
                      </strong>
                    </div>
                    {adminMyDeleteLog.sub_type === 'labour' && adminMyDeleteLog.labourer_name && (
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Labourer:</span>
                        <strong>{adminMyDeleteLog.labourer_name}</strong>
                      </div>
                    )}
                    {adminMyDeleteLog.sub_type === 'supervisor' && adminMyDeleteLog.to_supervisor_name && (
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Supervisor:</span>
                        <strong>{adminMyDeleteLog.to_supervisor_name}</strong>
                      </div>
                    )}
                    {adminMyDeleteLog.note && (
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Note:</span>
                        <span style={{ textAlign: 'right', maxWidth: '65%' }}>{adminMyDeleteLog.note}</span>
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={actionLoading}
                      onClick={() => handleAdminDeleteUnifiedLog(adminMyDeleteLog.id)}
                      style={{ flex: 1, padding: '0.55rem', fontSize: '13px' }}
                    >
                      {actionLoading ? 'Deleting...' : 'Yes, Delete'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline"
                      disabled={actionLoading}
                      onClick={() => setAdminMyDeleteLog(null)}
                      style={{ flex: 1, padding: '0.55rem', fontSize: '13px' }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Summary Current Month Card (Exact Template of Screenshot 1) */}
              {(() => {
                const secLogs = adminUnifiedLogs.filter(l => (l.category || 'company') === adminSection);
                const { monthlyReports } = getAdminUnifiedMonthlyStats(adminSection);
                const currentReport = monthlyReports.length > 0 ? monthlyReports[monthlyReports.length - 1] : null;
                const displayMonthName = currentReport ? currentReport.month : new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' });
                const targetMonth = selectedAdminMyMonth || displayMonthName;

                const targetLogs = secLogs.filter(l => {
                  if (!l.date) return false;
                  const parts = l.date.split('-');
                  if (parts.length < 2) return false;
                  const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                  return dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' }) === targetMonth;
                });
                const totalIn = targetLogs.filter(l => l.entry_type === 'in').reduce((s, l) => s + (parseFloat(l.amount) || 0), 0);
                const totalOut = targetLogs.filter(l => l.entry_type === 'out').reduce((s, l) => s + (parseFloat(l.amount) || 0), 0);

                return (
                  <div className="current-month-summary-card">
                    <div className="summary-card-header">
                      <div className="summary-card-title">
                        <span className="month-badge-dot"></span>
                        <span>{targetMonth.toUpperCase()} SUMMARY</span>
                      </div>
                    </div>

                    <div className="summary-grid-2x2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
                      <div className="summary-stat-box">
                        <span className="stat-label">CASH RECEIVED (INFLOW)</span>
                        <span className="stat-value text-success">₹{totalIn.toFixed(2)}</span>
                      </div>
                      <div className="summary-stat-box">
                        <span className="stat-label">OUTFLOWS (SPENT)</span>
                        <span className="stat-value text-danger">₹{totalOut.toFixed(2)}</span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Segmented Sub-Tab Navigation Bar (Exact Template of Screenshot 1) */}
              <div className="segmented-nav">
                <button
                  type="button"
                  className={`segmented-nav-btn ${adminSection === 'company' ? 'active' : ''}`}
                  onClick={() => {
                    setAdminSection('company');
                    setSelectedAdminMyMonth(null);
                    setAdminMyDeleteLog(null);
                  }}
                >
                  Company Logs
                </button>
                <button
                  type="button"
                  className={`segmented-nav-btn ${adminSection === 'personal' ? 'active' : ''}`}
                  onClick={() => {
                    setAdminSection('personal');
                    setSelectedAdminMyMonth(null);
                    setAdminMyDeleteLog(null);
                  }}
                >
                  Personal Logs
                </button>
              </div>

              {selectedAdminMyMonth !== null ? (
                /* ==========================================================================
                   DEDICATED MONTH VIEW (Exact Template of Screenshot 1)
                   ========================================================================== */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {/* Filters & Back Button Row */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        setSelectedAdminMyMonth(null);
                        setAdminMySearch('');
                        setAdminMyFilterType('all');
                        setAdminMyDeleteLog(null);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      style={{ width: 'auto', padding: '0.2rem 0.5rem', fontSize: '12px' }}
                    >
                      ← BACK TO MONTHS
                    </button>
                    <h3 style={{ fontSize: '14px', margin: 0, fontWeight: 700 }}>
                      {adminSection === 'company' ? 'Company Logs' : 'Personal Logs'} - {selectedAdminMyMonth}
                    </h3>
                  </div>

                  {/* Filters: Filter Type Selector + Search Input (Matching Screenshot 1) */}
                  <div className="card admin-filter-row" style={{ padding: '0.5rem', display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                    <div className="form-group" style={{ flex: 1, minWidth: '160px', marginBottom: 0 }}>
                      <label className="form-label" style={{ fontSize: '10px' }}>FILTER TYPE</label>
                      <select
                        className="form-control"
                        value={adminMyFilterType}
                        onChange={(e) => setAdminMyFilterType(e.target.value)}
                        style={{ padding: '0.35rem 0.5rem', fontSize: '13px' }}
                      >
                        <option value="all">All Logs</option>
                        <option value="out">Spent (Outflow)</option>
                        <option value="in">Received (Inflow)</option>
                      </select>
                    </div>

                    <div className="form-group" style={{ flex: 1, minWidth: '160px', marginBottom: 0 }}>
                      <label className="form-label" style={{ fontSize: '10px' }}>SEARCH REMARKS</label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Search remarks, labourer, supervisor..."
                        value={adminMySearch}
                        onChange={(e) => setAdminMySearch(e.target.value)}
                        style={{ padding: '0.35rem 0.5rem', fontSize: '13px' }}
                      />
                    </div>
                  </div>

                  {/* Table Container (Exact Template of Screenshot 1) */}
                  <div className="card card-table-container">
                    {(() => {
                      const secLogs = adminUnifiedLogs.filter(l => (l.category || 'company') === adminSection);
                      const monthLogs = secLogs.filter(l => {
                        if (!l.date) return false;
                        const parts = l.date.split('-');
                        if (parts.length < 2) return false;
                        const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                        return dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' }) === selectedAdminMyMonth;
                      });

                      const filtered = monthLogs.filter(item => {
                        if (adminMyFilterType === 'in' && item.entry_type !== 'in') return false;
                        if (adminMyFilterType === 'out' && item.entry_type !== 'out') return false;
                        if (adminMySearch.trim()) {
                          const q = adminMySearch.toLowerCase();
                          const matchNote = (item.note || '').toLowerCase().includes(q);
                          const matchLab = (item.labourer_name || '').toLowerCase().includes(q);
                          const matchSup = (item.to_supervisor_name || '').toLowerCase().includes(q);
                          const matchAmt = String(item.amount || '').includes(q);
                          if (!matchNote && !matchLab && !matchSup && !matchAmt) return false;
                        }
                        return true;
                      });

                      if (filtered.length === 0) {
                        return (
                          <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '1rem', margin: 0 }}>
                            No payout records match the selected filters.
                          </p>
                        );
                      }

                      return (
                        <table className="ledger-table exp-table">
                          <thead>
                            <tr>
                              <th className="col-date">DATE</th>
                              <th className="col-desc">ITEM</th>
                              <th className="col-amount">AMOUNT</th>
                              <th className="col-status">ACTION</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filtered.map(item => {
                              const isIn = item.entry_type === 'in';
                              return (
                                <tr key={item.id}>
                                  <td style={{ whiteSpace: 'nowrap' }}>{formatDate(item.date)}</td>
                                  <td style={{ verticalAlign: 'middle' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                                      <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>
                                        {item.sub_type === 'labour' && item.labourer_name ? (
                                          <span><strong>Labour:</strong> {item.labourer_name} {item.note && `(${item.note})`}</span>
                                        ) : item.sub_type === 'supervisor' && item.to_supervisor_name ? (
                                          <span><strong>To Supervisor:</strong> {item.to_supervisor_name} {item.note && `(${item.note})`}</span>
                                        ) : isIn ? (
                                          <span><strong>Received:</strong> {item.note || 'Cash Inflow'}</span>
                                        ) : (
                                          <span><strong>General:</strong> {item.note || 'Site expense'}</span>
                                        )}
                                      </span>
                                      {item.photo_url && (
                                        <img
                                          src={item.photo_url}
                                          alt="Receipt"
                                          className="ledger-bill-thumb"
                                          onClick={() => setSelectedPhoto(item.photo_url)}
                                          style={{ flexShrink: 0, cursor: 'pointer' }}
                                          title="Click to view receipt"
                                        />
                                      )}
                                    </div>
                                  </td>
                                  <td style={{ textAlign: 'right', fontWeight: 'bold', color: isIn ? 'var(--color-success)' : 'var(--color-danger)', whiteSpace: 'nowrap' }}>
                                    ₹{parseFloat(item.amount).toFixed(2)}
                                  </td>
                                  <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                                    <button
                                      type="button"
                                      className="btn btn-outline btn-sm"
                                      onClick={() => setAdminMyDeleteLog(item)}
                                      style={{ padding: '0.15rem 0.4rem', fontSize: '11px', color: 'var(--color-danger)', borderColor: '#fca5a5' }}
                                    >
                                      Delete
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      );
                    })()}
                  </div>
                </div>
              ) : (
                /* ==========================================================================
                   MAIN OVERVIEW: Monthly Folders & Add Form
                   ========================================================================== */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {/* Monthly Folders Overview (Matching Screenshot 1) */}
                  <div className="card" style={{ padding: '0.75rem' }}>
                    <h3 style={{ fontSize: '14px', marginBottom: '0.75rem' }}>Monthly Log Folders</h3>
                    {(() => {
                      const secLogs = adminUnifiedLogs.filter(l => (l.category || 'company') === adminSection);
                      const { monthlyReports } = getAdminUnifiedMonthlyStats(adminSection);

                      if (secLogs.length === 0) {
                        return <p style={{ color: 'var(--text-muted)', fontSize: '13px', padding: '1rem', textAlign: 'center' }}>No log entries recorded yet. Add your first log below.</p>;
                      }

                      const activeMonths = monthlyReports.filter(m => m.count > 0 || m.month === new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' })).reverse();

                      return (
                        <div className="month-list">
                          {activeMonths.map(m => (
                            <div
                              key={m.month}
                              className="month-list-row"
                              onClick={() => {
                                setSelectedAdminMyMonth(m.month);
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                            >
                              <div className="month-row-left">
                                <div className="month-row-folder-icon">📁</div>
                                <span className="month-row-name">{m.month}</span>
                              </div>
                              <div className="month-row-badges">
                                {m.totalIn > 0 && (
                                  <span className="badge-verified" style={{ fontSize: '11px' }}>
                                    +₹{m.totalIn.toFixed(2)}
                                  </span>
                                )}
                                {m.totalOut > 0 && (
                                  <span className="badge-pending" style={{ fontSize: '11px' }}>
                                    -₹{m.totalOut.toFixed(2)}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Form to Record New Entry */}
                  <form onSubmit={handleAdminLogSubmit} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <h3 style={{ fontSize: '14px', margin: 0 }}>
                      Record {adminSection === 'company' ? 'Company' : 'Personal'} Log
                    </h3>

                    {/* Entry Type Toggle: In vs Out */}
                    <div className="segmented-nav" style={{ marginBottom: 0, padding: '3px' }}>
                      <button
                        type="button"
                        className={`segmented-nav-btn ${adminEntryType === 'out' ? 'active' : ''}`}
                        onClick={() => setAdminEntryType('out')}
                        style={{
                          backgroundColor: adminEntryType === 'out' ? 'var(--color-danger)' : 'transparent',
                          color: adminEntryType === 'out' ? '#fff' : 'var(--text-muted)'
                        }}
                      >
                        Money Out (Spent)
                      </button>
                      <button
                        type="button"
                        className={`segmented-nav-btn ${adminEntryType === 'in' ? 'active' : ''}`}
                        onClick={() => setAdminEntryType('in')}
                        style={{
                          backgroundColor: adminEntryType === 'in' ? 'var(--color-success)' : 'transparent',
                          color: adminEntryType === 'in' ? '#fff' : 'var(--text-muted)'
                        }}
                      >
                        Money In (Received)
                      </button>
                    </div>

                    <div className="form-group">
                      <label className="form-label">AMOUNT (₹) *</label>
                      <input
                        type="number"
                        className="form-control"
                        placeholder="0.00"
                        step="0.01"
                        min="0.01"
                        value={adminLogAmount}
                        onChange={(e) => setAdminLogAmount(e.target.value)}
                        required
                        style={{
                          fontSize: '1.2rem',
                          fontWeight: 'bold',
                          color: adminEntryType === 'in' ? 'var(--color-success)' : 'var(--color-danger)'
                        }}
                      />
                    </div>

                    <div className="form-group">
                      <label className="form-label">DATE *</label>
                      <input
                        type="date"
                        className="form-control"
                        value={adminLogDate}
                        onChange={(e) => setAdminLogDate(e.target.value)}
                        max={todayStr}
                        required
                      />
                    </div>

                    {/* Tag: Paid To / Category (Company + Money Out only) */}
                    {adminSection === 'company' && adminEntryType === 'out' && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label className="form-label">PAYOUT TYPE</label>
                          <select
                            className="form-control"
                            value={adminLogSubType}
                            onChange={(e) => setAdminLogSubType(e.target.value)}
                          >
                            <option value="general">General Expense</option>
                            <option value="labour">Daily Labourer</option>
                            <option value="supervisor">Supervisor</option>
                          </select>
                        </div>

                        {adminLogSubType === 'labour' && (
                          <div className="form-group" style={{ marginBottom: 0 }}>
                            <label className="form-label">LABOURER NAME</label>
                            <input
                              type="text"
                              className="form-control"
                              placeholder="Enter labourer name (optional)..."
                              value={adminLogLabourerName}
                              onChange={(e) => setAdminLogLabourerName(e.target.value)}
                            />
                          </div>
                        )}

                        {adminLogSubType === 'supervisor' && (
                          <div className="form-group" style={{ marginBottom: 0 }}>
                            <label className="form-label">SELECT SUPERVISOR *</label>
                            <select
                              className="form-control"
                              value={adminLogSupervisorId}
                              onChange={(e) => setAdminLogSupervisorId(e.target.value)}
                              required
                            >
                              <option value="">-- Choose Supervisor --</option>
                              {supervisors.map(s => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                              ))}
                            </select>
                          </div>
                        )}

                        <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: 0, fontStyle: 'italic' }}>
                          Tag only — does not affect supervisor or labourer accounts.
                        </p>
                      </div>
                    )}

                    <div className="form-group">
                      <label className="form-label">NOTES / REMARKS</label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder={
                          adminEntryType === 'in'
                            ? (adminSection === 'company' ? "E.g., Client payment, cash withdrawal, capital..." : "E.g., Salary, rental, deposit...")
                            : (adminSection === 'company' ? "E.g., Cement bags, tea, excavator fuel, hardware..." : "E.g., Groceries, travel, home bill...")
                        }
                        value={adminLogNote}
                        onChange={(e) => setAdminLogNote(e.target.value)}
                      />
                    </div>

                    <div className="form-group">
                      <label className="form-label">ATTACH RECEIPT PHOTO (OPTIONAL)</label>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        id="admin-unified-camera"
                        onChange={handleAdminLogFileChange}
                        style={{ display: 'none' }}
                      />
                      <input
                        type="file"
                        accept="image/*"
                        id="admin-unified-gallery"
                        onChange={handleAdminLogFileChange}
                        style={{ display: 'none' }}
                      />

                      {loading ? (
                        <div style={{ textAlign: 'center', padding: '0.75rem' }}>
                          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Compressing Image...</span>
                        </div>
                      ) : adminLogPreviewUrl ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', alignItems: 'center', padding: '0.5rem', border: '1px solid var(--border-color)', borderRadius: '4px' }}>
                          <img src={adminLogPreviewUrl} alt="Receipt preview" style={{ maxWidth: '100%', maxHeight: '140px', objectFit: 'contain' }} />
                          <div style={{ display: 'flex', gap: '0.5rem', width: '100%' }}>
                            <label htmlFor="admin-unified-camera" className="btn btn-secondary btn-sm" style={{ flex: 1, margin: 0, textAlign: 'center', cursor: 'pointer' }}>
                              Retake
                            </label>
                            <label htmlFor="admin-unified-gallery" className="btn btn-secondary btn-sm" style={{ flex: 1, margin: 0, textAlign: 'center', cursor: 'pointer' }}>
                              Gallery
                            </label>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={() => {
                                setAdminLogRawFile(null);
                                setAdminLogPreviewUrl('');
                              }}
                              style={{ color: 'var(--color-danger)', borderColor: 'var(--color-danger)' }}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <label
                            htmlFor="admin-unified-camera"
                            className="btn btn-secondary btn-sm"
                            style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', cursor: 'pointer', margin: 0, padding: '0.5rem' }}
                          >
                            <span>📷</span> Camera
                          </label>
                          <label
                            htmlFor="admin-unified-gallery"
                            className="btn btn-secondary btn-sm"
                            style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', cursor: 'pointer', margin: 0, padding: '0.5rem' }}
                          >
                            <span>🖼️</span> Gallery
                          </label>
                        </div>
                      )}
                    </div>

                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={actionLoading || loading}
                    >
                      {actionLoading ? 'Saving...' : 'Save Log Entry'}
                    </button>
                  </form>
                </div>
              )}
            </div>
          )}


          {/* TAB 2: MANAGE SUPERVISORS CRUD */}
          {activeTab === 'supervisors' && (
            <div className="admin-layout">

              {/* List of supervisors */}
              <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', padding: '0.7rem' }}>
                <h3>Supervisor Accounts</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  {supervisors.length === 0 ? (
                    <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>No supervisors added yet.</p>
                  ) : (
                    supervisors.map(s => (
                      <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.4rem 0', borderBottom: '1px solid var(--border-color)' }}>
                        <span style={{ fontWeight: '600' }}>{s.name}</span>
                        {editingSupervisorPinId === s.id ? (
                          <div style={{ display: 'flex', gap: '0.4rem' }}>
                            <input
                              type="password"
                              className="form-control mono btn-sm"
                              placeholder="New PIN"
                              maxLength="4"
                              pattern="[0-9]{4}"
                              inputMode="numeric"
                              value={newSupervisorPinForEdit}
                              onChange={(e) => setNewSupervisorPinForEdit(e.target.value)}
                              style={{ width: '80px', padding: '0.2rem 0.4rem', fontSize: '12px' }}
                            />
                            <button
                              className="btn btn-primary btn-sm"
                              style={{ padding: '0.2rem 0.4rem', fontSize: '12px' }}
                              onClick={() => handleEditSupervisorPin(s.id)}
                            >
                              Save
                            </button>
                            <button
                              className="btn btn-outline btn-sm"
                              style={{ padding: '0.2rem 0.4rem', fontSize: '12px' }}
                              onClick={() => {
                                setEditingSupervisorPinId(null);
                                setNewSupervisorPinForEdit('');
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', gap: '0.4rem' }}>
                            <button
                              className="btn btn-outline btn-sm"
                              style={{ padding: '0.2rem 0.4rem', fontSize: '12px' }}
                              onClick={() => {
                                setEditingSupervisorPinId(s.id);
                                setNewSupervisorPinForEdit('');
                              }}
                            >
                              Edit PIN
                            </button>
                            <button
                              className="btn btn-danger btn-sm"
                              style={{ padding: '0.2rem 0.4rem', fontSize: '12px' }}
                              onClick={() => handleDeleteSupervisor(s.id, s.name)}
                            >
                              Remove
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Add supervisor form */}
              <form onSubmit={handleAddSupervisor} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', alignSelf: 'start', padding: '0.7rem' }}>
                <h3>Create Account</h3>

                <div className="form-group">
                  <label className="form-label">Full Name</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="E.g., Amit Singh"
                    value={newSupName}
                    onChange={(e) => setNewSupName(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Set Login PIN (4 digits)</label>
                  <input
                    type="password"
                    className="form-control mono"
                    placeholder="1234"
                    maxLength="4"
                    pattern="[0-9]{4}"
                    inputMode="numeric"
                    value={newSupPin}
                    onChange={(e) => setNewSupPin(e.target.value)}
                    required
                  />
                </div>

                <button type="submit" className="btn btn-primary" disabled={actionLoading}>
                  Add Supervisor
                </button>
              </form>

            </div>
          )}

          {activeTab === 'labourers' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', maxWidth: '600px' }}>


              {/* 2. LABOURER LOOKUP & RECONCILIATION */}
              <div className="card" style={{ padding: '0.85rem' }}>
                <h3 style={{ fontSize: '15px', marginBottom: '0.75rem' }}>Labourer Payment Lookup & Reconciliation</h3>
                <p style={{ color: 'var(--text-muted)', fontSize: '12px', marginTop: '-0.5rem', marginBottom: '1rem' }}>
                  Select a daily wage worker below to view all payouts made to them across all site supervisors.
                </p>

                {(() => {
                  const searchStr = lookupOtherSearch.trim().toLowerCase();
                  const baseWorkerPayments = searchStr.length > 0
                    ? expenditureLogs.filter(e => e.type === 'labour' && e.labourer_name && e.labourer_name.toLowerCase().includes(searchStr))
                    : [];
                  
                  const involvedSupervisors = Array.from(new Set(baseWorkerPayments.map(p => p.supervisor_name))).filter(Boolean).sort();
                  
                  const activeSupervisorFilter = involvedSupervisors.includes(lookupSupervisorFilter) ? lookupSupervisorFilter : "";

                  return (
                    <>
                      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                        <div className="form-group" style={{ flex: '1', minWidth: '200px', maxWidth: '350px', marginBottom: 0 }}>
                          <label className="form-label" style={{ fontSize: '10px' }}>SEARCH WORKER NAME</label>
                          <input
                            type="text"
                            className="form-control"
                            placeholder="Type worker name..."
                            value={lookupOtherSearch}
                            onChange={(e) => setLookupOtherSearch(e.target.value)}
                            style={{ fontSize: '13px', padding: '0.35rem' }}
                          />
                        </div>
                        
                        {searchStr.length > 0 && involvedSupervisors.length > 0 && (
                          <div className="form-group" style={{ flex: '1', minWidth: '150px', maxWidth: '250px', marginBottom: 0 }}>
                            <label className="form-label" style={{ fontSize: '10px' }}>FILTER BY SUPERVISOR</label>
                            <select
                              className="form-control"
                              value={activeSupervisorFilter}
                              onChange={(e) => setLookupSupervisorFilter(e.target.value)}
                              style={{ fontSize: '13px', padding: '0.35rem' }}
                            >
                              <option value="">All Supervisors</option>
                              {involvedSupervisors.map(name => (
                                <option key={name} value={name}>{name}</option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>

                      {/* lookup results */}
                      {searchStr.length === 0 ? (
                        <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '1rem' }}>
                          Type a worker name above to display their reconciliation sheet.
                        </p>
                      ) : (
                        <div>
                          {(() => {
                            const workerPayments = activeSupervisorFilter
                              ? baseWorkerPayments.filter(p => p.supervisor_name === activeSupervisorFilter)
                              : baseWorkerPayments;

                            const totalWorkerPaid = workerPayments.reduce((sum, p) => sum + parseFloat(p.amount || 0), 0);

                            if (workerPayments.length === 0 && baseWorkerPayments.length === 0) {
                              return (
                                <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '1rem' }}>
                                  No payouts matched the name <strong>"{lookupOtherSearch}"</strong>.
                                </p>
                              );
                            } else if (workerPayments.length === 0) {
                              return (
                                <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '1rem' }}>
                                  No payouts found for supervisor <strong>"{activeSupervisorFilter}"</strong>.
                                </p>
                              );
                            }

                            return (
                              <div>
                                <div style={{ marginBottom: '0.75rem', padding: '0.5rem 0.75rem', backgroundColor: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px' }}>
                                  Total Paid for "{lookupOtherSearch}" {activeSupervisorFilter ? `by ${activeSupervisorFilter}` : ''}: <strong style={{ color: 'var(--color-orange)' }}>₹{totalWorkerPaid.toFixed(2)}</strong>
                                </div>
                                <div className="table-responsive">
                                  <table className="ledger-table reconciliation-table">
                                    <thead>
                                      <tr>
                                        <th style={{ whiteSpace: 'nowrap' }}>DATE</th>
                                        <th>PAID BY</th>
                                        <th>WORKER NAME</th>
                                        <th className="col-amount">AMOUNT</th>
                                        <th style={{ textAlign: 'center' }}>VERIFY</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {workerPayments.map(p => (
                                        <tr key={p.id}>
                                          <td style={{ whiteSpace: 'nowrap' }}>{formatDate(p.date)}</td>
                                          <td>{p.supervisor_name}</td>
                                          <td>
                                            {p.labourer_name}
                                            {p.note && <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.9em', marginTop: '0.1rem' }}>({p.note})</span>}
                                          </td>
                                          <td style={{ textAlign: 'right', fontWeight: 'bold', color: 'var(--color-danger)', whiteSpace: 'nowrap' }}>
                                            ₹{parseFloat(p.amount).toFixed(2)}
                                          </td>
                                          <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                                            <label style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', margin: 0 }}>
                                              <input
                                                type="checkbox"
                                                checked={!!p.verified}
                                                onChange={() => handleToggleVerifyExpenditure(p)}
                                                disabled={actionLoading}
                                                style={{ width: '15px', height: '15px', accentColor: '#ea580c', cursor: 'pointer' }}
                                              />
                                            </label>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

            </div>
          )}



        </div>
      )}

      {/* 6. MODAL: FULL PHOTO INSPECTOR OVERLAY */}
      {selectedPhoto && (
        <div className="modal-overlay" onClick={() => setSelectedPhoto(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '95vh', width: 'auto', background: 'transparent', border: 'none', position: 'relative' }}>
            <button className="modal-close" style={{ color: '#ffffff', fontSize: '2.5rem', right: '0.5rem', top: '0.5rem', position: 'absolute', zIndex: 10, background: 'rgba(0,0,0,0.5)', borderRadius: '50%', width: '40px', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => setSelectedPhoto(null)}>
              ✕
            </button>
            <img
              src={selectedPhoto}
              alt="Receipt Chit Full"
              style={{
                maxWidth: '100%',
                maxHeight: '80vh',
                objectFit: 'contain',
                borderRadius: '4px',
                boxShadow: '0 10px 30px rgba(0,0,0,0.5)'
              }}
            />
          </div>
        </div>
      )}

      {/* 7. MODAL: SETTLEMENT CONFIRMATION MODAL */}
      {settlementModalData && (
        <div className="modal-overlay" onClick={() => !actionLoading && setSettlementModalData(null)}>
          <div 
            className="modal-content" 
            onClick={(e) => e.stopPropagation()} 
            style={{
              maxWidth: '460px',
              padding: '1.5rem',
              backgroundColor: '#1e242b',
              borderTop: settlementModalData.calculatedNet < 0 ? '4px solid #fa5252' : (settlementModalData.calculatedNet > 0 ? '4px solid #40c057' : '4px solid #339af0'),
              boxShadow: '0 20px 40px rgba(0,0,0,0.6)'
            }}
          >
            <button 
              className="modal-close" 
              onClick={() => !actionLoading && setSettlementModalData(null)}
              disabled={actionLoading}
              style={{ color: 'var(--text-muted)' }}
            >
              ✕
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', marginBottom: '1rem' }}>
              <div style={{
                width: '42px',
                height: '42px',
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.25rem',
                backgroundColor: settlementModalData.calculatedNet < 0 ? 'rgba(250, 82, 82, 0.15)' : (settlementModalData.calculatedNet > 0 ? 'rgba(64, 192, 87, 0.15)' : 'rgba(51, 154, 240, 0.15)'),
                color: settlementModalData.calculatedNet < 0 ? '#fa5252' : (settlementModalData.calculatedNet > 0 ? '#40c057' : '#339af0')
              }}>
                {settlementModalData.calculatedNet < 0 ? '⚠️' : (settlementModalData.calculatedNet > 0 ? 'ℹ️' : '✓')}
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 'bold', color: '#ffffff' }}>
                  {settlementModalData.calculatedNet < 0 ? 'Company Owes Supervisor' : (settlementModalData.calculatedNet > 0 ? 'Excess Cash Carryforward' : 'Confirm Settlement')}
                </h3>
                <span style={{ fontSize: '0.8rem', color: '#a0aec0' }}>
                  {settlementModalData.report.month} • {settlementModalData.supervisorName}
                </span>
              </div>
            </div>

            <div style={{
              backgroundColor: 'rgba(0,0,0,0.25)',
              border: '1px solid rgba(255,255,255,0.08)',
              borderRadius: '8px',
              padding: '1rem',
              marginBottom: '1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.6rem'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem' }}>
                <span style={{ color: '#a0aec0' }}>In Hand Cash:</span>
                <span style={{ fontWeight: 'bold', color: '#e2e8f0' }}>₹{settlementModalData.report.cashLeft.toFixed(2)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem' }}>
                <span style={{ color: '#a0aec0' }}>Monthly Salary:</span>
                <span style={{ fontWeight: 'bold', color: '#e2e8f0' }}>₹{settlementModalData.numericSalary.toFixed(2)}</span>
              </div>
              <div style={{ borderTop: '1px dashed rgba(255,255,255,0.15)', paddingTop: '0.6rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '0.9rem', fontWeight: '500', color: '#ffffff' }}>
                  {settlementModalData.calculatedNet < 0 ? 'Company Owes:' : (settlementModalData.calculatedNet > 0 ? 'Excess Cash:' : 'Net Balance:')}
                </span>
                <span style={{
                  fontSize: '1.2rem',
                  fontWeight: 'bold',
                  color: settlementModalData.calculatedNet < 0 ? '#fa5252' : (settlementModalData.calculatedNet > 0 ? '#40c057' : '#339af0')
                }}>
                  ₹{Math.abs(settlementModalData.calculatedNet).toFixed(2)}
                </span>
              </div>
            </div>

            <p style={{ fontSize: '0.82rem', color: '#a0aec0', margin: '0 0 1.25rem 0', lineHeight: 1.45 }}>
              {settlementModalData.calculatedNet < 0 
                ? `The company owes ₹${Math.abs(settlementModalData.calculatedNet).toFixed(2)} for ${settlementModalData.report.month}. Next month's opening balance will start clean at ₹0.00.`
                : (settlementModalData.calculatedNet > 0 
                    ? `The excess cash of ₹${settlementModalData.calculatedNet.toFixed(2)} will automatically carry forward into next month's opening income.`
                    : `This month will be marked as fully settled with ₹0.00 balance.`)
              }
            </p>

            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              <button 
                className="btn btn-secondary btn-sm" 
                onClick={() => setSettlementModalData(null)}
                disabled={actionLoading}
                style={{ padding: '0.65rem 1.25rem', minHeight: '44px' }}
              >
                Cancel
              </button>
              <button 
                className="btn btn-primary btn-sm" 
                disabled={actionLoading}
                onClick={() => executeSettlement(settlementModalData)}
                style={{ padding: '0.65rem 1.25rem', minHeight: '44px' }}
              >
                {actionLoading ? 'Processing...' : 'Confirm & Mark Settled'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 8. GENERIC CONFIRM MODAL */}
      {confirmModal && (
        <div className="modal-overlay" onClick={() => !actionLoading && setConfirmModal(null)}>
          <div 
            className="modal-content" 
            onClick={(e) => e.stopPropagation()} 
            style={{ maxWidth: '400px', padding: '1.5rem', backgroundColor: '#1e242b', borderTop: confirmModal.isDanger ? '4px solid #fa5252' : '4px solid #e8590c', boxShadow: '0 20px 40px rgba(0,0,0,0.6)' }}
          >
            <h3 style={{ margin: '0 0 1rem 0', fontSize: '1.1rem', fontWeight: 'bold', color: '#ffffff', whiteSpace: 'pre-wrap' }}>
              {confirmModal.message}
            </h3>
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary btn-sm" onClick={() => setConfirmModal(null)} disabled={actionLoading} style={{ padding: '0.65rem 1.25rem', minHeight: '44px' }}>Cancel</button>
              <button className={`btn ${confirmModal.isDanger ? 'btn-danger' : 'btn-primary'} btn-sm`} onClick={confirmModal.onConfirm} disabled={actionLoading} style={{ padding: '0.65rem 1.25rem', minHeight: '44px' }}>
                {actionLoading ? 'Processing...' : (confirmModal.confirmText || 'Confirm')}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
