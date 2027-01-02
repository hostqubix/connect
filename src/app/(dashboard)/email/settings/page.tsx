'use client';

import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { MailSettingsPanel } from '@/components/mail/mail-settings-panel';
import type { MailSettingsData } from '@/components/mail/types';

export default function EmailSettingsPage() {
  const qc = useQueryClient();
  const settingsQuery = useQuery({
    queryKey: ['mail-settings'],
    queryFn: () => apiFetch<MailSettingsData>('/api/mail/settings'),
  });

  return (
    <div className="-mx-5">
      <MailSettingsPanel
        key={settingsQuery.data?.updatedAt ?? 'loading'}
        settings={settingsQuery.data ?? null}
        onSaved={() => {
          void qc.invalidateQueries({ queryKey: ['mail-settings'] });
          void qc.invalidateQueries({ queryKey: ['mail-overview'] });
        }}
      />
    </div>
  );
}
