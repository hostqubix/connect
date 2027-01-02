'use client';

import React from 'react';
import Link from 'next/link';
import {
  Archive,
  CheckSquare,
  Paperclip,
  RotateCcw,
  Square,
  Star,
  Trash2,
} from 'lucide-react';
import { cn, formatRelativeTime } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatBytes } from './types';

export interface DeliveryRow {
  deliveryId: string;
  messageId: string;
  mailboxId: string;
  mailboxAddress: string;
  mailboxDisplayName: string;
  domainName: string;
  originalRecipient: string;
  resolvedRecipient: string;
  routingReason: string;
  fromAddress: string;
  fromName: string;
  fromHeader: string;
  toHeader: string;
  subject: string;
  snippet: string;
  sizeBytes: number;
  attachmentCount: number;
  isRead: boolean;
  isStarred: boolean;
  isArchived: boolean;
  isTrashed: boolean;
  tags: string[];
  deliveredAt: string;
}

export function DeliveryTable({
  rows,
  showMailbox = true,
  checkedIds,
  onToggleCheck,
  onToggleAll,
  onToggleStar,
  onArchive,
  onTrashOrRestore,
}: {
  rows: DeliveryRow[];
  showMailbox?: boolean;
  checkedIds: Set<string>;
  onToggleCheck: (id: string) => void;
  onToggleAll: () => void;
  onToggleStar: (row: DeliveryRow) => void;
  onArchive: (row: DeliveryRow) => void;
  onTrashOrRestore: (row: DeliveryRow) => void;
}) {
  const allChecked = rows.length > 0 && rows.every((r) => checkedIds.has(r.deliveryId));

  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full text-xs">
        <thead className="border-b border-border bg-muted/40 text-muted-foreground">
          <tr>
            <th className="w-9 px-3 py-2.5 text-left">
              <button type="button" onClick={onToggleAll} aria-label="Select all">
                {allChecked ? <CheckSquare className="h-3.5 w-3.5 text-primary" /> : <Square className="h-3.5 w-3.5" />}
              </button>
            </th>
            <th className="w-8 px-1 py-2.5" aria-label="Star" />
            <th className="px-3 py-2.5 text-left font-medium w-48">Sender</th>
            <th className="px-3 py-2.5 text-left font-medium">Subject &amp; Preview</th>
            {showMailbox && <th className="px-3 py-2.5 text-left font-medium w-48 hidden lg:table-cell">Mailbox</th>}
            <th className="px-3 py-2.5 text-left font-medium w-20 hidden xl:table-cell">Size</th>
            <th className="px-3 py-2.5 text-right font-medium w-24">Received</th>
            <th className="px-3 py-2.5 text-right font-medium w-24">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr
              key={r.deliveryId}
              className={cn(
                'transition-colors hover:bg-accent/40',
                !r.isRead && 'bg-primary/[0.04]',
              )}
            >
              <td className="px-3 py-2.5 align-middle">
                <button type="button" onClick={() => onToggleCheck(r.deliveryId)} aria-label="Select message">
                  {checkedIds.has(r.deliveryId) ? <CheckSquare className="h-3.5 w-3.5 text-primary" /> : <Square className="h-3.5 w-3.5 text-muted-foreground" />}
                </button>
              </td>
              <td className="px-1 py-2.5 align-middle">
                <button type="button" onClick={() => onToggleStar(r)} aria-label={r.isStarred ? 'Unstar' : 'Star'}>
                  <Star className={cn('h-3.5 w-3.5', r.isStarred ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/60 hover:text-amber-400')} />
                </button>
              </td>
              <td className="px-3 py-2.5 align-middle max-w-[12rem] truncate">
                <Link href={`/email/messages/${encodeURIComponent(r.deliveryId)}`} className={cn('hover:underline', !r.isRead && 'font-semibold text-foreground')}>
                  {r.fromName || r.fromAddress || 'unknown'}
                </Link>
              </td>
              <td className="px-3 py-2.5 align-middle min-w-[200px]">
                <Link href={`/email/messages/${encodeURIComponent(r.deliveryId)}`} className="block group">
                  <div className="flex items-center gap-1.5">
                    {!r.isRead && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />}
                    <span className={cn('truncate group-hover:underline', !r.isRead ? 'font-semibold text-foreground' : 'text-foreground/90')}>
                      {r.subject || '(no subject)'}
                    </span>
                    {r.attachmentCount > 0 && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground shrink-0">
                        <Paperclip className="h-3 w-3" />{r.attachmentCount}
                      </span>
                    )}
                    {r.tags.slice(0, 2).map((t) => (
                      <Badge key={t} variant="outline" className="text-[9px] px-1 py-0">{t}</Badge>
                    ))}
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate mt-0.5">{r.snippet || '(empty body)'}</p>
                </Link>
              </td>
              {showMailbox && (
                <td className="px-3 py-2.5 align-middle hidden lg:table-cell">
                  <Link href={`/email/mailboxes/${encodeURIComponent(r.mailboxId)}`} className="inline-flex flex-col hover:underline">
                    <span className="font-mono text-[11px] truncate max-w-[11rem]">{r.mailboxAddress}</span>
                    {r.routingReason !== 'mailbox' && (
                      <span className="text-[10px] text-muted-foreground">{r.routingReason}</span>
                    )}
                  </Link>
                </td>
              )}
              <td className="px-3 py-2.5 align-middle text-muted-foreground font-mono text-[11px] whitespace-nowrap hidden xl:table-cell">
                {formatBytes(r.sizeBytes)}
              </td>
              <td className="px-3 py-2.5 align-middle text-right text-muted-foreground text-[11px] whitespace-nowrap">
                {formatRelativeTime(r.deliveredAt)}
              </td>
              <td className="px-3 py-2.5 align-middle text-right whitespace-nowrap">
                <div className="inline-flex items-center gap-0.5">
                  {!r.isTrashed && (
                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => onArchive(r)} title={r.isArchived ? 'Unarchive' : 'Archive'}>
                      <Archive className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn('h-7 w-7', r.isTrashed ? 'text-primary' : 'text-destructive hover:text-destructive')}
                    onClick={() => onTrashOrRestore(r)}
                    title={r.isTrashed ? 'Restore from trash' : 'Move to trash'}
                  >
                    {r.isTrashed ? <RotateCcw className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                  </Button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
