import { PASSWORD_RULE_DEFAULTS } from '@server/core/defaults.ts';
import { CardLayout } from '@/components/card-layout';
import { Combobox } from '@/components/combobox';
import { LoadError } from '@/components/load-state';
import { SettingRow } from '@/components/setting-row';
import { Alert } from '@/components/ui/alert';
import { Switch } from '@/components/ui/switch';
import { messageOf } from '@/core/errors';
import { usePasswordRules, useSetPasswordRules } from '@/core/settings';
import { SCORE_LABELS } from '@/passwords/strength-meter';

/** The lowest score, which lets any password of the right length through. */
const ANY_SCORE = 0;

/**
 * Words a minimum strength in the meter's terms, so the setting and the meter under a new password agree.
 *
 * @param label - The meter's word for the score.
 * @param score - The zxcvbn score.
 * @returns The option's label.
 */
function minScoreLabel(label: string, score: number): string {
  if (score === ANY_SCORE) {
    return 'Any (length only)';
  }
  return score === PASSWORD_RULE_DEFAULTS.minScore ? `${label} (recommended)` : label;
}

/** The minimum strengths an operator can pick, by zxcvbn score. */
const MIN_SCORE_OPTIONS = SCORE_LABELS.map((label, score) => ({
  value: String(score),
  label: minScoreLabel(label, score),
}));

/**
 * What a new password must pass: how hard it is to guess, and whether it has leaked.
 */
export function PasswordRulesSection() {
  const rules = usePasswordRules();
  const save = useSetPasswordRules();
  const current = rules.data;
  const isLocked = current === undefined || save.isPending;

  return (
    <CardLayout
      title="Passwords"
      description="Checked whenever a password is set: by an admin, with an invite or reset link, on the account page or at setup. Passwords set before keep working."
      level={2}
      contentSlot={
        <div className="grid gap-4">
          {rules.isError && <LoadError error={rules.error} onRetry={rules.refetch} what="the password rules" />}
          <SettingRow
            title="Minimum strength"
            description="How hard to guess a new password must be, as zxcvbn rates it. The forms show a meter as it is typed."
            actionSlot={({ titleId }) => (
              <Combobox
                aria-labelledby={titleId}
                className="w-60"
                options={MIN_SCORE_OPTIONS}
                value={current === undefined ? '' : String(current.minScore)}
                disabled={isLocked}
                onValueChange={(value) => save.mutate({ minScore: Number(value) })}
              />
            )}
          />
          <SettingRow
            title="Refuse breached passwords"
            description="Looks each new password up in Have I Been Pwned. Only the first 5 characters of the password’s SHA-1 hash are sent to haveibeenpwned.com. If it cannot be reached, the password is accepted."
            actionSlot={({ titleId }) => (
              <Switch
                aria-labelledby={titleId}
                checked={current?.checkBreaches ?? false}
                disabled={isLocked}
                onCheckedChange={(checked) => save.mutate({ checkBreaches: checked })}
              />
            )}
          />
          {save.error !== null && (
            <Alert variant="destructive" title="Setting not saved" description={messageOf(save.error)} />
          )}
        </div>
      }
    />
  );
}
