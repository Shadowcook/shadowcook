import type { JSX, ReactNode } from 'react';

interface FeedbackSlotProperties {
  id?: string;
  variants: readonly ReactNode[];
  children?: ReactNode;
}

export default function FeedbackSlot({
  id,
  variants,
  children,
}: FeedbackSlotProperties): JSX.Element {
  return (
    <div className="feedback-slot" id={id}>
      {variants.map((variant: ReactNode, index: number): JSX.Element => (
        <div key={index} className="feedback-slot__reserve" aria-hidden="true">
          {variant}
        </div>
      ))}
      <div>{children}</div>
    </div>
  );
}

export function RegistrationFieldError({
  id,
  message,
  variants,
}: {
  id: string;
  message?: string;
  variants: readonly string[];
}): JSX.Element {
  return (
    <FeedbackSlot
      id={id}
      variants={variants.map((variant: string): JSX.Element => (
        <p className="registration-field-error">{variant}</p>
      ))}
    >
      {message ? <p className="registration-field-error">{message}</p> : null}
    </FeedbackSlot>
  );
}
