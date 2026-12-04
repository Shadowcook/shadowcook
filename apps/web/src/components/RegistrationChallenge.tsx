import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { Translation } from '../i18n';
import FeedbackSlot from './FeedbackSlot';

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ) => string;
  reset: (identifier?: string) => void;
  remove: (identifier: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

interface RegistrationChallenge {
  token: string;
  reset: () => void;
  feedback: JSX.Element;
}

export function useRegistrationChallenge(
  siteKey: string | undefined,
  copy: Translation['registration'],
): RegistrationChallenge {
  const [turnstileToken, setTurnstileToken] = useState<string>('');
  const [challengeFailed, setChallengeFailed] = useState<boolean>(false);
  const [challengeAttempt, setChallengeAttempt] = useState<number>(0);
  const widgetContainer = useRef<HTMLDivElement | null>(null);
  const widgetId = useRef<string | null>(null);

  useEffect((): (() => void) | void => {
    if (!siteKey) return;
    let script: HTMLScriptElement | undefined;
    const render = (): void => {
      if (widgetContainer.current === null || window.turnstile === undefined) {
        setChallengeFailed(true);
        return;
      }
      widgetId.current = window.turnstile.render(widgetContainer.current, {
        sitekey: siteKey,
        callback: (token: string): void => {
          setChallengeFailed(false);
          setTurnstileToken(token);
        },
        'expired-callback': (): void => setTurnstileToken(''),
        'error-callback': (): void => {
          setTurnstileToken('');
          setChallengeFailed(true);
        },
      });
    };
    if (window.turnstile) {
      render();
    } else {
      script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.onload = render;
      script.onerror = (): void => setChallengeFailed(true);
      document.head.appendChild(script);
    }
    return (): void => {
      script?.remove();
      if (widgetId.current !== null) window.turnstile?.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [siteKey, challengeAttempt]);

  function reset(): void {
    setTurnstileToken('');
    if (widgetId.current !== null) window.turnstile?.reset(widgetId.current);
  }

  const required: JSX.Element = <p className="field-hint">{copy.challengeRequired}</p>;
  const rejected: JSX.Element = (
    <p className="registration-field-error">{copy.challengeRejected}</p>
  );
  const failure: JSX.Element = (
    <div className="registration-feedback-retry">
      {rejected}
      <button
        type="button"
        onClick={(): void => {
          setChallengeFailed(false);
          setTurnstileToken('');
          setChallengeAttempt((attempt: number): number => attempt + 1);
        }}
      >
        {copy.retryCheck}
      </button>
    </div>
  );
  const feedback: JSX.Element = (
    <div>
      <div ref={widgetContainer} />
      <FeedbackSlot variants={[required, failure]}>
        {!siteKey ? rejected : challengeFailed ? failure : !turnstileToken ? required : null}
      </FeedbackSlot>
    </div>
  );
  return { token: turnstileToken, reset, feedback };
}
