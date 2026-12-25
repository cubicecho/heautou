import { Alert } from '@/components/ui/alert';

interface ProvisioningWarningProps {
  /** What the app is called. */
  appName: string;
}

/** Says what turning SCIM on does to the accounts an app has, before the operator does it. */
export function ProvisioningWarning({ appName }: ProvisioningWarningProps) {
  return (
    <Alert
      variant="warning"
      title="This changes accounts in the app"
      description={
        <ul className="flex list-disc flex-col gap-1 pl-4">
          <li>A user who is deleted, or may no longer sign in to {appName}, has their account there deleted.</li>
          <li>An account the app already has under a user's username becomes that user's, its own admin included.</li>
          <li>Every other account is left alone.</li>
        </ul>
      }
    />
  );
}
