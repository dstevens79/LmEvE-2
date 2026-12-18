<?php
declare(strict_types=1);

function lmeve_corporation_grant_scopes(): array {
    return [
        'esi-corporations.read_corporation_membership.v1',
        'esi-corporations.read_titles.v1',
        'esi-killmails.read_corporation_killmails.v1',
        'esi-corporations.read_divisions.v1',
        'esi-corporations.track_members.v1',
        'esi-assets.read_corporation_assets.v1',
        'esi-industry.read_corporation_jobs.v1',
        'esi-markets.read_corporation_orders.v1',
        'esi-wallet.read_corporation_wallets.v1',
        'esi-industry.read_corporation_mining.v1',
        'esi-contracts.read_corporation_contracts.v1',
        'esi-corporations.read_structures.v1',
    ];
}

function lmeve_save_corporation_grant(
    mysqli $db, int $corpId, int $ceoId, string $access, string $refresh, string $expiry, string $scopes
): void {
    $stmt = $db->prepare(
        'INSERT INTO corporation_esi_grants (corporation_id, character_id, access_token, refresh_token, token_expiry, scopes, authorized_at)
         SELECT corporation_id, ceo_id, ?, ?, ?, ?, UTC_TIMESTAMP() FROM corporations WHERE corporation_id=? AND ceo_id=? AND is_active=1
         ON DUPLICATE KEY UPDATE character_id=VALUES(character_id), access_token=VALUES(access_token),
         refresh_token=VALUES(refresh_token), token_expiry=VALUES(token_expiry), scopes=VALUES(scopes), authorized_at=VALUES(authorized_at)'
    );
    if (!$stmt) throw new RuntimeException('Corporation grant could not be prepared');
    $stmt->bind_param('ssssii', $access, $refresh, $expiry, $scopes, $corpId, $ceoId);
    if (!$stmt->execute() || $stmt->affected_rows < 1) {
        $stmt->close();
        throw new RuntimeException('Corporation grant could not be saved');
    }
    $stmt->close();
}
