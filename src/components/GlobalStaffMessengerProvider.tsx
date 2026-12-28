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

const STAFF_DIRECTORY_ROLES = new Set<string>([
  'SUPER_ADMIN',
  'ADMIN',
  'CEO',
  'MANAGER',
]);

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
  const suspendedRef = useRef<boolean>(true);

  const clearLocalSessionState = useCallback(() => {
    setActiveStaff(null);
    setStaffUsers([]);
    setMessages([]);
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.removeItem(STAFF_SESSION_STORAGE_KEY);
      window.dispatchEvent(new Event(STAFF_SESSION_EVENT));
    } catch {
      // Ignore storage remove errors
    }
  }, []);

  const setActiveStaffSession = useCallback(
    (user: StaffUser | null) => {
      suspendedRef.current = !user;
      setActiveStaff(user);
      if (!user) {
        clearLocalSessionState();
        return;
      }
      if (typeof window === 'undefined') return;
      try {
        window.sessionStorage.setItem(
          STAFF_SESSION_STORAGE_KEY,
          JSON.stringify(user)
        );
        window.dispatchEvent(new Event(STAFF_SESSION_EVENT));
      } catch {
        // Ignore storage write errors
      }
    },
    [clearLocalSessionState]
  );

  const clearStaffSession = useCallback(() => {
    suspendedRef.current = true;
    clearLocalSessionState();
  }, [clearLocalSessionState]);

  const verifySession = useCallback(async (): Promise<StaffUser | null> => {
    try {
      const res = await fetch('/api/auth/session', {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) {
        suspendedRef.current = true;
        clearLocalSessionState();
        return null;
      }
      const data = await res.json().catch(() => null);
      if (data?.authenticated && data?.user) {
        suspendedRef.current = false;
        const user = data.user as StaffUser;
        setActiveStaff(user);
        return user;
      }
      suspendedRef.current = true;
      clearLocalSessionState();
      return null;
    } catch {
      return null;
    }
  }, [clearLocalSessionState]);

  const refreshMessengerData = useCallback(async () => {
    const currentUser = await verifySession();
    if (!currentUser || suspendedRef.current) return;

    try {
      const canLoadStaff = STAFF_DIRECTORY_ROLES.has(
        String(currentUser.role).toUpperCase()
      );
      const [staffRes, msgRes] = await Promise.all([
        canLoadStaff
          ? fetch('/api/staff', { credentials: 'include', cache: 'no-store' })
          : Promise.resolve(null),
        fetch('/api/messages', { credentials: 'include', cache: 'no-store' }),
      ]);

      if (staffRes?.status === 401 || msgRes.status === 401) {
        suspendedRef.current = true;
        clearLocalSessionState();
        return;
      }

      if (staffRes?.ok) {
        const sData = await staffRes.json().catch(() => ({}));
        if (Array.isArray(sData.users)) {
          setStaffUsers(sData.users as StaffUser[]);
        }
      }

      if (msgRes.ok) {
        const mData = await msgRes.json().catch(() => ({}));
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
  }, [verifySession, clearLocalSessionState]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const user = await verifySession();
      if (cancelled || !user) return;
      await refreshMessengerData();
    })();
    return () => {
      cancelled = true;
    };
  }, [verifySession, refreshMessengerData]);

  useEffect(() => {
    const handleSync = () => {
      void verifySession();
    };

    window.addEventListener('storage', handleSync);
    window.addEventListener('focus', handleSync);
    window.addEventListener(STAFF_SESSION_EVENT, handleSync);
    return () => {
      window.removeEventListener('storage', handleSync);
      window.removeEventListener('focus', handleSync);
      window.removeEventListener(STAFF_SESSION_EVENT, handleSync);
    };
  }, [verifySession]);

  useEffect(() => {
    if (!activeStaff || suspendedRef.current) return;

    const pollId = window.setInterval(() => {
      if (suspendedRef.current) {
        window.clearInterval(pollId);
        return;
      }
      void refreshMessengerData();
    }, 6000);

    return () => {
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
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(record),
        });
        if (res.status === 401) {
          suspendedRef.current = true;
          clearLocalSessionState();
          return;
        }
        const data = await res.json().catch(() => ({}));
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
    [activeStaff, clearLocalSessionState]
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