import assert from 'node:assert/strict';
import test from 'node:test';
import { estimatePasswordEntropy } from '../../src/lib/password-entropy.ts';
import {
  isRegistrationEmailValid,
  registrationPasswordIssue,
} from '../../src/lib/registration-validation.ts';

test('registration requires the email address to include a domain ending', (): void => {
  assert.equal(isRegistrationEmailValid(''), false);
  assert.equal(isRegistrationEmailValid('cook@example'), false);
  assert.equal(isRegistrationEmailValid('cook@example.test'), true);
});

test('registration waits for the configured password policy and the current estimate', (): void => {
  assert.equal(registrationPasswordIssue('', 0, 60), 'required');
  assert.equal(registrationPasswordIssue('some password', 70, undefined), 'checking');
  assert.equal(registrationPasswordIssue('some password', null, 60), 'checking');
  assert.equal(registrationPasswordIssue('some password', 59.9, 60), 'tooWeak');
  assert.equal(registrationPasswordIssue('some password', 60, 60), null);
  assert.equal(registrationPasswordIssue('a'.repeat(1025), 100, 60), 'tooLong');
  assert.equal(registrationPasswordIssue('Ab1!z', 33, 60), 'tooWeak');
});

test('a five-character password falls short of the default registration threshold', (): void => {
  const password: string = 'X9!mQ';
  assert.equal(
    registrationPasswordIssue(password, estimatePasswordEntropy(password), 60),
    'tooWeak',
  );
});
