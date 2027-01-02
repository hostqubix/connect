'use client';

import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { MailTestingPanel } from '@/components/mail/mail-testing-panel';
import type { MailSettingsData } from '@/components/mail/types';

export default function EmailTestingToolsPage() {
  const qc = useQueryClient();
  const settingsQuery = useQuery({
    queryKey: ['mail-settings'],
    queryFn: () => apiFetch<MailSettingsData>('/api/mail/settings'),
  });

  return (
    <div className="-mx-5">
      <MailTestingPanel
        settings={settingsQuery.data ?? null}
        onSent={() => {
          void qc.invalidateQueries({ queryKey: ['mail-overview'] });
          void qc.invalidateQueries({ queryKey: ['mail-deliveries'] });
        }}
        onChaosUpdated={() => {
          void qc.invalidateQueries({ queryKey: ['mail-settings'] });
          void qc.invalidateQueries({ queryKey: ['mail-overview'] });
        }}
      />
    </div>
  );
}
