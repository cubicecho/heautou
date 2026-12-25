# Traps

Things in heautou that have already caught someone. This file lives at `_agents/traps.md`. Read the entries for the area
you are about to change. When the code is fixed so a trap can no longer happen, remove its entry.

## A list inside a list prices a query over the cost limit

- **Symptom:** a page shows only `Query cost … exceeds 100000`, however few rows there are.
- **Cause:** a query is priced by page sizes, not by the rows it finds. Every user's SSH keys on the users list cost
  120,500 before any was read.
- **Avoid it by:** asking for a count in the list, and loading the nested rows in the dialog that shows them. Add a test
  that sends the page's own document, as `tests/graphql/schema.test.ts` does for the users list.
- **Where:** `server/graphql/operation-limits.ts`, `web/src/graphql/`

## The dev server's proxy swallows a page with a similar path

- **Symptom:** under `npm run dev`, opening or reloading a page such as `/apis` gets the API server's answer, not the web
  app. The production build works.
- **Cause:** a proxy key matches every path that starts with it, so `/api` also took `/apis`.
- **Avoid it by:** checking each new page and API path against the keys in `vite.config.ts`. End a key with a slash, or
  write it as a regular expression.
- **Where:** `vite.config.ts`

## Enter doesn't submit a dialog's form

- **Symptom:** pressing Enter in a form with two or more fields does nothing; the button works.
- **Cause:** the submit button is in the dialog's or card's footer, outside the `<form>`, so the form owns no submit
  button.
- **Avoid it by:** wrapping the whole dialog or card in the form through `wrapperSlot`, footer included, as
  `web/src/groups/new-group-dialog.tsx` does.
- **Where:** `web/src/components/dialog-layout.tsx`, `web/src/components/card-layout.tsx`

## An sssd setup that works in a container fails on a real host

- **Symptom:** sssd says it is offline on Fedora or RHEL, or `id ada` lists none of her groups and the host refuses her.
- **Cause:** SELinux lets sssd connect only to the usual LDAP ports, which containers don't enforce. And `rfc2307bis`
  looks for users' DNs in a group, where `memberUid` holds usernames.
- **Avoid it by:** trying changes to the host setup command on virtual machines, Fedora or RHEL among them. Clear sssd's
  cache as root between tries (`sudo sh -c 'rm -rf /var/lib/sss/db/* /var/lib/sss/mc/*'`), or it answers from the last one.
- **Where:** `web/src/ldap/sssd-setup.ts`, `docs/ldap.md`

## authselect says it manages nothing on standard output

- **Symptom:** the host setup command takes `No` for the host's authselect profile, and stops on a fresh RHEL 9 cloud
  image.
- **Cause:** `authselect current -r` prints `No existing configuration detected.` to standard output, not standard
  error, and only its exit status says it failed.
- **Avoid it by:** checking the exit status before reading what it printed. A pipe or `< <(…)` loses it.
- **Where:** `web/src/ldap/sssd-setup.ts`
