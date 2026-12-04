import { forwardRef, useId } from 'react';
import { buttonClasses } from './Button';

export interface FileChooserProps {
  /** Text of the button. */
  label: string;
  onChoose: (file: File | undefined) => void;
  accept?: string;
  /** `environment` opens the rear camera on a phone (photo of the scene). */
  capture?: 'environment' | 'user';
  disabled?: boolean;
  variant?: 'primary' | 'secondary';
}

/**
 * Chooses one file. The native button of a file input is written by the browser, in its
 * own language: the input is hidden and its label serves as the button, keyboard focus
 * included.
 */
export const FileChooser = forwardRef<HTMLInputElement, FileChooserProps>(function FileChooser(
  { label, onChoose, accept, capture, disabled, variant = 'secondary' },
  ref,
) {
  const id = useId();
  return (
    <span className="inline-flex">
      <input
        ref={ref}
        id={id}
        type="file"
        accept={accept}
        capture={capture}
        disabled={disabled}
        onChange={(event) => onChoose(event.target.files?.[0])}
        className="peer sr-only"
      />
      <label
        htmlFor={id}
        className={buttonClasses({
          variant,
          className:
            'cursor-pointer peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus peer-disabled:cursor-not-allowed peer-disabled:opacity-60',
        })}
      >
        {label}
      </label>
    </span>
  );
});
