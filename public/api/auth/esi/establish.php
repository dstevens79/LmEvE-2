<?php
// Retired SPA token entry point. Old bundles must restart through server SSO.
require_once __DIR__ . '/../../_lib/common.php';
api_fail(410, 'Reload LMeve and sign in with EVE again.');
