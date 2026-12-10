import { Alert } from '@/components/ui/alert';
import { messageOf } from '@/core/errors';

interface SaveFailureProps {
  /** What the save threw, or null while it has not failed. */
  error: Error | null;
}

/** Says why a form dialog's save failed, or nothing while it has not. */
export function SaveFailure({ error }: SaveFailureProps) {
  if (!error) {
    return null;
  }
  return <Alert variant="destructive" title="Not saved" description={messageOf(error)} />;
}

/** What {@link submitForm} needs off a form. */
interface SubmittableForm {
  handleSubmit: () => Promise<unknown>;
}

/**
 * Submits a form, for its `FormElement`'s `onSubmit`. Every form shows its own failed save, from its mutation's
 * `error`, so a refused save goes no further and the browser logs no unhandled rejection.
 *
 * @param form - The form to submit.
 */
export function submitForm(form: SubmittableForm): void {
  form.handleSubmit().catch(() => undefined);
}
