import { useEffect, useState } from 'react';
import type { ChangeEvent, JSX, SubmitEvent } from 'react';
import type { Translation } from '../i18n';
import { ApiRequestError, jsonRequest, request } from '../lib/api/client';
import { isValidCookbookName } from '../lib/cookbook-name';
import {
  isRegistrationEmailValid,
  registrationPasswordIssue,
  registrationPasswordMaximumLength,
} from '../lib/registration-validation';
import { useCookbookUrlPreview } from './CookbookUrlPreview';
import { withErrorBoundary } from './errors/withErrorBoundary';
import FeedbackSlot, { RegistrationFieldError } from './FeedbackSlot';
import { PasswordEntropyReadout, usePasswordEntropy } from './PasswordEntropyMeter';
import PasswordField from './PasswordField';
import ProfileNameFields, { isValidProfileName, type ProfileNames } from './ProfileNameFields';
import StatusMessage from './StatusMessage';
import { useRegistrationChallenge } from './RegistrationChallenge';
import {
  RegistrationCookbookFeedback,
  RegistrationSubmissionFeedback,
} from './RegistrationFeedback';

interface RegistrationConfig {
  enabled: boolean;
  turnstileSiteKey: string;
  turnstileRequired: boolean;
  minimumPasswordEntropy: number;
}

function RegistrationScreen({ text }: { text: Translation }): JSX.Element {
  const copy: Translation['registration'] = text.registration;
  const [email, setEmail] = useState<string>('');
  const [emailValid, setEmailValid] = useState<boolean>(false);
  const [names, setNames] = useState<ProfileNames>({
    firstName: '',
    lastName: '',
    displayName: '',
  });
  const [password, setPassword] = useState<string>('');
  const [tenantName, setTenantName] = useState<string>('');
  const [createCookbook, setCreateCookbook] = useState<boolean>(true);
  const [website, setWebsite] = useState<string>('');
  const [previewAttempt, setPreviewAttempt] = useState<number>(0);
  const [configAttempt, setConfigAttempt] = useState<number>(0);
  const [config, setConfig] = useState<RegistrationConfig | null>();
  const [message, setMessage] = useState<string>('');
  const [rejectedPassword, setRejectedPassword] = useState<string | null>(null);
  const [rejectedCookbookName, setRejectedCookbookName] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [accepted, setAccepted] = useState<boolean>(false);
  useEffect((): (() => void) => {
    const controller: AbortController = new AbortController();
    void request<RegistrationConfig>('/registration/config', { signal: controller.signal })
      .then((result: RegistrationConfig): void => {
        if (!controller.signal.aborted) {
          setConfig(Number.isInteger(result?.minimumPasswordEntropy) ? result : null);
        }
      })
      .catch((): void => {
        if (!controller.signal.aborted) setConfig(null);
      });
    return (): void => controller.abort();
  }, [configAttempt]);

  const turnstileRequired: boolean = config?.turnstileRequired === true && config.enabled;
  const siteKey: string | undefined = config?.turnstileSiteKey;
  const challenge: ReturnType<typeof useRegistrationChallenge> = useRegistrationChallenge(
    turnstileRequired && !accepted ? siteKey : undefined,
    copy,
  );

  const estimate: ReturnType<typeof usePasswordEntropy> = usePasswordEntropy(password);
  const minimumEntropy: number | undefined = config?.minimumPasswordEntropy;
  const passwordIssue: ReturnType<typeof registrationPasswordIssue> = registrationPasswordIssue(
    password,
    estimate.current,
    minimumEntropy,
  );
  const displayedPasswordIssue: typeof passwordIssue =
    passwordIssue === 'checking' && estimate.latest !== null
      ? registrationPasswordIssue(password, estimate.latest, minimumEntropy)
      : passwordIssue;
  const passwordErrors: Record<Exclude<typeof passwordIssue, 'checking' | null>, string> = {
    required: copy.passwordRequired,
    tooLong: copy.passwordTooLong.replace('{maximum}', String(registrationPasswordMaximumLength)),
    tooWeak: copy.passwordTooWeak.replace('{threshold}', String(minimumEntropy ?? 256)),
  };
  const passwordError: string | undefined =
    displayedPasswordIssue && displayedPasswordIssue !== 'checking'
      ? passwordErrors[displayedPasswordIssue]
      : rejectedPassword === password && !passwordIssue
        ? copy.passwordRejected
        : undefined;

  const normalizedName: string = tenantName.trim();
  const validCookbookName: boolean = isValidCookbookName(normalizedName);
  const preview: ReturnType<typeof useCookbookUrlPreview> = useCookbookUrlPreview(
    createCookbook ? normalizedName : '',
    previewAttempt,
  );
  let cookbookError: string | undefined;
  if (createCookbook) {
    if (!validCookbookName) cookbookError = copy.cookbookRequirements;
    else if (preview?.blocked || rejectedCookbookName === normalizedName) {
      cookbookError = copy.cookbookBlocked;
    }
  }

  const nameErrors: Partial<Record<keyof ProfileNames, string>> = {};
  const nameFields: (keyof ProfileNames)[] = ['firstName', 'lastName', 'displayName'];
  for (const name of nameFields) {
    if (!isValidProfileName(names[name])) nameErrors[name] = copy.nameRequired;
  }
  const emailError: string | undefined = emailValid
    ? undefined
    : email.trim()
      ? copy.emailInvalid
      : copy.emailRequired;
  const pending: string[] = nameFields
    .filter((name: keyof ProfileNames): boolean => nameErrors[name] !== undefined)
    .map((name: keyof ProfileNames): string => text.accountProfile[name]);
  if (emailError) pending.push(copy.email);
  if (displayedPasswordIssue || passwordError) pending.push(copy.password);
  if (createCookbook && (cookbookError || !preview)) pending.push(copy.cookbookName);
  if (turnstileRequired && !challenge.token) pending.push(copy.challenge);
  const canSubmit: boolean =
    config?.enabled === true && pending.length === 0 && passwordIssue === null && !submitting;

  async function submit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!canSubmit || !config) return;
    setSubmitting(true);
    setMessage('');
    try {
      await request(
        '/registration',
        jsonRequest({
          ...names,
          email,
          password,
          tenantName: createCookbook ? normalizedName : null,
          turnstileToken: challenge.token,
          website,
        }),
      );
      setAccepted(true);
    } catch (error: unknown) {
      const code: string | undefined = error instanceof ApiRequestError ? error.code : undefined;
      switch (code) {
        case 'INVALID_PASSWORD':
          setRejectedPassword(password);
          setConfig(undefined);
          setConfigAttempt((attempt: number): number => attempt + 1);
          break;
        case 'COOKBOOK_SLUG_BLOCKED':
          setRejectedCookbookName(normalizedName);
          setPreviewAttempt((attempt: number): number => attempt + 1);
          break;
        case 'REGISTRATION_DISABLED':
          setConfig({ ...config, enabled: false });
          break;
        case 'TURNSTILE_REJECTED':
          setMessage(copy.challengeRejected);
          break;
        case 'REGISTRATION_RATE_LIMITED':
          setMessage(copy.rateLimited);
          break;
        default:
          setMessage(copy.submitFailed);
      }
      challenge.reset();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="panel auth-panel">
      <h1>{accepted ? copy.checkEmailTitle : copy.title}</h1>
      {accepted ? (
        <StatusMessage message={copy.checkEmail} />
      ) : config?.enabled === false ? (
        <StatusMessage message={copy.unavailable} />
      ) : (
        <>
          <p className="lede">{copy.subtitle}</p>
          <form
            noValidate
            onSubmit={(event: SubmitEvent<HTMLFormElement>): void => void submit(event)}
          >
            <ProfileNameFields text={text} value={names} onChange={setNames} errors={nameErrors} />
            <div>
              <label>
                {copy.email}
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  required
                  aria-invalid={emailError ? true : undefined}
                  aria-describedby={emailError ? 'registration-email-error' : undefined}
                  onChange={(event: ChangeEvent<HTMLInputElement>): void => {
                    const input: HTMLInputElement = event.currentTarget;
                    setEmail(input.value);
                    setEmailValid(input.validity.valid && isRegistrationEmailValid(input.value));
                  }}
                />
              </label>
              <RegistrationFieldError
                id="registration-email-error"
                message={emailError}
                variants={[copy.emailRequired, copy.emailInvalid]}
              />
            </div>
            <div>
              <PasswordField
                text={text}
                label={copy.password}
                value={password}
                autoComplete="new-password"
                required
                feedback={{
                  message: passwordError,
                  variants: [...Object.values(passwordErrors), copy.passwordRejected],
                }}
                describedBy="registration-password-requirements"
                onChange={(event: ChangeEvent<HTMLInputElement>): void => {
                  setPassword(event.currentTarget.value);
                  setRejectedPassword(null);
                }}
              />
              <div id="registration-password-requirements">
                <FeedbackSlot
                  variants={[
                    <p className="registration-password-target">
                      {copy.passwordTarget.replace('{threshold}', '256')}
                    </p>,
                  ]}
                >
                  {minimumEntropy === undefined ? null : (
                    <p className="registration-password-target">
                      {copy.passwordTarget.replace('{threshold}', String(minimumEntropy))}
                    </p>
                  )}
                </FeedbackSlot>
                <PasswordEntropyReadout
                  text={text}
                  password={password}
                  entropy={estimate.latest ?? 0}
                  threshold={minimumEntropy}
                  pending={estimate.current === null}
                  reserveFeedbackSpace
                />
              </div>
            </div>
            <fieldset>
              <legend>{copy.cookbookChoice}</legend>
              <label className="radio-option">
                <input
                  type="radio"
                  name="cookbook-timing"
                  checked={createCookbook}
                  onChange={(): void => setCreateCookbook(true)}
                />
                {copy.createCookbookNow}
              </label>
              <label className="radio-option">
                <input
                  type="radio"
                  name="cookbook-timing"
                  checked={!createCookbook}
                  onChange={(): void => setCreateCookbook(false)}
                />
                {copy.createCookbookLater}
              </label>
            </fieldset>
            {createCookbook ? (
              <div>
                <label>
                  {copy.cookbookName}
                  <input
                    type="text"
                    value={tenantName}
                    required
                    aria-invalid={cookbookError ? true : undefined}
                    aria-describedby="registration-cookbook-feedback"
                    onChange={(event: ChangeEvent<HTMLInputElement>): void => {
                      setTenantName(event.currentTarget.value);
                      setRejectedCookbookName(null);
                    }}
                    onBlur={(): void => setTenantName(normalizedName)}
                  />
                </label>
                <RegistrationCookbookFeedback
                  text={text}
                  error={cookbookError}
                  checking={validCookbookName && !cookbookError && preview === undefined}
                  preview={preview}
                  onRetry={(): void => setPreviewAttempt((attempt: number): number => attempt + 1)}
                />
              </div>
            ) : null}
            <div className="registration-honeypot" aria-hidden="true">
              <label>
                {copy.website}
                <input
                  name="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={website}
                  onChange={(event: ChangeEvent<HTMLInputElement>): void =>
                    setWebsite(event.currentTarget.value)
                  }
                />
              </label>
            </div>
            {turnstileRequired ? challenge.feedback : null}
            <RegistrationSubmissionFeedback
              copy={copy}
              pending={pending}
              fields={[
                ...nameFields.map((name: keyof ProfileNames): string => text.accountProfile[name]),
                copy.email,
                copy.password,
                copy.cookbookName,
                copy.challenge,
              ]}
              loadingConfig={config === undefined}
              onRetryConfig={
                config === null
                  ? (): void => {
                      setConfig(undefined);
                      setConfigAttempt((attempt: number): number => attempt + 1);
                    }
                  : undefined
              }
              message={message}
            />
            <button type="submit" disabled={!canSubmit}>
              {submitting ? copy.submitting : copy.submit}
            </button>
          </form>
        </>
      )}
    </section>
  );
}

export default withErrorBoundary(RegistrationScreen);
