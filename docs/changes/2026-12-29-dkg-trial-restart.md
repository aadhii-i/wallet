# 2026-12-29: DKG survives a reload during the trial signature

## What changed

Before this change, a member who reloaded the page during the DKG trial
signature left the ceremony stuck. Their device lost its one-time signing
state, and every later round failed with "restart the key generation".

Now the device asks the server to restart only the affected trial set. The set
signs again under a new attempt with a fresh session id, and the ceremony
finishes normally. No round state is ever stored or reused.

- Server: trial messages carry an `attempt`; new message kind `trial_restart`;
  progress shows `trialAttempts`; new errors `DKG_TRIAL_RESTARTED` and
  `DKG_TRIAL_ATTEMPTS_EXHAUSTED`; new failure reason `trial_attempts_exhausted`
  (after 7 restarts of one set).
- Client: the DKG driver restarts a set when the device reports
  `SIGNER_STATE_LOST`, and ignores messages for abandoned attempts.
- Web: the key worker keys trial state and the session id by attempt; the setup
  screen notes when a restart happened.

## Deploy

Migration `00022_dkg_trial_attempts.sql` adds the `attempt` column. Set
`MIGRATE_ON_START=true` for the deploy that ships this, check the log shows
`OK 00022_dkg_trial_attempts.sql`, then set it back to `false`.

## Tests

- Go: shared vectors for the new session id; store contract test for attempts
  on memory and Postgres.
- Integration (real crypto, live server): a device losing its trial state twice
  still yields a working key; endless restarts fail the ceremony cleanly; all
  earlier DKG integration tests still pass.
