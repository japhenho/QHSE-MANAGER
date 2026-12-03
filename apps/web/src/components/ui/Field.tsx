import {
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId,
} from 'react';
import { cx } from '../../lib/cx';

/**
 * Classes of a text input or a select. `aria-invalid` turns the border red, so an invalid
 * field is marked by the attribute that assistive technologies read, never by colour alone:
 * the message below the field says what is wrong.
 */
export function fieldClasses(options: { size?: 'md' | 'lg'; className?: string } = {}): string {
  const { size = 'lg', className } = options;
  return cx(
    size === 'lg' ? 'min-h-touch-lg' : 'min-h-touch',
    'w-full rounded-control border-2 border-line-strong bg-surface-sunken px-3 text-base text-fg',
    'disabled:cursor-not-allowed disabled:opacity-70 aria-invalid:border-danger',
    className,
  );
}

/** Attributes the control of a `FormField` must carry. */
export interface FieldControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  'aria-required'?: true;
}

export interface FormFieldProps {
  label: string;
  /** Permanent help, read with the field. */
  hint?: string;
  /** Message of a rejected value; marks the field invalid. */
  error?: string;
  required?: boolean;
  /** Text shown after the label of a required field, e.g. "(required)". */
  requiredLabel?: string;
  className?: string;
  /** Renders the control with the attributes that tie it to its label and messages. */
  children: (control: FieldControlProps) => ReactNode;
}

/**
 * Label, control, help and error of one form field, tied together: the label names the
 * control, and the help and the error are read when the control receives focus.
 */
export function FormField({
  label,
  hint,
  error,
  required = false,
  requiredLabel,
  className,
  children,
}: FormFieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="font-semibold text-fg">
        {label}
        {required && requiredLabel ? (
          <>
            {' '}
            <span className="font-normal text-fg-muted">{requiredLabel}</span>
          </>
        ) : null}
      </label>
      {children({
        id,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
        'aria-required': required ? true : undefined,
      })}
      {error ? (
        <p id={errorId} className="text-sm font-medium text-danger-fg">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="text-sm text-fg-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

type FieldOwnProps = Pick<
  FormFieldProps,
  'label' | 'hint' | 'error' | 'required' | 'requiredLabel'
> & { fieldClassName?: string };

export type TextFieldProps = FieldOwnProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'required' | 'size'> & {
    size?: 'md' | 'lg';
  };

export function TextField({
  label,
  hint,
  error,
  required,
  requiredLabel,
  fieldClassName,
  size,
  className,
  ...input
}: TextFieldProps) {
  return (
    <FormField {...{ label, hint, error, required, requiredLabel }} className={fieldClassName}>
      {(control) => <input {...input} {...control} className={fieldClasses({ size, className })} />}
    </FormField>
  );
}

export type SelectFieldProps = FieldOwnProps &
  Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'required' | 'size'> & {
    size?: 'md' | 'lg';
  };

export function SelectField({
  label,
  hint,
  error,
  required,
  requiredLabel,
  fieldClassName,
  size,
  className,
  children,
  ...select
}: SelectFieldProps) {
  return (
    <FormField {...{ label, hint, error, required, requiredLabel }} className={fieldClassName}>
      {(control) => (
        <select {...select} {...control} className={fieldClasses({ size, className })}>
          {children}
        </select>
      )}
    </FormField>
  );
}

export type TextAreaFieldProps = FieldOwnProps &
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'required'>;

export function TextAreaField({
  label,
  hint,
  error,
  required,
  requiredLabel,
  fieldClassName,
  className,
  rows = 3,
  ...textarea
}: TextAreaFieldProps) {
  return (
    <FormField {...{ label, hint, error, required, requiredLabel }} className={fieldClassName}>
      {(control) => (
        <textarea
          rows={rows}
          {...textarea}
          {...control}
          className={fieldClasses({ className: cx('py-2', className) })}
        />
      )}
    </FormField>
  );
}
