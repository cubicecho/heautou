import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { z } from 'zod';
import { InputField, useAppForm } from '@/components/app-form';
import { CenteredCardLayout } from '@/components/centered-card-layout';
import { Collapsible } from '@/components/collapsible';
import { PasswordField } from '@/components/password-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CodeBlock } from '@/components/ui/code';
import { CopyButton } from '@/components/ui/copy-button';
import { FormElement } from '@/components/ui/form-element';
import { BrandIcon } from '@/core/brand';
import { messageOf } from '@/core/errors';
import { jsonReply, postJson, redirectReplySchema } from '@/core/json-reply';
import { SIGN_IN_PATH } from '@/core/paths';
import { QUERY_KEYS } from '@/core/query-keys';
import { submitForm } from '@/core/save-failure';
import { fragmentParam } from '@/core/url-fragment';
import { PasswordStrengthMeter } from '@/passwords/strength-meter';

export const Route = createFileRoute('/setup')({ component: SetupPage });

/** The fragment parameter (`fragmentParam`) holding the link's token. */
const TOKEN_PARAM = 'token';

const FORM_ID = 'setup-form';
const SETUP_URL = '/admin/setup';

const statusSchema = z.object({ needed: z.boolean(), tokenRequired: z.boolean() });
/** How the operator reads the setup link and its token, in the quick start's setup. */
const LOG_COMMAND = 'docker compose logs heautou | grep setup';

/**
 * The command that finds the setup link in the server log, with a copy button.
 */
function LogCommand() {
  return (
    <CodeBlock content={LOG_COMMAND} wrap actionSlot={<CopyButton value={LOG_COMMAND} label="Copy the command" />} />
  );
}

/**
 * Makes the first admin, where the app sends a browser while there is none. For a few minutes after boot a new
 * account needs nothing else; after that, or to make an existing user the admin with their password, it needs the
 * token the server logs, which arrives in this page's link or is pasted in.
 */
function SetupPage() {
  const [linkToken] = useState(() => fragmentParam(TOKEN_PARAM));
  const [failure, setFailure] = useState<string | null>(null);
  const status = useQuery({
    queryKey: QUERY_KEYS.setup,
    queryFn: async () => jsonReply(await fetch(SETUP_URL), statusSchema),
    retry: false,
  });

  const form = useAppForm({
    defaultValues: { username: '', password: '', token: '' },
    onSubmit: async ({ value }) => {
      setFailure(null);
      try {
        const body = { ...value, token: linkToken ?? value.token };
        const { redirectTo } = await jsonReply(await postJson(SETUP_URL, body), redirectReplySchema);
        window.location.assign(redirectTo);
      } catch (error) {
        setFailure(messageOf(error));
      }
    },
  });

  const isDone = status.data?.needed === false;
  const asksForToken = linkToken === null && status.data?.tokenRequired === true;
  const canSetUp = status.data?.needed === true;

  const setupForm = (
    <div className="grid gap-4">
      <InputField
        form={form}
        name="username"
        label="Username"
        required
        autoComplete="username"
        autoFocus
        validators={{ onChange: ({ value }) => (value.trim() ? undefined : 'Enter a username.') }}
      />
      <PasswordField form={form} name="password" label="Password" required autoComplete="new-password" />
      <form.Subscribe selector={(state) => state.values}>
        {({ password, username }) => <PasswordStrengthMeter password={password} owner={[username]} />}
      </form.Subscribe>
      {asksForToken && (
        <>
          <InputField
            form={form}
            name="token"
            label="Setup token"
            description="Setup without a token has closed. The server log prints it; with Docker Compose, this finds it:"
            required
            autoComplete="off"
            validators={{ onChange: ({ value }) => (value.trim() ? undefined : 'Paste the setup token.') }}
          />
          <LogCommand />
        </>
      )}
      {failure !== null && <Alert variant="destructive" title="No admin made" description={failure} />}
    </div>
  );
  const done = (
    <Alert title="Heautou has an admin" description="Sign in with that account to manage clients and users." />
  );
  // With the setup link or its token in hand, either path is open, so the page says both. Otherwise the other path
  // waits behind a disclosure, since a fresh install has no user to promote.
  const isFresh = linkToken === null && !asksForToken;
  const existingUser = (
    <Collapsible
      title="Make an existing user the admin"
      description="For a server that already has users."
      contentClassName="gap-2"
      contentSlot={
        <>
          <p className="text-foreground/70 text-sm">
            Open the setup link the server log prints, then type that user’s username and password. With Docker Compose,
            this finds it:
          </p>
          <LogCommand />
        </>
      }
    />
  );
  const content = isDone ? (
    done
  ) : (
    <div className="grid gap-6">
      {setupForm}
      {isFresh && existingUser}
    </div>
  );
  const description = isFresh
    ? 'Create the first admin account.'
    : 'Make the first admin, or type an existing user’s username and password to make them the admin.';

  return (
    <CenteredCardLayout
      level={1}
      iconSlot={<BrandIcon className="size-5" />}
      title="Set up Heautou"
      description={description}
      wrapperSlot={
        canSetUp
          ? (parts, { className }) => (
              <form.AppForm>
                <FormElement id={FORM_ID} onSubmit={() => submitForm(form)} className={className}>
                  {parts}
                </FormElement>
              </form.AppForm>
            )
          : undefined
      }
      contentSlot={
        status.error === null ? (
          content
        ) : (
          <Alert variant="destructive" title="Can’t reach Heautou" description={messageOf(status.error)} />
        )
      }
      footerActionsSlot={
        canSetUp ? (
          <form.SubmitButton createLabel="Make admin" />
        ) : isDone ? (
          <Button content="Sign in" onClick={() => window.location.assign(SIGN_IN_PATH)} />
        ) : undefined
      }
    />
  );
}
