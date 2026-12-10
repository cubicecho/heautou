import { createFileRoute } from '@tanstack/react-router';
import { LinkedAccountsSection } from '@/account/linked-accounts';
import { PasswordSection } from '@/account/password';
import { ProfilePictureSection } from '@/account/profile-picture';
import { RecentSignIns } from '@/account/recent-sign-ins';
import { SessionsSection } from '@/account/sessions';
import { SshKeysSection } from '@/account/ssh-keys';
import { TwoFactorSection } from '@/account/two-factor';
import { LoadError } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Button } from '@/components/ui/button';
import { LogOut } from '@/components/ui/icons';
import { useAccount } from '@/core/account';
import { useBrandName } from '@/core/brand';
import { signOut } from '@/core/session';

export const Route = createFileRoute('/account')({ component: AccountPage });

/**
 * A user's own page: who they are, their password and where they are signed in. Every user can reach it, not only
 * admins; an admin sees it inside the admin shell, so the way back is the sidebar.
 */
function AccountPage() {
  const account = useAccount();
  const brandName = useBrandName();
  const me = account.data;

  return (
    <PageLayout
      title={me === undefined ? 'Your account' : me.name || me.username}
      description={`Your ${brandName} account, which signs you in to its applications.`}
      loading={account.isPending}
      // An admin signs out from the sidebar; anyone else has only this page, so the button is here.
      actionSlot={
        me === undefined || me.isAdmin ? undefined : (
          <Button variant="outline" size="sm" iconSlot={<LogOut />} content="Sign out" onClick={signOut} />
        )
      }
      contentClassName="gap-8"
      contentSlot={
        me === undefined ? (
          account.isError && <LoadError error={account.error} onRetry={account.refetch} what="your account" />
        ) : (
          <>
            <PropertyList
              contentSlot={[
                <PropertyRow key="username" label="Username" value={me.username} code />,
                <PropertyRow key="email" label="Email" value={me.email || '—'} />,
                <PropertyRow key="groups" label="Groups" value={me.groups.join(', ') || '—'} />,
              ]}
            />
            <ProfilePictureSection isAdmin={me.isAdmin} />
            <PasswordSection hasPassword={me.hasPassword} confirmWith={me.confirmWith} />
            <TwoFactorSection />
            <LinkedAccountsSection />
            <SshKeysSection />
            <SessionsSection sessions={me.sessions} />
            <RecentSignIns />
          </>
        )
      }
    />
  );
}
