import { NextRequest, NextResponse } from 'next/server';
import { createMySqlConnection } from '@/lib/db';
import { LocationName, StaffRole } from '@/types/booking';

export interface InternalMessageRecord {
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

let messageSeq = 1;
const messagesStore: InternalMessageRecord[] = [];

async function tryInsertMessageToMySql(
  msg: InternalMessageRecord
): Promise<void> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return;
    try {
      await conn.execute(
        `INSERT INTO internal_messages (
          id, sender_email, sender_name, sender_role, recipient_email, location, subject, body
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          msg.id,
          msg.senderEmail,
          msg.senderName,
          msg.senderRole,
          msg.recipientEmail,
          msg.location,
          msg.subject,
          msg.body,
        ]
      );
    } finally {
      await conn.end();
    }
  } catch {
    // Keep in-memory store fallback
  }
}

async function tryLoadMessagesFromMySql(): Promise<
  InternalMessageRecord[] | null
> {
  try {
    const conn = await createMySqlConnection();
    if (!conn) return null;
    try {
      const [rows] = await conn.execute(
        `SELECT id, sender_email, sender_name, sender_role, recipient_email, location, subject, body, created_at
         FROM internal_messages
         ORDER BY created_at DESC`
      );
      if (!Array.isArray(rows) || rows.length === 0) return null;
      return rows.map((rawRow) => {
        const row = rawRow as Record<string, unknown>;
        return {
          id: String(row.id),
          senderEmail: String(row.sender_email),
          senderName: String(row.sender_name),
          senderRole: String(row.sender_role) as StaffRole | 'SYSTEM',
          recipientEmail: String(row.recipient_email),
          location: String(row.location) as LocationName | 'ALL',
          subject: String(row.subject),
          body: String(row.body),
          createdAt:
            row.created_at instanceof Date
              ? row.created_at.toISOString()
              : String(row.created_at),
        };
      });
    } finally {
      await conn.end();
    }
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userFilter = searchParams.get('user')?.trim().toLowerCase() ?? '';
  const locationFilter = searchParams.get('location')?.trim() ?? '';

  const dbMessages = await tryLoadMessagesFromMySql();
  const baseList =
    dbMessages && dbMessages.length > 0 ? dbMessages : messagesStore;

  const filtered = baseList.filter((m) => {
    if (
      locationFilter &&
      locationFilter !== 'All' &&
      m.location !== 'ALL' &&
      m.location !== locationFilter
    ) {
      return false;
    }
    if (userFilter && userFilter !== 'all') {
      const matchesSender = m.senderEmail.toLowerCase().includes(userFilter);
      const matchesRecipient =
        m.recipientEmail.toLowerCase().includes(userFilter) ||
        m.recipientEmail.toUpperCase() === 'ALL_STAFF';
      if (!matchesSender && !matchesRecipient) return false;
    }
    return true;
  });

  return NextResponse.json(
    { count: filtered.length, messages: filtered },
    { status: 200 }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      senderEmail?: string;
      senderName?: string;
      senderRole?: StaffRole;
      recipientEmail?: string;
      location?: LocationName | 'ALL';
      subject?: string;
      body?: string;
    };

    const senderEmail = body.senderEmail?.trim() ?? '';
    const senderName = body.senderName?.trim() ?? senderEmail;
    const senderRole = body.senderRole ?? 'RECEPTIONIST';
    const recipientEmail = body.recipientEmail?.trim() || 'ALL_STAFF';
    const location = body.location || 'ALL';
    const subject = body.subject?.trim() || 'Internal Message';
    const messageBody = body.body?.trim() ?? '';

    if (!senderEmail) {
      return NextResponse.json(
        { error: 'Sender email is required to send an internal message.' },
        { status: 400 }
      );
    }

    if (!messageBody) {
      return NextResponse.json(
        { error: 'Message content cannot be empty.' },
        { status: 400 }
      );
    }

    messageSeq += 1;
    const record: InternalMessageRecord = {
      id: `MSG-${messageSeq}`,
      senderEmail,
      senderName,
      senderRole,
      recipientEmail,
      location,
      subject,
      body: messageBody,
      createdAt: new Date().toISOString(),
    };

    messagesStore.unshift(record);
    await tryInsertMessageToMySql(record);

    return NextResponse.json({ message: record }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: 'Invalid internal message payload.' },
      { status: 400 }
    );
  }
}