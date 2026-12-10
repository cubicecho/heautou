import { useId } from 'react';
import { Checkbox } from '@/components/ui/checkbox';

/**
 * The "Also remove SSH keys" choice beside a sign-out everywhere or a password change, off by default: a key someone
 * else added while they had the account keeps logging in to hosts after the sessions and the password are gone.
 *
 * @param props - The choice.
 * @param props.checked - Whether the keys are to be removed.
 * @param props.onCheckedChange - Told when it is turned on or off.
 * @param [props.disabled] - Whether it can be changed.
 */
export function RemoveSshKeysCheckbox({
  checked,
  onCheckedChange,
  disabled = false,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2 text-sm">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(state) => onCheckedChange(state === true)}
      />
      <label htmlFor={id}>Also remove SSH keys</label>
    </div>
  );
}
