import type { JSX } from 'react';
import type { Translation } from '../i18n';
import FeedbackSlot from './FeedbackSlot';
import StatusMessage from './StatusMessage';
import { CookbookSlugPreview, type useCookbookUrlPreview } from './CookbookUrlPreview';

type RegistrationCopy = Translation['registration'];

export function RegistrationCookbookFeedback({
  text,
  error,
  checking,
  preview,
  onRetry,
}: {
  text: Translation;
  error?: string;
  checking: boolean;
  preview: ReturnType<typeof useCookbookUrlPreview>;
  onRetry: () => void;
}): JSX.Element {
  const copy: RegistrationCopy = text.registration;
  const previewFailure: JSX.Element = (
    <div className="registration-feedback-retry">
      <p className="registration-field-error">{copy.cookbookCheckFailed}</p>
      <button type="button" onClick={onRetry}>
        {copy.retryCheck}
      </button>
    </div>
  );
  return (
    <FeedbackSlot
      id="registration-cookbook-feedback"
      variants={[
        <p className="registration-field-error">{copy.cookbookRequirements}</p>,
        <p className="registration-field-error">{copy.cookbookBlocked}</p>,
        <p className="field-hint">{copy.cookbookChecking}</p>,
        <CookbookSlugPreview slug="" validName collision text={text} />,
        previewFailure,
      ]}
    >
      {error ? <p className="registration-field-error">{error}</p> : null}
      {checking ? <p className="field-hint">{copy.cookbookChecking}</p> : null}
      {preview && !error ? (
        <CookbookSlugPreview
          slug={preview.slug}
          validName
          collision={!preview.available}
          text={text}
        />
      ) : null}
      {preview === null && !error ? previewFailure : null}
    </FeedbackSlot>
  );
}

export function RegistrationSubmissionFeedback({
  copy,
  pending,
  fields,
  loadingConfig,
  onRetryConfig,
  message,
}: {
  copy: RegistrationCopy;
  pending: readonly string[];
  fields: readonly string[];
  loadingConfig: boolean;
  onRetryConfig?: () => void;
  message: string;
}): JSX.Element {
  const configFailure: JSX.Element = (
    <div className="registration-feedback-retry">
      <p className="field-hint" role="status">
        {copy.requirementsFailed}
      </p>
      <button type="button" onClick={onRetryConfig}>
        {copy.retryCheck}
      </button>
    </div>
  );
  return (
    <div className="registration-submission-feedback">
      <FeedbackSlot
        variants={[
          <div className="registration-status">
            <p>
              <strong>{copy.outstanding}</strong> {fields.join(', ')}
            </p>
          </div>,
        ]}
      >
        <div className="registration-status" role="status">
          {pending.length > 0 ? (
            <p>
              <strong>{copy.outstanding}</strong> {pending.join(', ')}
            </p>
          ) : null}
        </div>
      </FeedbackSlot>
      <FeedbackSlot
        variants={[
          configFailure,
          <p className="field-hint">{copy.loadingRequirements}</p>,
          <p className="message">{copy.challengeRejected}</p>,
          <p className="message">{copy.rateLimited}</p>,
          <p className="message">{copy.submitFailed}</p>,
        ]}
      >
        {onRetryConfig ? configFailure : null}
        {loadingConfig ? (
          <p className="field-hint" role="status">
            {copy.loadingRequirements}
          </p>
        ) : null}
        {!loadingConfig && !onRetryConfig ? <StatusMessage message={message} /> : null}
      </FeedbackSlot>
    </div>
  );
}
