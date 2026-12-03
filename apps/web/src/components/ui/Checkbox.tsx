import { type InputHTMLAttributes, useId } from 'react';
import { cx } from '../../lib/cx';

export type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'id'> & {
  label: string;
  /** Second line under the label, read with it. */
  description?: string;
};

/**
 * A checkbox whose whole row (box and text) is the touch target, at least 44px high.
 * The native input is kept: keyboard (Space) and screen readers work without extra code.
 */
export function Checkbox({ label, description, className, disabled, ...input }: CheckboxProps) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cx(
        'flex min-h-touch cursor-pointer items-start gap-3 rounded-control px-2 py-2 hover:bg-surface-sunken',
        disabled && 'cursor-not-allowed opacity-60 hover:bg-transparent',
        className,
      )}
    >
      <input
        {...input}
        id={id}
        type="checkbox"
        disabled={disabled}
        aria-labelledby={`${id}-label`}
        aria-describedby={description ? `${id}-description` : undefined}
        className="mt-0.5 size-6 shrink-0 accent-primary"
      />
      <span className="min-w-0">
        <span id={`${id}-label`} className="block font-medium text-fg">
          {label}
        </span>
        {description ? (
          <span id={`${id}-description`} className="block text-sm text-fg-muted">
            {description}
          </span>
        ) : null}
      </span>
    </label>
  );
}
