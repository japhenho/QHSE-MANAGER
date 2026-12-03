import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { cx } from '../../lib/cx';
import { Button } from './Button';
import { fieldClasses } from './Field';

export interface SearchBarProps {
  label: string;
  submitLabel: string;
  /** Called with the trimmed text when the form is submitted (Enter or the button). */
  onSearch: (text: string) => void;
  initialValue?: string;
  maxLength?: number;
  /** Extra filters (usually `SelectField`s), placed between the text and the button. */
  children?: ReactNode;
  className?: string;
}

/**
 * Search form of a list (`role="search"`). The search runs on submit, not on every key:
 * on a slow connection, typing does not fire a request per letter.
 */
export function SearchBar({
  label,
  submitLabel,
  onSearch,
  initialValue = '',
  maxLength = 100,
  children,
  className,
}: SearchBarProps) {
  const id = useId();
  const [text, setText] = useState(initialValue);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSearch(text.trim());
  }

  return (
    <form
      role="search"
      onSubmit={onSubmit}
      className={cx(
        'mb-4 grid gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-2 lg:auto-cols-fr lg:grid-flow-col lg:items-end',
        className,
      )}
    >
      <div className="flex flex-col gap-1.5 lg:col-span-2">
        <label htmlFor={id} className="font-semibold text-fg">
          {label}
        </label>
        <input
          id={id}
          type="search"
          className={fieldClasses({ size: 'md' })}
          maxLength={maxLength}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      {children}
      <Button type="submit" variant="secondary">
        {submitLabel}
      </Button>
    </form>
  );
}
