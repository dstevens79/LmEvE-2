<?php
declare(strict_types=1);

function lmeve_finish_external_pilot_link(mysqli $db, int $userId, int $characterId): void {
    // The callback owns the transaction. Normal accounts have no invitation row.
    $stmt = $db->prepare(
        'UPDATE external_pilot_accounts e JOIN users u ON u.id=e.user_id
         SET e.linked_character_id=?, e.linked_at=NOW(), u.password=NULL
         WHERE e.user_id=? AND u.character_id=? AND e.linked_at IS NULL'
    );
    if (!$stmt) throw new RuntimeException('Could not prepare external pilot link');
    $stmt->bind_param('iii', $characterId, $userId, $characterId);
    $ok = $stmt->execute();
    $stmt->close();
    if (!$ok) throw new RuntimeException('Could not record external pilot link');
}
