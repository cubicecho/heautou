import { createFileRoute } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { GroupsQuery } from '@/__generated__/graphql';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Pencil, Plus, Trash2 } from '@/components/ui/icons';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tags } from '@/core/app-icons';
import { messageOf } from '@/core/errors';
import { useDeleteGroup, useGroups, useSetGroupLdapExposed } from '@/core/groups';
import { badgedRow } from '@/core/row-badges';
import { NewGroupDialog } from '@/groups/new-group-dialog';
import { PRIVILEGED_NAME_WARNING } from '@/groups/privileged-name';
import { RenameGroupDialog } from '@/groups/rename-group-dialog';
import { formatCount, joinStats } from '@/lib/format';

export const Route = createFileRoute('/groups')({ component: GroupsPage });

type Group = GroupsQuery['groups'][number];

/**
 * A line on who is in a group, which clients only let it in, and its gid on hosts.
 *
 * @param group - The group.
 * @returns The line.
 */
function summaryOf(group: Group): string {
  const members = group.members.map((member) => member.username).join(', ');
  return joinStats(
    group.members.length === 0 ? 'No users' : `${formatCount(group.members.length, 'user')}: ${members}`,
    group.clients.length > 0 && `Limits ${group.clients.map((client) => client.name).join(', ')}`,
    typeof group.gidNumber === 'number' && `gid ${group.gidNumber}`,
  );
}

/**
 * The badges on a group's row: the admin group, a name hosts give powers to or a user has, and a name hosts can't
 * use. Whether the LDAP directory shows it is the row's switch.
 *
 * @param group - The group.
 * @returns The badges, or null when it has none.
 */
function badgesOf(group: Group): ReactNode {
  const hasBadges = group.isProtected || !group.isPosixName || group.isPrivilegedName || group.isUsername;
  if (!hasBadges) {
    return null;
  }
  return (
    <>
      {group.isProtected && <Badge variant="secondary">Admins</Badge>}
      {group.isPrivilegedName && (
        <Badge variant="warning-soft" title={PRIVILEGED_NAME_WARNING}>
          Privileged name
        </Badge>
      )}
      {group.isUsername && (
        <Badge variant="warning-soft" title="A user has this name, so the directory serves no private group for them.">
          Same name as a user
        </Badge>
      )}
      {!group.isPosixName && (
        <Badge variant="warning-soft" title="Hosts logging in over LDAP don't see it as a group.">
          Not a POSIX name
        </Badge>
      )}
    </>
  );
}

/**
 * Says why a group cannot be deleted, or nothing when it can.
 *
 * @param group - The group.
 * @returns The reason, for the button's hint.
 */
function deleteBlocker(group: Group): string | undefined {
  if (group.isProtected) {
    return 'The admin group cannot be deleted.';
  }
  return group.clients.length > 0 ? 'A client is limited to it. Change its allowed groups first.' : undefined;
}

/**
 * Every group, those created here and those a user, client or site names, with the switch that shows it in the LDAP
 * directory, create, rename and delete.
 */
function GroupsPage() {
  const query = useGroups();
  const remove = useDeleteGroup();
  const expose = useSetGroupLdapExposed();
  const groups = query.data ?? [];
  const [renaming, setRenaming] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const newButton = (size?: 'sm') => (
    <Button variant="info" size={size} iconSlot={<Plus />} content="New group" onClick={() => setIsCreating(true)} />
  );

  return (
    <PageLayout
      title="Groups"
      description="The groups users hold and clients can be limited to. Create one here, or by giving it to a user."
      actionSlot={newButton('sm')}
      contentSlot={
        <>
          {remove.error !== null && (
            <Alert variant="destructive" title="Group not deleted" description={messageOf(remove.error)} />
          )}
          {expose.error !== null && (
            <Alert variant="destructive" title="LDAP exposure not saved" description={messageOf(expose.error)} />
          )}
          <LoadState
            query={query}
            what="the groups"
            count={groups.length}
            emptySlot={
              <EmptyState
                iconSlot={<Tags />}
                title="No groups yet"
                description="Create one, or give a user a group."
                actionSlot={newButton()}
              />
            }
          />
          <List
            label="Groups"
            contentSlot={groups.map((group) => {
              const blocker = deleteBlocker(group);
              return (
                <ListItem
                  key={group.name}
                  title={group.name}
                  {...badgedRow(summaryOf(group), badgesOf(group))}
                  actionSlot={
                    <>
                      <Label
                        className="flex items-center gap-2 font-normal"
                        title="Show in the LDAP directory: its members appear there and may bind."
                      >
                        <Switch
                          aria-label={`Show in LDAP: ${group.name}`}
                          checked={group.isLdapExposed}
                          onCheckedChange={(exposed) => expose.mutate({ name: group.name, exposed })}
                        />
                        Show in LDAP
                      </Label>
                      <Button
                        aria-label={`Rename ${group.name}`}
                        hint={group.isProtected ? 'The admin group keeps its name.' : 'Rename'}
                        variant="outline"
                        size="icon-sm"
                        iconSlot={<Pencil />}
                        disabled={group.isProtected}
                        onClick={() => setRenaming(group.name)}
                      />
                      <ConfirmButton
                        aria-label={`Delete ${group.name}`}
                        hint={blocker ?? 'Delete'}
                        variant="destructive-outline"
                        size="icon-sm"
                        iconSlot={<Trash2 />}
                        disabled={blocker !== undefined}
                        title={`Delete ${group.name}?`}
                        description={`It is taken off ${formatCount(group.members.length, 'user')}. Applications that map it to a role stop giving them that role.`}
                        onConfirm={() => remove.mutate(group.name)}
                      />
                    </>
                  }
                />
              );
            })}
          />
          {isCreating && <NewGroupDialog open onOpenChange={setIsCreating} />}
          {renaming !== null && (
            <RenameGroupDialog
              key={renaming}
              name={renaming}
              open
              onOpenChange={(open) => {
                if (!open) {
                  setRenaming(null);
                }
              }}
            />
          )}
        </>
      }
    />
  );
}
