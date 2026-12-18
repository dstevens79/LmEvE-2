<?php
declare(strict_types=1);

// Called inside the transaction shared with explicit linking or CEO consent.
// Identity, stored site privileges and renewable personal consent are distinct.
function lmeve_save_pilot(mysqli $db, int $pilot, string $name, string $ownerHash,
                          array $identity, int $linkId, ?array $personal): array {
    $lookup = $db->prepare('SELECT id, is_active, eve_owner_hash, scopes, corporation_id, corporation_name, alliance_id, alliance_name FROM users WHERE character_id=? FOR UPDATE');
    $lookup->bind_param('i', $pilot);
    $lookup->execute();
    $existing = $lookup->get_result()->fetch_assoc();
    $lookup->close();
    if ($existing && !(int)$existing['is_active']) throw new DomainException('account_disabled');
    if ($existing && !empty($existing['eve_owner_hash']) && !hash_equals($existing['eve_owner_hash'], $ownerHash)) {
        throw new DomainException('owner_changed');
    }
    if ($linkId > 0 && $existing && (int)$existing['id'] !== $linkId) {
        throw new DomainException('pilot_already_linked');
    }
    if (!$existing && $personal) throw new DomainException('pilot_mismatch');
    if (!$existing && $linkId > 0) {
        $link = $db->prepare("UPDATE users SET character_id=? WHERE id=? AND is_active=1 AND auth_method='manual' AND character_id IS NULL");
        $link->bind_param('ii', $pilot, $linkId);
        $link->execute();
        if ($link->affected_rows !== 1) throw new DomainException('account_link_conflict');
        $link->close();
    } elseif (!$existing) {
        $insert = $db->prepare("INSERT INTO users (character_id,auth_method,role,is_active) VALUES (?,'esi','corp_member',1)");
        $insert->bind_param('i', $pilot);
        $insert->execute();
        $insert->close();
    }

    $corp = (int)$identity['corporation_id'] ?: null;
    $alliance = $identity['alliance_id'];
    $update = $db->prepare("UPDATE users SET character_name=?, eve_owner_hash=?, auth_method='esi',
        corporation_name=IF(corporation_id <=> ?, COALESCE(?,corporation_name),?), corporation_id=?,
        alliance_name=IF(alliance_id <=> ?, COALESCE(?,alliance_name),?), alliance_id=?,
        last_login=NOW() WHERE character_id=? AND is_active=1");
    $corpName = $identity['corporation_name'];
    $allianceName = $identity['alliance_name'];
    // Keep the last known profile on a temporary ESI failure, but never use
    // that cached membership to grant access in this login.
    $unverified = !$corp;
    if ($unverified && $existing) {
        $corp = $existing['corporation_id'];
        $corpName = $existing['corporation_name'];
        $alliance = $existing['alliance_id'];
        $allianceName = $existing['alliance_name'];
    }
    $update->bind_param('ssissiissii', $name, $ownerHash, $corp, $corpName, $corpName, $corp,
                        $alliance, $allianceName, $allianceName, $alliance, $pilot);
    $update->execute();
    $update->close();

    // Basic sign-in only needs its token during verification. Drop legacy
    // duplicates of corporation grants and retain a pilot's personal grant.
    $priorScopes = esi_parse_scopes($existing['scopes'] ?? '');
    if ($personal || !array_intersect(['esi-assets.read_assets.v1','esi-planets.manage_planets.v1','esi-skills.read_skills.v1','esi-industry.read_character_jobs.v1','esi-wallet.read_character_wallet.v1','esi-characters.read_blueprints.v1','esi-universe.read_structures.v1'], $priorScopes)
        || array_intersect(lmeve_corporation_grant_scopes(), $priorScopes)) {
        $access = $personal['access'] ?? null;
        $refresh = $personal['refresh'] ?? null;
        $expiry = $personal['expiry'] ?? null;
        $scopes = $personal['scopes'] ?? 'esi-characters.read_corporation_roles.v1';
        $save = $db->prepare('UPDATE users SET access_token=?, refresh_token=?, token_expiry=?, scopes=? WHERE character_id=?');
        $save->bind_param('ssssi', $access, $refresh, $expiry, $scopes, $pilot);
        $save->execute();
        $save->close();
    }
    if ($linkId > 0) lmeve_finish_external_pilot_link($db, $linkId, $pilot);

    $stmt = $db->prepare('SELECT id, username, role, auth_method, character_id, character_name, corporation_id,
        corporation_name, alliance_id, alliance_name, scopes, last_login, is_active, token_expiry,
        (refresh_token IS NOT NULL) AS has_tokens FROM users WHERE character_id=? AND is_active=1');
    $stmt->bind_param('i', $pilot);
    $stmt->execute();
    $row = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$row) throw new RuntimeException('Pilot save could not be verified');
    if ($unverified) {
        $row['corporation_id'] = $row['corporation_name'] = null;
        $row['alliance_id'] = $row['alliance_name'] = null;
    }
    return $row;
}
