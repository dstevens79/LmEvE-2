<?php
declare(strict_types=1);

// EVE returns the corporation's custom titles and pilot memberships separately.
function member_titles(string $base, callable $fetch): array {
    [$definitions,$error]=$fetch($base.'/titles/'.SYNC_CORE_DS,100);
    if ($error) throw new RuntimeException('Corporation titles: '.$error['message']);
    [$members,$error]=$fetch($base.'/members/titles/'.SYNC_CORE_DS,100);
    if ($error) throw new RuntimeException('Member titles: '.$error['message']);
    $names=[];
    foreach ($definitions as $row) {
        $name=trim((string)($row['name']??''));
        if ($name!=='' && isset($row['title_id'])) $names[(int)$row['title_id']]=$name;
    }
    $byPilot=[];
    foreach ($members as $row) {
        if (!isset($row['character_id']) || !is_array($row['titles']??null)) throw new RuntimeException('Invalid title assignments');
        foreach ($row['titles'] as $id) if (isset($names[$id])) $byPilot[$row['character_id']][]=$names[$id];
    }
    return [array_values(array_unique($names)),$byPilot];
}
