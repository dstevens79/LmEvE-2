<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title><?= $showCorporationRegistration ? 'Registering corporation' : 'Signing in' ?> · LMeve</title>
<style>
body { margin:0; min-height:100vh; display:grid; place-items:center; background:#10121a; color:#edf0f6; font:16px system-ui,sans-serif }
main { width:min(32rem,calc(100% - 3rem)); padding:2rem; box-sizing:border-box; background:#191d29; border:1px solid #33394b; border-radius:12px }
h1 { margin:0 0 1rem; font-size:1.5rem }
progress { width:100%; accent-color:#7eb8ff }
a { color:#a8cdff }
</style>
</head>
<body>
<main>
<h1 id="heading"><?= !empty($mailSetup) ? 'Authorizing EVE Mail' : ($showCorporationRegistration ? 'Registering corporation' : 'Signing in to LMeve') ?></h1>
<p id="status" role="status">Verifying EVE authorization…</p>
<progress id="progress" max="4" value="1" aria-label="EVE authorization progress"></progress>
<?php if ($showCorporationRegistration): ?><p>LMeve will import your corporation data in the background. You can keep using the site.</p><?php endif; ?>
<p><a href="/">Return to LMeve</a></p>
<noscript>Enable JavaScript and restart EVE sign-in.</noscript>
</main>
<script>
(async () => {
  const mailSetup=<?= !empty($mailSetup)?'true':'false' ?>;
  const registering = <?= $showCorporationRegistration ? 'true' : 'false' ?>;
  let polling = false;
  const query = new URLSearchParams(location.search);
  const payload = { code: query.get('code'), state: query.get('state') };
  history.replaceState(null, '', location.pathname);
  const status = document.getElementById('status');
  const progress = document.getElementById('progress');
  const stages = {
    verify: [1, 'Verifying EVE authorization…'],
    identity: [2, 'Checking the pilot and corporation details…'],
    save: [3, mailSetup?'Saving the sender authorization…':registering ? 'Saving the corporation profile and EVE authorization…' : 'Saving your pilot profile…'],
    session: [4, mailSetup?'Returning to EVE Mail…':'Creating your LMeve session…'],
  };
  const reasons = {
    corporation_consent_requires_ceo: 'Sign in with the current CEO to register this corporation.',
    invalid_state: 'This request expired or was already used. Start again in this browser.',
    pilot_mismatch: 'You chose a different pilot. Return to LMeve and authorize the pilot you signed in with.',
    missing_scopes: 'EVE did not grant all required permissions. Start again and approve the requested access.',
    token_exchange_failed: 'EVE could not exchange the authorization code. Start a new request.',
    invalid_token_claims: 'EVE returned unexpected authorization details. Start a new request.',
    sso_verify_failed: 'EVE could not verify your pilot. Try signing in again shortly.',
    invalid_verify_response: 'EVE could not confirm the pilot’s identity. Try signing in again.',
    corporation_lookup_failed: 'EVE could not confirm the corporation and CEO. Try registration again shortly.',
    account_disabled: 'This LMeve account is disabled. Contact a site administrator.',
    pilot_already_linked: 'This pilot already belongs to another LMeve account.',
    account_link_conflict: 'This account is already linked. Contact a site administrator.',
    link_requires_original_session: 'Sign in to the original local account and restart linking.',
    owner_changed: 'Ownership of this EVE character changed. Contact a site administrator to review the link.',
    session_failed: 'LMeve could not save your browser session. Return to LMeve to check your account.',
    save_failed: 'LMeve could not confirm the database update. Return to LMeve to check your account.',
  };
  function show(stage) {
    const step = stages[stage];
    if (!step || progress.value > step[0]) return;
    progress.value = step[0];
    status.textContent = step[1];
  }
  const callback = '/api/auth/esi/callback.php';
  const timer = setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      const response = await fetch(callback + '?progress=registration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: payload.state }),
        signal: AbortSignal.timeout(3000),
      });
      if (response.ok) show((await response.json()).stage);
    } catch {} finally { polling = false; }
  }, 600);
  try {
    const response = await fetch(callback, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(55000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok || (registering && !result.needsCorpSetup)) {
      throw new Error(reasons[result?.reason] || 'LMeve could not finish EVE sign-in. Return to LMeve and try again.');
    }
    show('session');
    if (result.skillConsent) {
      try { sessionStorage.setItem('lmeve-sync-skills',String(result.pilot)); } catch {}
    }
    const next = new URLSearchParams({ auth: 'ok' });
    if (result.selection || result.skillConsent) next.set('setup','pilot');
    if (result.mailSender) next.set('setup','mail');
    if (result.needsCorpSetup) next.set('setup', 'corp');
    if (result.profileUnavailable) next.set('profile', 'unavailable');
    location.replace('/api/auth/enter.php?' + next);
  } catch (error) {
    progress.hidden = true;
    document.getElementById('heading').textContent = registering ? 'Registration could not be confirmed' : 'Sign-in could not be confirmed';
    status.textContent = error.name === 'TimeoutError'
      ? 'The server took too long to respond. Return to LMeve to check the result before trying again.'
      : error.message;
  } finally {
    clearInterval(timer);
  }
})();
</script>
</body>
</html>

