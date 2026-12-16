'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import InternalMessengerToast, {
  FloatingInternalMessage,
} from '@/components/InternalMessengerToast';
import { LocationName, StaffUser } from '@/types/booking';

export const STAFF_SESSION_STORAGE_KEY = 'abmato_active_staff_session';
export const STAFF_SESSION_EVENT = 'abmato-staff-session-changed';

interface GlobalStaffMessengerContextValue {
  activeStaff: StaffUser | null;
  staffUsers: StaffUser[];
  messages: FloatingInternalMessage[];
  setActiveStaffSession: (user: StaffUser | null) => void;
  clearStaffSession: () => void;
  refreshMessengerData: () => Promise<void>;
  sendInternalMessage: (payload: {
    recipientEmail: string;
    location: LocationName | 'ALL';
    subject: string;
    body: string;
  }) => Promise<void>;
}

const GlobalStaffMessengerContext =
  createContext<GlobalStaffMessengerContextValue | null>(null);

export function useGlobalStaffMessenger(): GlobalStaffMessengerContextValue {
  const ctx = useContext(GlobalStaffMessengerContext);
  if (!ctx) {
    throw new Error(
      'useGlobalStaffMessenger must be used inside GlobalStaffMessengerProvider'
    );
  }
  return ctx;
}

export default function GlobalStaffMessengerProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [activeStaff, setActiveStaff] = useState<StaffUser | null>(null);
  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([]);
  const [messages, setMessages] = useState<FloatingInternalMessage[]>([]);
  const msgCounterRef = useRef<number>(1);

  const readStoredStaff = useCallback((): StaffUser | null => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.sessionStorage.getItem(STAFF_SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as StaffUser;
      if (parsed?.email && parsed?.role && parsed?.isActive !== false) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }, []);

  const setActiveStaffSession = useCallback((user: StaffUser | null) => {
    setActiveStaff(user);
    if (typeof window === 'undefined') return;
    try {
      if (user) {
        window.sessionStorage.setItem(
          STAFF_SESSION_STORAGE_KEY,
          JSON.stringify(user)
        );
      } else {
        window.sessionStorage.removeItem(STAFF_SESSION_STORAGE_KEY);
      }
      window.dispatchEvent(new Event(STAFF_SESSION_EVENT));
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const clearStaffSession = useCallback(() => {
    setActiveStaff(null);
    setMessages([]);
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.removeItem(STAFF_SESSION_STORAGE_KEY);
      window.dispatchEvent(new Event(STAFF_SESSION_EVENT));
    } catch {
      // Ignore storage remove errors
    }
  }, []);

  const refreshMessengerData = useCallback(async () => {
    const currentUser = activeStaff ?? readStoredStaff();
    if (!currentUser) return;

    try {
      const [staffRes, msgRes] = await Promise.all([
        fetch('/api/staff', { cache: 'no-store' }),
        fetch('/api/messages', { cache: 'no-store' }),
      ]);

      if (staffRes.ok) {
        const sData = await staffRes.json();
        if (Array.isArray(sData.users)) {
          setStaffUsers(sData.users as StaffUser[]);
        }
      }

      if (msgRes.ok) {
        const mData = await msgRes.json();
        if (Array.isArray(mData.messages)) {
          setMessages((prev) => {
            const incoming = mData.messages as FloatingInternalMessage[];
            const byId = new Map<string, FloatingInternalMessage>();
            for (const item of incoming) byId.set(item.id, item);
            for (const item of prev) {
              if (!byId.has(item.id)) byId.set(item.id, item);
            }
            return Array.from(byId.values());
          });
        }
      }
    } catch {
      // Keep existing state on network error
    }
  }, [activeStaff, readStoredStaff]);

  useEffect(() => {
    const restored = readStoredStaff();
    if (restored) {
      const initTimer = window.setTimeout(() => {
        setActiveStaff(restored);
      }, 0);
      return () => window.clearTimeout(initTimer);
    }
  }, [readStoredStaff]);

  useEffect(() => {
    const handleSync = () => {
      const latest = readStoredStaff();
      setActiveStaff(latest);
      if (!latest) {
        setMessages([]);
      }
    };

    window.addEventListener('storage', handleSync);
    window.addEventListener('focus', handleSync);
    window.addEventListener(STAFF_SESSION_EVENT, handleSync);
    return () => {
      window.removeEventListener('storage', handleSync);
      window.removeEventListener('focus', handleSync);
      window.removeEventListener(STAFF_SESSION_EVENT, handleSync);
    };
  }, [readStoredStaff]);

  useEffect(() => {
    if (!activeStaff) return;

    const initialLoadTimer = window.setTimeout(() => {
      void refreshMessengerData();
    }, 0);

    const pollId = window.setInterval(() => {
      void refreshMessengerData();
    }, 4000);

    return () => {
      window.clearTimeout(initialLoadTimer);
      window.clearInterval(pollId);
    };
  }, [activeStaff, refreshMessengerData]);

  const sendInternalMessage = useCallback(
    async (payload: {
      recipientEmail: string;
      location: LocationName | 'ALL';
      subject: string;
      body: string;
    }) => {
      if (!activeStaff || !payload.body.trim()) return;
      msgCounterRef.current += 1;

      const record: FloatingInternalMessage = {
        id: `MSG-${msgCounterRef.current}`,
        senderEmail: activeStaff.email,
        senderName: activeStaff.fullName,
        senderRole: activeStaff.role,
        recipientEmail: payload.recipientEmail.trim() || 'ALL_STAFF',
        location: payload.location,
        subject: payload.subject.trim() || 'Internal Message',
        body: payload.body.trim(),
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [record, ...prev]);

      try {
        const res = await fetch('/api/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(record),
        });
        const data = await res.json();
        if (res.ok && data.message) {
          const saved = data.message as FloatingInternalMessage;
          setMessages((prev) => [
            saved,
            ...prev.filter((m) => m.id !== record.id),
          ]);
        }
      } catch {
        // Keep local message in state
      }
    },
    [activeStaff]
  );

  return (
    <GlobalStaffMessengerContext.Provider
      value={{
        activeStaff,
        staffUsers,
        messages,
        setActiveStaffSession,
        clearStaffSession,
        refreshMessengerData,
        sendInternalMessage,
      }}
    >
      {children}
      <InternalMessengerToast
        activeStaff={activeStaff}
        staffUsers={staffUsers}
        messages={messages}
        onSendMessage={sendInternalMessage}
        onLogout={clearStaffSession}
      />
    </GlobalStaffMessengerContext.Provider>
  );
}