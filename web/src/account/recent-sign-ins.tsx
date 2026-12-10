import { auditTypeLabel } from '@/activity/audit-types';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadError } from '@/components/load-state';
import { Section } from '@/components/section';
import { Spinner } from '@/components/ui/spinner';
import { useAccountActivity } from '@/core/account';
import { formatAgo, formatDateTime, joinStats } from '@/lib/format';

/**
 * The signed-in user's recent sign-ins, failed ones too, so a guess at their password shows.
 */
export function RecentSignIns() {
  const activity = useAccountActivity();
  const entries = activity.data ?? [];
  const hasNoEntries = entries.length === 0;

  return (
    <Section
      title="Recent sign-ins"
      description="Where your account signed in lately, and the attempts that failed."
      contentSlot={
        activity.isError ? (
          <LoadError error={activity.error} onRetry={activity.refetch} what="your sign-ins" />
        ) : activity.isPending ? (
          <Spinner />
        ) : (
          <div className="grid gap-2">
            {hasNoEntries && <EmptyState compact title="No sign-ins recorded yet." />}
            <List
              label="Recent sign-ins"
              contentSlot={entries.map((entry) => (
                <ListItem
                  key={entry.id}
                  title={joinStats(auditTypeLabel(entry.type), entry.clientName)}
                  description={joinStats(formatDateTime(entry.at), entry.ip !== null && `from ${entry.ip}`)}
                  meta={formatAgo(entry.at)}
                />
              ))}
            />
          </div>
        )
      }
    />
  );
}
