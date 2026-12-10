import { BACKUP_DEFAULTS } from '@server/core/defaults.ts';
import { useState } from 'react';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { LoadError } from '@/components/load-state';
import { SettingRow } from '@/components/setting-row';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FilePickerButton } from '@/components/ui/file-picker';
import type { PickedFile } from '@/components/ui/file-picker-base';
import { Download, Upload } from '@/components/ui/icons';
import { Switch } from '@/components/ui/switch';
import { useBackupInfo, useCheckBackup, useDownloadBackup, useRestoreBackup } from '@/core/backup';
import { messageOf } from '@/core/errors';
import { formatBytes } from '@/lib/format';

/** What the restore picker offers: the gzipped archives a download saves. */
const ARCHIVE_TYPES = '.gz,application/gzip';

/** An archive picked for a restore, waiting for the admin to confirm it. */
interface PickedArchive {
  name: string;
  size: number;
  blob: Blob;
}

/**
 * Says how the archive's secrets are kept: sealed under `SECRET_KEY`, or plain text when it is not set.
 *
 * @param props - Whether this server seals secrets.
 * @param props.isSealed - True when `SECRET_KEY` is set.
 * @returns The callout.
 */
function SealingNote({ isSealed }: { isSealed: boolean }) {
  if (isSealed) {
    return (
      <Alert
        variant="info"
        title="Secrets stay sealed"
        description="Client secrets, signing and cookie keys, authenticator app secrets, sign-in providers’ client secrets and the saved SMTP password go into the archive sealed under SECRET_KEY, as the database holds them, so restoring it needs the same key. Password hashes are in it too: keep it as safe as the database."
      />
    );
  }
  return (
    <Alert
      variant="warning"
      title="SECRET_KEY is not set"
      description="Client secrets, signing and cookie keys, authenticator app secrets, sign-in providers’ client secrets and the saved SMTP password go into the archive in plain text. Set SECRET_KEY to seal them, and keep the archive where only you can read it."
    />
  );
}

/**
 * Downloading a backup of the data, and restoring one.
 *
 * @returns The section.
 */
export function BackupSection() {
  const info = useBackupInfo();
  const download = useDownloadBackup();
  const restore = useRestoreBackup();
  const check = useCheckBackup();
  const [includeSessions, setIncludeSessions] = useState(false);
  const [picked, setPicked] = useState<PickedArchive | null>(null);
  const [tooBig, setTooBig] = useState<string | null>(null);

  const pick = ([file]: PickedFile[]) => {
    if (file?.blob === undefined) {
      return;
    }
    restore.reset();
    check.reset();
    if (file.size > BACKUP_DEFAULTS.maxArchiveBytes) {
      setPicked(null);
      setTooBig(
        `${file.name} is ${formatBytes(file.size)}. A restore takes up to ${formatBytes(BACKUP_DEFAULTS.maxArchiveBytes)}.`,
      );
      return;
    }
    setTooBig(null);
    setPicked({ name: file.name, size: file.size, blob: file.blob });
    check.mutate(file.blob);
  };
  const isChecked = check.data !== undefined;

  return (
    <CardLayout
      title="Backup"
      description="An archive of the database: clients, APIs, users and their groups, uids, gids and SSH keys, second factors, invite and reset links, sign-in providers, protected sites, signing keys, branding, settings, email settings, pairings and the audit log. Profile pictures stay in their bucket, and sign-ins to this site and to protected sites are never in it."
      level={2}
      contentSlot={
        <div className="grid gap-4">
          {info.isError && <LoadError error={info.error} onRetry={info.refetch} what="the backup settings" />}
          {info.data !== undefined && <SealingNote isSealed={info.data.isSealed} />}
          <SettingRow
            title="Include sessions and tokens"
            description="The provider’s sign-in sessions, codes and refresh tokens. They are short-lived; left out, restoring the archive signs everyone out of their apps."
            actionSlot={({ titleId }) => (
              <Switch aria-labelledby={titleId} checked={includeSessions} onCheckedChange={setIncludeSessions} />
            )}
          />
          <SettingRow
            title="Download backup"
            description="Saves the archive as a .json.gz file, the same one node server/backup.ts export writes on the server."
            actionSlot={
              <Button
                variant="outline"
                size="sm"
                iconSlot={<Download />}
                content="Download backup"
                loading={download.isPending}
                onClick={() => download.mutate(includeSessions)}
              />
            }
          />
          <SettingRow
            title="Restore"
            description="Replaces all the data with an archive’s, once it is checked to open with this server’s SECRET_KEY. Everyone is signed out of this site, you too."
            actionSlot={
              <FilePickerButton
                label="Choose archive"
                accept={ARCHIVE_TYPES}
                read="none"
                variant="outline"
                size="sm"
                iconSlot={<Upload />}
                onPickMany={pick}
              />
            }
          />
          {picked !== null && (
            <SettingRow
              title={`Restore ${picked.name}`}
              description={`${formatBytes(picked.size)}. Every client, user, key and setting is replaced by the archive’s.`}
              actionSlot={
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    content="Cancel"
                    disabled={restore.isPending}
                    onClick={() => setPicked(null)}
                  />
                  <ConfirmButton
                    variant="destructive"
                    size="sm"
                    content="Restore"
                    disabled={!isChecked}
                    loading={restore.isPending || check.isPending}
                    title="Replace all data with this backup?"
                    description="Clients, users, keys, settings and the audit log become what the archive holds; anything made since it was taken is lost. Everyone is signed out, and you sign in again as a user the archive knows."
                    confirmLabel="Restore"
                    onConfirm={() => restore.mutate(picked.blob)}
                  />
                </div>
              }
            />
          )}
          {picked !== null &&
            check.data?.warnings.map((warning) => (
              <Alert key={warning} variant="warning" title="Before you restore" description={warning} />
            ))}
          {check.error !== null && (
            <Alert variant="destructive" title="Archive not used" description={messageOf(check.error)} />
          )}
          {tooBig !== null && <Alert variant="destructive" title="Archive not used" description={tooBig} />}
          {download.error !== null && (
            <Alert variant="destructive" title="Backup not made" description={messageOf(download.error)} />
          )}
          {restore.error !== null && (
            <Alert variant="destructive" title="Nothing restored" description={messageOf(restore.error)} />
          )}
        </div>
      }
    />
  );
}
