'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LocationName, StaffRole, StaffUser } from '@/types/booking';

export interface FloatingInternalMessage {
  id: string;
  senderEmail: string;
  senderName: string;
  senderRole: StaffRole | 'SYSTEM';
  recipientEmail: string;
  location: LocationName | 'ALL';
  subject: string;
  body: string;
  createdAt: string;
}

interface InternalMessengerToastProps {
  activeStaff: StaffUser | null;
  staffUsers: StaffUser[];
  messages: FloatingInternalMessage[];
  onSendMessage: (payload: {
    recipientEmail: string;
    location: LocationName | 'ALL';
    subject: string;
    body: string;
  }) => Promise<void> | void;
  onLogout: () => void;
}

interface DragOffset {
  x: number;
  y: number;
}

type MessengerThreadFilter =
  | 'ALL'
  | 'DIRECT_ONLY'
  | 'MY_LOCATION'
  | 'UNREAD_ONLY';

function getReadStorageKey(email: string): string {
  return `abmato_messenger_read_${email.trim().toLowerCase()}`;
}

function loadPersistedReadIds(email: string): Set<string> {
  if (typeof window === 'undefined' || !email) return new Set();
  try {
    const raw = window.localStorage.getItem(getReadStorageKey(email));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.map((id) => String(id)))
      : new Set();
  } catch {
    return new Set();
  }
}

function savePersistedReadIds(email: string, ids: Set<string>): void {
  if (typeof window === 'undefined' || !email) return;
  try {
    window.localStorage.setItem(
      getReadStorageKey(email),
      JSON.stringify(Array.from(ids))
    );
  } catch {
    // Ignore storage quota errors
  }
}

function playIncomingAlertTone() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.22);
  } catch {
    // Ignore audio context autoplay blocks
  }
}

export default function InternalMessengerToast({
  activeStaff,
  staffUsers,
  messages,
  onSendMessage,
  onLogout,
}: InternalMessengerToastProps) {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [threadFilter, setThreadFilter] =
    useState<MessengerThreadFilter>('ALL');
  const [recipientEmail, setRecipientEmail] = useState<string>('ALL_STAFF');
  const [location, setLocation] = useState<LocationName | 'ALL'>('ALL');
  const [draftBody, setDraftBody] = useState<string>('');
  const [incomingAlert, setIncomingAlert] =
    useState<FloatingInternalMessage | null>(null);
  const [readMessageIds, setReadMessageIds] = useState<Set<string>>(
    () => new Set()
  );

  // Offset relative to bottom-right corner (negative X moves left, negative Y moves up)
  const [offset, setOffset] = useState<DragOffset>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedForEmailRef = useRef<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!activeStaff) {
        setReadMessageIds(new Set());
        setIncomingAlert(null);
        seenIdsRef.current.clear();
        initializedForEmailRef.current = null;
        return;
      }
      const persisted = loadPersistedReadIds(activeStaff.email);
      setReadMessageIds(persisted);
      seenIdsRef.current = new Set(persisted);
      initializedForEmailRef.current = null;
      setIncomingAlert(null);
    }, 0);

    return () => window.clearTimeout(timer);
  }, [activeStaff]);

  const baseRelevantMessages = useMemo(() => {
    if (!activeStaff) return [];
    const myEmail = activeStaff.email.toLowerCase();
    return messages.filter((m) => {
      const isBroadcast = m.recipientEmail.toUpperCase() === 'ALL_STAFF';
      const isToMe = m.recipientEmail.toLowerCase() === myEmail;
      const isFromMe = m.senderEmail.toLowerCase() === myEmail;
      return isBroadcast || isToMe || isFromMe;
    });
  }, [messages, activeStaff]);

  const unreadCount = useMemo(() => {
    if (!activeStaff) return 0;
    const myEmail = activeStaff.email.toLowerCase();
    return baseRelevantMessages.filter(
      (m) => m.senderEmail.toLowerCase() !== myEmail && !readMessageIds.has(m.id)
    ).length;
  }, [baseRelevantMessages, activeStaff, readMessageIds]);

  const relevantMessages = useMemo(() => {
    if (!activeStaff) return [];
    const myEmail = activeStaff.email.toLowerCase();
    return baseRelevantMessages.filter((m) => {
      const isToMe = m.recipientEmail.toLowerCase() === myEmail;
      const isFromMe = m.senderEmail.toLowerCase() === myEmail;

      if (threadFilter === 'DIRECT_ONLY') {
        return isToMe || isFromMe;
      }
      if (
        threadFilter === 'MY_LOCATION' &&
        activeStaff.location &&
        activeStaff.location !== 'ALL'
      ) {
        return m.location === 'ALL' || m.location === activeStaff.location;
      }
      if (threadFilter === 'UNREAD_ONLY') {
        return !isFromMe && !readMessageIds.has(m.id);
      }
      return true;
    });
  }, [baseRelevantMessages, activeStaff, threadFilter, readMessageIds]);

  const markMessageAsRead = (messageId: string) => {
    if (!activeStaff) return;
    setReadMessageIds((prev) => {
      const next = new Set(prev);
      next.add(messageId);
      savePersistedReadIds(activeStaff.email, next);
      return next;
    });
    setIncomingAlert((curr) => (curr?.id === messageId ? null : curr));
  };

  useEffect(() => {
    if (!activeStaff) return;

    if (initializedForEmailRef.current !== activeStaff.email) {
      for (const m of baseRelevantMessages) {
        seenIdsRef.current.add(m.id);
      }
      initializedForEmailRef.current = activeStaff.email;
      return;
    }

    const newlyArrived = baseRelevantMessages.filter(
      (m) =>
        !seenIdsRef.current.has(m.id) &&
        !readMessageIds.has(m.id) &&
        m.senderEmail.toLowerCase() !== activeStaff.email.toLowerCase()
    );

    for (const m of baseRelevantMessages) {
      seenIdsRef.current.add(m.id);
    }

    if (newlyArrived.length > 0 && !isOpen) {
      const latest = newlyArrived[0];
      const timer = window.setTimeout(() => {
        setIncomingAlert(latest);
        playIncomingAlertTone();
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [baseRelevantMessages, activeStaff, isOpen, readMessageIds]);

  const clampOffsetToViewport = (nextX: number, nextY: number): DragOffset => {
    if (typeof window === 'undefined') {
      return { x: nextX, y: nextY };
    }
    const margin = 12;
    const rect = containerRef.current?.getBoundingClientRect();
    const width = rect?.width ?? 360;
    const height = rect?.height ?? 420;

    const maxLeftShift = Math.max(0, window.innerWidth - width - margin * 2);
    const maxUpShift = Math.max(0, window.innerHeight - height - margin * 2);

    const clampedX = Math.min(0, Math.max(-maxLeftShift, nextX));
    const clampedY = Math.min(0, Math.max(-maxUpShift, nextY));
    return { x: clampedX, y: clampedY };
  };

  useEffect(() => {
    const handleResize = () => {
      setOffset((prev) => clampOffsetToViewport(prev.x, prev.y));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  if (!activeStaff) return null;

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      originX: offset.x,
      originY: offset.y,
    };
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const dx = e.clientX - start.pointerX;
    const dy = e.clientY - start.pointerY;
    setOffset(clampOffsetToViewport(start.originX + dx, start.originY + dy));
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartRef.current = null;
    setIsDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleOpenMessenger = () => {
    setIsOpen(true);
    setIncomingAlert(null);
  };

  const handleMinimizeMessenger = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIncomingAlert(null);
    setIsOpen(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draftBody.trim();
    if (!clean) return;
    await onSendMessage({
      recipientEmail,
      location,
      subject: `Chat from ${activeStaff.fullName}`,
      body: clean,
    });
    setDraftBody('');
  };

  return (
    <div
      ref={containerRef}
      style={{
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
      }}
      className="fixed bottom-3 right-3 z-50 w-[22rem] sm:w-[24rem] max-w-[calc(100vw-1.5rem)]"
    >
      {incomingAlert && !isOpen && (
        <div className="mb-2 bg-[#19191a] text-white border-2 border-[#dfa974] rounded-xl p-3 shadow-2xl">
          <div className="flex items-start justify-between gap-2">
            <div onClick={handleOpenMessenger} className="cursor-pointer flex-1">
              <p className="text-[10px] uppercase tracking-widest font-bold text-[#dfa974]">
                New Message Dropping &bull; {incomingAlert.location}
              </p>
              <p className="text-xs font-bold mt-0.5">
                {incomingAlert.senderName} ({incomingAlert.senderRole})
              </p>
              <p className="text-xs text-stone-200 mt-1 line-clamp-2">
                {incomingAlert.body}
              </p>
            </div>
            <button
              type="button"
              onClick={() => markMessageAsRead(incomingAlert.id)}
              className="bg-[#dfa974] hover:bg-[#c9925c] text-stone-950 text-[10px] font-bold uppercase px-2 py-1 rounded shrink-0 cursor-pointer"
            >
              Mark Read
            </button>
          </div>
        </div>
      )}

      {!isOpen ? (
        <div className="ml-auto w-fit flex items-center gap-1.5 bg-[#19191a] text-white border border-[#dfa974] px-2.5 py-2 rounded-full shadow-2xl">
          <div
            onPointerDown={handleDragStart}
            onPointerMove={handleDragMove}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            title="Drag to move messenger"
            className={`p-1 rounded text-stone-400 hover:text-white select-none touch-none ${
              isDragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="w-3.5 h-3.5"
            >
              <circle cx="9" cy="6" r="1" />
              <circle cx="15" cy="6" r="1" />
              <circle cx="9" cy="12" r="1" />
              <circle cx="15" cy="12" r="1" />
              <circle cx="9" cy="18" r="1" />
              <circle cx="15" cy="18" r="1" />
            </svg>
          </div>

          <button
            type="button"
            onClick={handleOpenMessenger}
            title="Open Instant Messenger"
            aria-label="Open Instant Messenger"
            className="flex items-center gap-2 px-2 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider text-white hover:text-[#dfa974] transition cursor-pointer"
          >
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
            <span>Abmato Messenger</span>
            {unreadCount > 0 && (
              <span className="bg-[#dfa974] text-white text-[11px] font-extrabold px-2 py-0.5 rounded-full">
                {unreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onLogout}
            title="Sign Out Entire Account"
            aria-label="Sign Out Entire Account"
            className="p-1.5 rounded-full bg-rose-600/90 hover:bg-rose-600 text-white transition cursor-pointer"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="w-3.5 h-3.5"
            >
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
          </button>
        </div>
      ) : (
        <div className="bg-white border border-stone-300 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[31rem]">
          <div className="bg-[#19191a] text-white px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div
              onPointerDown={handleDragStart}
              onPointerMove={handleDragMove}
              onPointerUp={handleDragEnd}
              onPointerCancel={handleDragEnd}
              title="Drag header to move messenger around the window"
              className={`flex items-center gap-2 min-w-0 flex-1 select-none touch-none ${
                isDragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shrink-0" />
              <div className="truncate">
                <p className="text-xs font-bold truncate">
                  Instant Messenger &bull; {activeStaff.fullName}
                </p>
                <p className="text-[10px] text-[#dfa974] truncate">
                  {activeStaff.role} &bull; Drag Header to Move
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleMinimizeMessenger}
                title="Minimize Messenger"
                aria-label="Minimize Messenger"
                className="p-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-200 hover:text-white transition cursor-pointer"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="w-3.5 h-3.5"
                >
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>

              <button
                type="button"
                onClick={onLogout}
                title="Logout Entire Account"
                aria-label="Logout Entire Account"
                className="p-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-600 text-white transition cursor-pointer"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="w-3.5 h-3.5"
                >
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
              </button>
            </div>
          </div>

          <div className="bg-stone-900 text-stone-200 px-3 py-1.5 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
            {(
              [
                { id: 'ALL', label: 'All Feed' },
                { id: 'DIRECT_ONLY', label: 'Direct Chats' },
                { id: 'MY_LOCATION', label: 'My Branch' },
                { id: 'UNREAD_ONLY', label: 'Unread Only' },
              ] as const
            ).map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => setThreadFilter(tf.id)}
                className={`px-2 py-0.5 rounded transition cursor-pointer ${
                  threadFilter === tf.id
                    ? 'bg-[#dfa974] text-stone-950 font-bold'
                    : 'bg-stone-800 text-stone-300 hover:text-white'
                }`}
              >
                {tf.label}
                {tf.id === 'UNREAD_ONLY' && unreadCount > 0
                  ? ` (${unreadCount})`
                  : ''}
              </button>
            ))}
          </div>

          <div className="bg-[#f9f8f6] border-b border-stone-200 px-3 py-2 grid grid-cols-2 gap-2 text-xs">
            <select
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              className="border border-stone-300 bg-white rounded px-2 py-1 text-xs font-medium"
            >
              <option value="ALL_STAFF">To: All Staff</option>
              {staffUsers
                .filter((u) => u.email !== activeStaff.email)
                .map((u) => (
                  <option key={u.id} value={u.email}>
                    {u.fullName} ({u.role})
                  </option>
                ))}
            </select>

            <select
              value={location}
              onChange={(e) =>
                setLocation(e.target.value as LocationName | 'ALL')
              }
              className="border border-stone-300 bg-white rounded px-2 py-1 text-xs font-medium"
            >
              <option value="ALL">All Locations</option>
              <option value="Abuja">Abuja</option>
              <option value="Lagos">Lagos</option>
              <option value="Ogbomoso">Ogbomoso</option>
            </select>
          </div>

          <div className="p-3 space-y-2 overflow-y-auto flex-1 bg-stone-50/60 text-xs">
            {relevantMessages.length === 0 ? (
              <p className="text-center text-stone-500 py-8">
                Signed in as <strong>{activeStaff.fullName}</strong>. No
                matching messages in this view.
              </p>
            ) : (
              relevantMessages.map((m) => {
                const isMine =
                  m.senderEmail.toLowerCase() ===
                  activeStaff.email.toLowerCase();
                const isRead = isMine || readMessageIds.has(m.id);
                return (
                  <div
                    key={m.id}
                    className={`rounded-lg p-2.5 border ${
                      isMine
                        ? 'bg-amber-50 border-[#dfa974]/60 ml-4'
                        : 'bg-white border-stone-200 mr-4'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px] text-stone-500 mb-0.5">
                      <span className="font-bold text-stone-800">
                        {isMine ? 'You' : m.senderName} &rarr;{' '}
                        {m.recipientEmail === 'ALL_STAFF'
                          ? 'All Staff'
                          : m.recipientEmail}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span>
                          {m.location} &bull; {isRead ? 'Seen' : 'Unread'}
                        </span>
                        {!isRead && (
                          <button
                            type="button"
                            onClick={() => markMessageAsRead(m.id)}
                            className="bg-[#19191a] text-white text-[9px] font-bold px-1.5 py-0.5 rounded hover:bg-stone-800 cursor-pointer"
                          >
                            Mark Read
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-stone-900 break-words">{m.body}</p>
                  </div>
                );
              })
            )}
          </div>

          <form
            onSubmit={handleSubmit}
            className="border-t border-stone-200 bg-white p-2.5 flex items-center gap-2"
          >
            <input
              type="text"
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              placeholder="Type a message..."
              className="flex-1 border border-stone-300 rounded px-2.5 py-1.5 text-xs focus:outline-none focus:border-[#dfa974]"
            />
            <button
              type="submit"
              className="bg-[#dfa974] hover:bg-[#c9925c] text-white text-xs font-bold uppercase tracking-wider px-3 py-1.5 rounded transition"
            >
              Send
            </button>
          </form>
        </div>
      )}
    </div>
  );
}