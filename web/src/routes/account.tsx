import { nonEmpty } from '@server/core/text.ts';
import { createFileRoute, Link } from '@tanstack/react-router';
import { z } from 'zod';
import { AccountDetailsSection } from '@/account/details';
import { LinkedAccountsSection } from '@/account/linked-accounts';
import { PasswordSection } from '@/account/password';
import { ProfilePictureSection } from '@/account/profile-picture';
import { RecentSignIns } from '@/account/recent-sign-ins';
import { ACCOUNT_SECTIONS, type AccountSection } from '@/account/sections';
import { SessionsSection } from '@/account/sessions';
import { SshKeysSection } from '@/account/ssh-keys';
import { TwoFactorSection } from '@/account/two-factor';
import { LoadError } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { Button } from '@/components/ui/button';
import { LogOut } from '@/components/ui/icons';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { type Account, useAccount } from '@/core/account';
import { useBrandName } from '@/core/brand';
import { signOut } from '@/core/session';
import type { SlotNode } from '@/lib/utils';

export const Route = createFileRoute('/account')({
  component: AccountPage,
  validateSearch: (search) => accountSearchSchema.parse(search),
});

/**
 * The tab in the URL, so a link can open one. Left out, or one the page does not have, is the first; with
 * `upstreamLink`, a provider sending the browser back to finish linking an account, it is the tab that finishes it.
 */
const accountSearchSchema = z.object({
  section: z.enum(ACCOUNT_SECTIONS).optional().catch(undefined),
  upstreamLink: z.string().optional().catch(undefined),
});

/** What each tab is called. */
const SECTION_LABELS = {
  profile: 'Profile',
  security: 'Security',
  'ssh-keys': 'SSH keys',
  sessions: 'Sessions',
} as const satisfies Record<AccountSection, string>;

/** What each tab holds, given the signed-in user's account. */
const SECTION_CONTENT = {
  profile: ({ account }) => (
    <>
      <AccountDetailsSection account={account} />
      <ProfilePictureSection isAdmin={account.isAdmin} />
    </>
  ),
  security: ({ account }) => (
    <>
      <PasswordSection hasPassword={account.hasPassword} confirmWith={account.confirmWith} />
      <TwoFactorSection />
      <LinkedAccountsSection />
    </>
  ),
  'ssh-keys': () => <SshKeysSection />,
  sessions: ({ account }) => (
    <>
      <SessionsSection sessions={account.sessions} />
      <RecentSignIns />
    </>
  ),
} as const satisfies Record<AccountSection, (props: { account: Account }) => SlotNode>;

/**
 * A user's own page, in tabs: their profile, how they sign in, their SSH keys, and where they are signed in. Every
 * user can reach it, not only admins; an admin sees it inside the admin shell, so the way back is the sidebar.
 */
function AccountPage() {
  const account = useAccount();
  const brandName = useBrandName();
  const search = Route.useSearch();
  const me = account.data;
  const section = search.section ?? (search.upstreamLink === undefined ? 'profile' : 'security');
  const Content = SECTION_CONTENT[section];

  return (
    <Tabs value={section} className="h-full">
      <PageLayout
        title={me === undefined ? 'Your account' : (nonEmpty(me.name) ?? me.username)}
        description={`Your ${brandName} account, which signs you in to its applications.`}
        loading={account.isPending}
        // An admin signs out from the sidebar; anyone else has only this page, so the button is here.
        actionSlot={
          me === undefined || me.isAdmin ? undefined : (
            <Button variant="outline" size="sm" iconSlot={<LogOut />} content="Sign out" onClick={signOut} />
          )
        }
        headerContentSlot={
          me !== undefined && (
            <TabsList aria-label="Your account">
              {ACCOUNT_SECTIONS.map((each) => (
                <TabsTrigger key={each} value={each} linkSlot={<Link to="/account" search={{ section: each }} />}>
                  {SECTION_LABELS[each]}
                </TabsTrigger>
              ))}
            </TabsList>
          )
        }
        contentClassName="gap-8"
        contentSlot={
          me === undefined ? (
            account.isError && <LoadError error={account.error} onRetry={account.refetch} what="your account" />
          ) : (
            <TabsContent value={section} className="flex flex-col gap-8">
              <Content account={me} />
            </TabsContent>
          )
        }
      />
    </Tabs>
  );
}
