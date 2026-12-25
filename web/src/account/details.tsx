import { nonEmpty } from '@server/core/text.ts';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Section } from '@/components/section';
import type { Account } from '@/core/account';

/**
 * Who the signed-in user is, as apps and the directory know them: their username, email and groups. An admin changes
 * them on the Users page.
 *
 * @param props - The account.
 * @param props.account - The signed-in user's account.
 */
export function AccountDetailsSection({ account }: { account: Account }) {
  return (
    <Section
      title="Details"
      contentSlot={
        <PropertyList
          contentSlot={[
            <PropertyRow key="username" label="Username" value={account.username} code />,
            <PropertyRow key="email" label="Email" value={nonEmpty(account.email) ?? '—'} />,
            <PropertyRow key="groups" label="Groups" value={nonEmpty(account.groups.join(', ')) ?? '—'} />,
          ]}
        />
      }
    />
  );
}
